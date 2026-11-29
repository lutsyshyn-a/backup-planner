import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { defaultBackupSettings, defaultPreferences } from '../domain/models';
import type { PlannerSnapshot, Preferences, RunRecord } from '../domain/models';
import { legacyPreferences } from './preferences-migration';
import type { PlannerAction, PlannerError, PlannerService } from './contracts';

const initial: PlannerSnapshot = {
  projects: [], history: [], preferences: defaultPreferences, settings: defaultBackupSettings,
  preferencesInitialized: false, queue: [], activeRun: null, batch: null,
  storageIssue: false, recovered: false, toolScan: { candidates: [], selected: null, issue: null },
  ready: false, startupError: null,
};

export function uiError(error: unknown) {
  if (typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    && 'message' in error && typeof error.message === 'string') {
    return error as PlannerError;
  }
  return { code: 'ipc', message: 'Не вдалося виконати дію. Спробуйте ще раз.', exitCode: null };
}

function createDesktopService(): PlannerService {
  let snapshot = initial;
  let boot: Promise<void> | undefined;
  let reads = Promise.resolve();
  let preferences = Promise.resolve();
  let refreshPending = false;
  let signal = 0;
  const listeners = new Set<() => void>();
  const results = new Set<(record: RunRecord) => void>();

  function update(next: PlannerSnapshot) {
    const seen = snapshot.ready ? new Set(snapshot.history.map((run) => run.id)) : null;
    snapshot = next;
    listeners.forEach((listener) => listener());
    if (seen) {
      next.history.filter((run) => !seen.has(run.id)).reverse()
        .forEach((run) => results.forEach((listener) => listener(run)));
    }
  }

  function sync() {
    const request = reads.then(async () => {
      const next = await invoke<Omit<PlannerSnapshot, 'ready' | 'startupError'>>('planner_snapshot');
      update({ ...next, ready: true, startupError: null });
    });
    reads = request.catch(() => {});
    return request;
  }

  function handleEvent() {
    signal++;
    if (refreshPending) return;
    refreshPending = true;
    void (async () => {
      try {
        let read: number;
        do { read = signal; await sync(); } while (read !== signal);
      } finally {
        refreshPending = false;
      }
    })().catch(() => {});
  }

  function send<T>(action: PlannerAction): Promise<T> {
    return invoke<T>('planner_action', { action });
  }

  async function mutate<T>(action: PlannerAction): Promise<T> {
    const answer = await send<T>(action);
    await sync();
    return answer;
  }

  async function initialize() {
    if (!isTauri()) {
      update({ ...initial, startupError: 'Відкрийте Backup Planner у Windows, щоб працювати з локальними резервними копіями.' });
      return;
    }
    try {
      await listen('planner-changed', handleEvent);
      await sync();
      if (!snapshot.preferencesInitialized) {
        let values: Preferences | null = null;
        try { values = legacyPreferences(window.localStorage.getItem('backup-planner.workspace.v1')); } catch { /* storage can be unavailable */ }
        if (values) await mutate({ kind: 'preferences', values, migrate: true });
      }
      const refresh = () => { void send({ kind: 'refreshArchives' }).catch(() => {}); };
      window.setInterval(refresh, 15_000);
      window.addEventListener('focus', refresh);
    } catch (error) {
      update({ ...snapshot, ready: false, startupError: uiError(error).message });
    }
  }

  return {
    initialize: () => boot ??= initialize(),
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    onRunFinished(listener) { results.add(listener); return () => results.delete(listener); },
    saveProject: (project, id, password) => mutate({ kind: 'saveProject', project, id, password }),
    deleteProject: (id) => mutate({ kind: 'deleteProject', id }),
    setPreferences(changes) {
      const request = preferences.then(() => mutate<void>({ kind: 'preferences', values: { ...snapshot.preferences, ...changes }, migrate: false }));
      preferences = request.catch(() => {});
      return request;
    },
    saveSettings: (settings) => mutate({ kind: 'saveSettings', settings }),
    scanTools: () => mutate({ kind: 'scanTools' }),
    parseConnection: (link, provider) => send({ kind: 'parseConnection', link, provider }),
    testConnection: (connection, provider, id, password) => send({ kind: 'testConnection', connection, provider, id, password }),
    choosePath: (kind, initial) => invoke('planner_pick_path', { kind, initial }),
    suggestDirectory: (root, name) => send({ kind: 'suggestDirectory', root, name }),
    checkDirectory: (path, create = false) => send({ kind: 'checkDirectory', path, create }),
    openFolder: (target) => send({ kind: 'openFolder', ...target }),
    start: (id) => mutate({ kind: 'start', id }),
    submitPassword: (id, password) => mutate({ kind: 'password', id, password }),
    skip: (id) => mutate({ kind: 'skip', id }),
    cancel: () => mutate({ kind: 'cancel' }),
    stopQueue: () => mutate({ kind: 'stopQueue' }),
    exportConfiguration: () => send({ kind: 'exportConfiguration' }),
    previewConfiguration: () => send({ kind: 'previewConfiguration' }),
    importConfiguration: (id, applySettings) => mutate({ kind: 'importConfiguration', id, applySettings }),
    discardConfiguration: (id) => send({ kind: 'discardConfiguration', id }),
  };
}

export const planner = createDesktopService();
