import type { Page } from '@playwright/test';
import { blankProject, defaultBackupSettings, defaultPreferences } from '../../src/domain/models';
import type { ActiveRun, QueuedRun, PlannerSnapshot, Project, RunRecord } from '../../src/domain/models';
import type { PlannerAction } from '../../src/services/contracts';

type WireSnapshot = Omit<PlannerSnapshot, 'ready' | 'startupError'>;
export const folderFixture = 'D:\\Копії QA\\База';
export const fakePassword = 'fixture:@ /%&+=';

export function fixtureProject(name: string): Project {
  return {
    ...blankProject, id: name, name, connection: { ...blankProject.connection, host: 'postgres.example.invalid' },
    backupDirectory: folderFixture, lastSuccessAt: null, archiveIssue: null,
  };
}

export async function mockDesktop(page: Page, projects: Project[] = [], offerUpdate = false) {
  const tool = { directory: 'C:\\Program Files\\PostgreSQL\\18\\bin', dumpVersion: '18.7', restoreVersion: '18.7', psqlVersion: '18.7' };
  const seed: WireSnapshot = {
    projects, history: [], preferences: defaultPreferences, settings: defaultBackupSettings,
    preferencesInitialized: false, queue: [], activeRun: null, batch: null, toolScan: { selected: tool, candidates: [tool], issue: null },
    storageIssue: false, recovered: false,
  };

  await page.addInitScript(({ seed, folder, fixturePassword, offerUpdate }) => {
    const storage = 'test-only.planner';
    const persisted = sessionStorage.getItem(storage);
    const state: WireSnapshot = persisted ? JSON.parse(persisted) : structuredClone(seed);
    const listeners = new Map<number, { callback: number; event: string }>();
    const callbacks = new Map<number, (value: unknown) => void>();
    let sequence = 0;
    let clipboard = '';
    const fail = (code: string, message: string) => { throw { code, message, exitCode: null }; };

    function changed() {
      sessionStorage.setItem(storage, JSON.stringify(state));
      listeners.forEach(({ event, callback }, id) => {
        if (event === 'planner-changed') callbacks.get(callback)?.({ event, id, payload: null });
      });
    }

    function runNext() {
      const job = state.queue.shift();
      if (!job) { state.activeRun = null; return; }
      const project = state.projects.find(({ id }) => id === job.projectId)!;
      state.activeRun = {
        ...job, projectName: project.name, stage: 'waiting-password', startedAt: new Date().toISOString(), logs: [],
      };
    }

    function record(active: ActiveRun, outcome: RunRecord['outcome']) {
      const timestamp = new Date().toISOString();
      const success = outcome === 'success';
      const run: RunRecord = {
        id: active.id, projectId: active.projectId, projectName: active.projectName,
        startedAt: active.startedAt, finishedAt: timestamp, durationMs: 1500, outcome,
        exitCode: success ? 0 : null, dumpVersion: '18.7', serverVersion: success ? '18.7' : null,
        archive: success ? { name: 'test_fixture.dump', path: folder + '\\test_fixture.dump', sizeBytes: 8192, verification: 'full' } : null,
        availability: success ? 'available' : null, errorCode: null,
        logs: [...active.logs, { at: timestamp, level: success ? 'SUCCESS' : 'WARNING',
          text: success ? 'Архів створено та перевірено.' : 'Запуск завершено без архіву.' }],
      };
      state.history.unshift(run);
      const project = state.projects.find(({ id }) => id === active.projectId);
      if (success && project) project.lastSuccessAt = timestamp;
      if (state.batch) {
        state.batch.completed++;
        if (outcome === 'success') state.batch.successful++;
        if (outcome === 'cancelled') state.batch.cancelled++;
        if (outcome === 'skipped') state.batch.skipped++;
      }
    }

    function finish(outcome: RunRecord['outcome']) {
      if (!state.activeRun) return;
      record(state.activeRun, outcome);
      runNext();
      changed();
    }

    function dispatch(action: PlannerAction) {
      switch (action.kind) {
        case 'preferences':
          state.preferences = action.values;
          state.preferencesInitialized = true;
          break;
        case 'saveSettings':
          state.settings = action.settings;
          break;
        case 'saveProject': {
          if (!action.project.name.trim()) return fail('name', 'Вкажіть назву проєкту.');
          if (!action.project.connection.host) return fail('host', 'Вкажіть одну DNS-адресу або IP-адресу PostgreSQL.');
          if (!action.project.backupDirectory) return fail('backupDirectory', 'Вкажіть абсолютний шлях.');
          const old = state.projects.find(({ id }) => id === action.id);
          const project = {
            ...action.project, id: action.id ?? crypto.randomUUID(), lastSuccessAt: old?.lastSuccessAt ?? null, archiveIssue: old?.archiveIssue ?? null,
          };
          if (old) state.projects = state.projects.map((item) => item.id === old.id ? project : item);
          else state.projects.push(project);
          changed();
          return { id: project.id, name: project.name };
        }
        case 'deleteProject':
          state.projects = state.projects.filter(({ id }) => id !== action.id);
          break;
        case 'parseConnection': {
          const link = new URL(action.link);
          return {
            host: link.hostname, port: Number(link.port || 5432), database: decodeURIComponent(link.pathname.slice(1)),
            username: decodeURIComponent(link.username), caFile: '',
          };
        }
        case 'testConnection':
          if (action.password !== fixturePassword) return fail('password', 'Введіть пароль для перевірки підключення.');
          return { serverVersion: '18.7', dumpVersion: '18.7' };
        case 'suggestDirectory':
          return action.root + '\\' + action.name.toLowerCase();
        case 'checkDirectory':
          if (action.path.endsWith('Нова') && !action.create) return fail('directoryMissing', 'Папку ще не створено.');
          return { freeBytes: 1024 ** 3 };
        case 'scanTools':
          return state.toolScan;
        case 'openFolder':
        case 'refreshArchives':
          return null;
        case 'exportConfiguration':
          return true;
        case 'previewConfiguration':
          return {
            id: 'preview',
            projects: [{ name: 'Каталог', duplicate: true, directoryAvailable: true, caAvailable: true },
              { name: 'Майстерня', duplicate: false, directoryAvailable: false, caAvailable: true }],
            warnings: [],
          };
        case 'importConfiguration':
          state.projects.push({ ...structuredClone(state.projects[0]), id: crypto.randomUUID(), name: 'Майстерня' });
          changed();
          return 1;
        case 'discardConfiguration':
          return null;
        case 'start': {
          const projects = action.id ? state.projects.filter(({ id }) => id === action.id) : state.projects;
          const assignments: QueuedRun[] = projects.map(({ id }) => ({ id: crypto.randomUUID(), projectId: id }));
          state.queue = assignments;
          state.batch = action.id ? null : { total: assignments.length, completed: 0, successful: 0, warnings: 0, failed: 0, cancelled: 0, skipped: 0 };
          runNext();
          break;
        }
        case 'password':
          if (state.activeRun?.id !== action.id || action.password !== fixturePassword) return fail('password', 'Введіть пароль PostgreSQL.');
          state.activeRun.stage = 'dumping';
          state.activeRun.logs.push({ at: new Date().toISOString(), level: 'INFO', text: 'pg_dump записує дані до архіву.' });
          break;
        case 'skip':
          finish('skipped');
          return null;
        case 'cancel':
          finish('cancelled');
          return null;
        case 'stopQueue': {
          const queued = state.queue.splice(0);
          for (const job of queued) {
            const project = state.projects.find(({ id }) => id === job.projectId)!;
            record({ ...job, projectName: project.name, stage: 'preparing', startedAt: new Date().toISOString(), logs: [] }, 'skipped');
          }
          finish('cancelled');
          return null;
        }
      }
      changed();
      return null;
    }

    Object.assign(window, {
      isTauri: true,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: (_event: string, id: number) => listeners.delete(id) },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
        transformCallback(callback: (event: unknown) => void) {
          const id = ++sequence;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback(id: number) { callbacks.delete(id); },
        async invoke(command: string, payload: Record<string, unknown>) {
          if (command === 'planner_snapshot') return structuredClone(state);
          if (command === 'update_status') return { version: '0.1.0', configured: offerUpdate };
          if (command === 'update_check') return { checkedAt: '2026-11-29T10:00:00Z',
            available: offerUpdate ? { version: '0.1.1', notes: 'Реліз для перевірки інтерфейсу\n• Покращення стабільності' } : null };
          if (command === 'planner_action') return dispatch(payload.action as PlannerAction);
          if (command === 'planner_pick_path') return payload.kind === 'tools' ? seed.toolScan.selected?.directory : folder;
          if (command === 'plugin:event|listen') {
            const id = ++sequence;
            listeners.set(id, { callback: Number(payload.handler), event: String(payload.event) });
            return id;
          }
          if (command === 'plugin:clipboard-manager|write_text') { clipboard = String(payload.text); return null; }
          if (command === 'plugin:window|is_maximized') return false;
          return null;
        },
      },
      readTestClipboard: () => clipboard,
      completeTestBackup() {
        if (state.activeRun?.stage !== 'dumping') {
          throw new Error('Expected a test backup in the dumping stage.');
        }
        finish('success');
      },
    });
  }, { seed, folder: folderFixture, fixturePassword: fakePassword, offerUpdate });

  return {
    completeBackup: () => page.evaluate(() => {
      if (!('completeTestBackup' in window) || typeof window.completeTestBackup !== 'function') {
        throw new Error('The test desktop is not initialized.');
      }
      window.completeTestBackup();
    }),
  };
}
