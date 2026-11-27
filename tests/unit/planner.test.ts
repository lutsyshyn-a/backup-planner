import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankProject } from '../../src/domain/models';
import type { PlannerData } from '../../src/domain/models';
import type { PlannerRepository } from '../../src/services/contracts';
import { createLocalRepository } from '../../src/services/local-repository';
import { createMockRunner } from '../../src/services/mock/backup-runner';
import { createDemoDataSource } from '../../src/services/mock/demo-data';
import { createPlanner } from '../../src/state/planner';

function fixture(repository?: PlannerRepository) {
  let data: PlannerData | null = null;
  let nextId = 0;
  const storage = repository ?? {
    load: () => data,
    save: (value: PlannerData) => { data = structuredClone(value); },
  };
  const create = () => createPlanner({
    repository: storage,
    runner: createMockRunner(),
    demo: createDemoDataSource(),
    makeId: () => 'test-' + (++nextId),
  });
  return { service: create(), reload: create };
}

const draft = {
  ...blankProject,
  name: '  Atlas  ',
  scriptPath: 'C:\\Demo\\backup.cmd',
  workingDirectory: 'C:\\Demo',
  backupDirectory: 'D:\\Backups',
};

describe('planner workflow', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-26T12:00:00+02:00')); });
  afterEach(() => vi.useRealTimers());

  it('seeds once and persists edits, preferences and an intentionally empty workspace', () => {
    const { service, reload } = fixture();
    expect(service.getSnapshot().projects.map((project) => project.name)).toEqual([
      'Invito', 'DayFlow', 'BrainBox', 'MIRA', 'Prospivano', 'Folio',
    ]);
    expect(service.getSnapshot().preferences.theme).toBe('dark');
    const saved = service.saveProject(draft);
    if (!saved.ok) throw new Error('A valid draft must be saved');
    expect(saved.project.name).toBe('Atlas');
    expect(service.saveProject({ ...draft, name: 'atlas' })).toMatchObject({ ok: false, errors: { name: expect.any(String) } });
    expect(service.saveProject({ ...draft, name: 'Atlas QA' }, saved.project.id)).toMatchObject({ ok: true });
    service.setPreferences({ theme: 'light', compact: true });
    expect(reload().getSnapshot().projects.at(-1)?.name).toBe('Atlas QA');
    expect(service.deleteProject(saved.project.id)).toBe(true);
    expect(service.clearWorkspace()).toBe(true);
    expect(reload().getSnapshot()).toMatchObject({
      projects: [], history: [], preferences: { theme: 'light', compact: true },
    });
    expect(service.restoreDemo()).toBe(true);
    expect(reload().getSnapshot().history).toHaveLength(8);
  });

  it('progressively emits logs and updates the date after a successful run', async () => {
    const { service, reload } = fixture();
    const before = service.getSnapshot().projects[0].lastSuccessAt;
    const done = vi.fn();
    service.onRunFinished(done);
    expect(service.runProject('invito')).toBe(true);
    expect(service.runProject('invito')).toBe(false);
    expect(service.getSnapshot().activeRun?.logs).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(420);
    expect(service.getSnapshot().activeRun?.logs).toHaveLength(2);
    expect(service.getSnapshot().projects[0].lastSuccessAt).toBe(before);
    service.setPreferences({ animations: false });
    await vi.runAllTimersAsync();
    const snapshot = reload().getSnapshot();
    expect(done).toHaveBeenCalledTimes(1);
    expect(snapshot.preferences.animations).toBe(false);
    expect(snapshot.history[0]).toMatchObject({ outcome: 'success', exitCode: 0 });
    expect(snapshot.history[0].logs.at(-1)?.level).toBe('SUCCESS');
    expect(snapshot.projects[0].lastSuccessAt).toBe(snapshot.history[0].finishedAt);
    expect(snapshot.activeRun).toBeNull();
  });

  it('drains the batch in order and retains honest counts when another single job is queued', async () => {
    const { service } = fixture();
    const known = service.getSnapshot().projects.map(({ id }) => id);
    const originalMiraDate = service.getSnapshot().projects[3].lastSuccessAt;
    const finished: string[] = [];
    service.onRunFinished((run) => finished.push(run.projectId));
    expect(service.runAll()).toBe(true);
    expect(service.runAll()).toBe(false);
    expect(service.deleteProject('folio')).toBe(false);
    expect(service.saveProject(draft, 'mira')).toMatchObject({ ok: false, reason: expect.any(String) });
    expect(service.clearWorkspace()).toBe(false);
    expect(service.getSnapshot().queue.map((job) => job.projectId)).toEqual(known.slice(1));
    await vi.advanceTimersByTimeAsync(2700);
    expect(service.getSnapshot().batch).toEqual({ completed: 1, total: 6 });
    expect(service.runProject('invito')).toBe(true);
    await vi.runAllTimersAsync();
    const snapshot = service.getSnapshot();
    expect(finished).toEqual([...known, 'invito']);
    expect(snapshot.batch).toEqual({ completed: 6, total: 6 });
    expect(snapshot.activeRun).toBeNull();
    expect(snapshot.queue).toHaveLength(0);
    expect(snapshot.projects[3].lastSuccessAt).toBe(originalMiraDate);
    expect(snapshot.history.find((run) => run.projectId === 'mira')).toMatchObject({ outcome: 'error', exitCode: 1 });
    expect(snapshot.history.find((run) => run.projectId === 'folio')).toMatchObject({ outcome: 'missing', exitCode: null });
  });

  it('recovers from repository write failures while retaining the session state', () => {
    const save = vi.fn().mockImplementationOnce(() => { throw new Error('no space'); });
    const { service } = fixture({ load: () => null, save });
    expect(service.getSnapshot().storageIssue).toBe(true);
    service.setPreferences({ theme: 'system' });
    expect(service.getSnapshot()).toMatchObject({ storageIssue: false, preferences: { theme: 'system' } });
  });

  it('reads and validates persisted JSON including corrupt and empty workspaces', () => {
    const values = new Map<string, string>();
    const repository = createLocalRepository(() => ({
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
    }) as Storage);
    const { service, reload } = fixture(repository);
    service.clearWorkspace();
    expect(reload().getSnapshot().projects).toHaveLength(0);
    values.set('backup-planner.workspace.v1', '{"projects":[null]}');
    expect(reload().getSnapshot()).toMatchObject({ storageIssue: true });
    expect(values.get('backup-planner.workspace.v1')).toBe('{"projects":[null]}');
  });
});
