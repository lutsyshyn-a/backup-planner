import { defaultPreferences } from '../domain/models';
import type { PlannerData, PlannerSnapshot, Project, ProjectDraft, RunRecord, WorkspaceData } from '../domain/models';
import { cleanProject, validateProject } from '../domain/project-validation';
import { isBusy } from '../domain/selectors';
import type { BackupResult, BackupRunner, DemoDataSource, PlannerRepository, PlannerService } from '../services/contracts';

interface Dependencies {
  repository: PlannerRepository;
  runner: BackupRunner;
  demo: DemoDataSource;
  clock?: () => Date;
  makeId?: () => string;
}

const noProject = 'Проєкт уже видалено.';
const projectBusy = 'Дочекайтеся завершення запуску цього проєкту.';

export function createPlanner({
  repository, runner, demo, clock = () => new Date(), makeId = () => crypto.randomUUID(),
}: Dependencies): PlannerService {
  const listeners = new Set<() => void>();
  const finishListeners = new Set<(record: RunRecord) => void>();
  let draining = false;
  let stored: PlannerData | null = null;
  let storageIssue = false;
  try {
    stored = repository.load();
  } catch {
    storageIssue = true;
  }
  const data = stored ?? { ...demo.create(), preferences: { ...defaultPreferences } };
  if (!stored && !storageIssue) {
    try {
      repository.save(data);
    } catch {
      storageIssue = true;
    }
  }
  let snapshot: PlannerSnapshot = { ...data, queue: [], activeRun: null, batch: null, storageIssue };

  function publish(changes: Partial<PlannerSnapshot>) {
    snapshot = { ...snapshot, ...changes };
    listeners.forEach((listener) => listener());
  }

  function commit(changes: Partial<PlannerSnapshot>) {
    const next = { ...snapshot, ...changes };
    try {
      repository.save({ projects: next.projects, history: next.history, preferences: next.preferences });
      next.storageIssue = false;
    } catch {
      next.storageIssue = true;
    }
    publish(next);
  }

  function isProjectBusy(id: string) {
    return snapshot.activeRun?.projectId === id || snapshot.queue.some((job) => job.projectId === id);
  }

  function replaceWorkspace(create: () => WorkspaceData) {
    if (isBusy(snapshot)) return false;
    commit({ ...create(), batch: null });
    return true;
  }

  async function drainQueue() {
    if (draining) return;
    draining = true;
    try {
      while (snapshot.queue.length) {
        const [job, ...queue] = snapshot.queue;
        const project = snapshot.projects.find(({ id }) => id === job.projectId);
        if (!project) {
          publish({ queue });
          continue;
        }
        const projectName = project.name;
        const startedAt = clock().toISOString();
        const logs: RunRecord['logs'] = [];
        publish({ queue, activeRun: { ...job, projectName, startedAt, logs: [] } });
        function appendLog(log: RunRecord['logs'][number]) {
          logs.push(log);
          publish({ activeRun: { ...job, projectName, startedAt, logs: [...logs] } });
        }

        let result: BackupResult;
        try {
          result = await runner.run(project, appendLog);
        } catch {
          appendLog({ at: clock().toISOString(), level: 'ERROR', text: 'Сервіс запуску завершився з помилкою.' });
          result = { outcome: 'error', exitCode: null };
        }

        const record: RunRecord = {
          ...job, ...result, projectName, startedAt, finishedAt: clock().toISOString(), logs,
        };
        const projects = result.outcome === 'success'
          ? snapshot.projects.map((item) => item.id === job.projectId ? { ...item, lastSuccessAt: record.finishedAt } : item)
          : snapshot.projects;
        const batch = snapshot.batch && {
          ...snapshot.batch, completed: Math.min(snapshot.batch.total, snapshot.batch.completed + 1),
        };
        commit({ projects, history: [record, ...snapshot.history], activeRun: null, batch });
        finishListeners.forEach((listener) => listener(record));
      }
    } finally {
      draining = false;
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onRunFinished(listener) {
      finishListeners.add(listener);
      return () => finishListeners.delete(listener);
    },
    saveProject(draft: ProjectDraft, id) {
      const existing = id ? snapshot.projects.find((project) => project.id === id) : undefined;
      if (id && !existing) return { ok: false, errors: {}, reason: noProject };
      if (id && isProjectBusy(id)) return { ok: false, errors: {}, reason: projectBusy };
      const names = snapshot.projects.filter((project) => project.id !== id).map((project) => project.name);
      const errors = validateProject(draft, names);
      if (Object.keys(errors).length) return { ok: false, errors };

      const project: Project = {
        ...cleanProject(draft), id: existing?.id ?? makeId(), lastSuccessAt: existing?.lastSuccessAt ?? null,
      };
      const projects = existing
        ? snapshot.projects.map((item) => item.id === id ? project : item)
        : [...snapshot.projects, project];
      commit({ projects });
      return { ok: true, project };
    },
    deleteProject(id) {
      if (isProjectBusy(id) || !snapshot.projects.some((project) => project.id === id)) return false;
      commit({ projects: snapshot.projects.filter((project) => project.id !== id) });
      return true;
    },
    setPreferences(changes) {
      commit({ preferences: { ...snapshot.preferences, ...changes } });
    },
    clearWorkspace: () => replaceWorkspace(() => ({ projects: [], history: [] })),
    restoreDemo: () => replaceWorkspace(() => demo.create()),
    runProject(projectId) {
      if (isProjectBusy(projectId) || !snapshot.projects.some((project) => project.id === projectId)) return false;
      const batch = snapshot.batch && snapshot.batch.completed < snapshot.batch.total ? snapshot.batch : null;
      publish({ queue: [...snapshot.queue, { id: makeId(), projectId }], batch });
      void drainQueue();
      return true;
    },
    runAll() {
      if (isBusy(snapshot) || !snapshot.projects.length) return false;
      const queue = snapshot.projects.map(({ id }) => ({ id: makeId(), projectId: id }));
      publish({ queue, batch: { total: queue.length, completed: 0 } });
      void drainQueue();
      return true;
    },
  };
}
