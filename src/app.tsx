import { AlertTriangle } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { formatBytes, formatDuration } from './domain/dates';
import type { Project, RunRecord } from './domain/models';
import { isBusy } from './domain/selectors';
import { LogConsole } from './features/console/log-console';
import { RunDetails } from './features/console/run-details';
import { PasswordPrompt } from './features/projects/password-prompt';
import { ProjectEditor } from './features/projects/project-editor';
import { UpdateDialog, useUpdates } from './features/updates';
import { CalendarPage } from './pages/calendar';
import { Dashboard } from './pages/dashboard';
import { HistoryPage } from './pages/history';
import { SettingsPage } from './pages/settings';
import { planner, uiError } from './services/application';
import type { PlannerService } from './services/contracts';
import { Modal } from './ui/modal';
import { AnimationContext, easeOut, useAnimations } from './ui/motion';
import { Sidebar, TitleBar } from './ui/shell';
import type { Section } from './ui/shell';
import { ToastTray } from './ui/toasts';
import type { Notice, ToastItem } from './ui/toasts';
import { useMediaQuery } from './ui/use-media-query';

type Dialog =
  | { type: 'new' }
  | { type: 'edit' | 'delete'; project: Project }
  | { type: 'details'; run: RunRecord };

export function App({ service = planner }: { service?: PlannerService }) {
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot, service.getSnapshot);
  const { preferences } = snapshot;
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  const systemLight = useMediaQuery('(prefers-color-scheme: light)');
  const animations = preferences.animations && !reduced;
  const [section, setSection] = useState<Section>('dashboard');
  const [search, setSearch] = useState('');
  const [historyProject, setHistoryProject] = useState('');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [logsId, setLogsId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const pageRef = useRef<HTMLElement>(null);
  const pendingFocus = useRef<'search' | 'heading' | null>(null);
  const toastSequence = useRef(0);

  useEffect(() => { void service.initialize(); }, [service]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = preferences.theme === 'system'
      ? (systemLight ? 'light' : 'dark')
      : preferences.theme;
  }, [preferences.theme, systemLight]);
  useLayoutEffect(() => { document.documentElement.dataset.motion = animations ? 'on' : 'off'; }, [animations]);

  const notify = useCallback((notice: Notice) => {
    const id = (++toastSequence.current).toString();
    setToasts((current) => [...current.slice(-2), { ...notice, id }]);
  }, []);
  const dismissToast = useCallback((id: string) => setToasts((current) => current.filter((notice) => notice.id !== id)), []);
  const updates = useUpdates(snapshot.ready, preferences.autoUpdates, notify);
  useEffect(() => service.onRunFinished((run) => {
    const mode = service.getSnapshot().preferences.notifications;
    const problem = ['error', 'interrupted', 'warning'].includes(run.outcome);
    if (mode === 'off' || (mode === 'errors' && !problem)) return;
    const titles = {
      success: 'Бекап завершено', warning: 'Бекап завершено з попередженнями', error: 'Помилка бекапу',
      cancelled: 'Бекап скасовано', interrupted: 'Бекап перервано', skipped: 'Проєкт пропущено',
    };
    const detail = run.archive
      ? [run.projectName, formatBytes(run.archive.sizeBytes), formatDuration(run.durationMs)].join(' · ')
      : run.projectName;
    const tone = run.outcome === 'success' ? 'success' : problem && run.outcome !== 'warning' ? 'error' : 'info';
    notify({ tone, title: titles[run.outcome], detail });
  }), [service, notify]);

  const navigate = useCallback((target: Section, focus: 'search' | 'heading' = 'heading') => {
    if (target === section) {
      if (focus === 'search') document.getElementById('project-search')?.focus();
      return;
    }
    pendingFocus.current = focus;
    setSection(target);
  }, [section]);
  const mountPage = useCallback((frame: HTMLDivElement) => {
    pageRef.current?.scrollTo({ top: 0 });
    if (pendingFocus.current) {
      const selector = pendingFocus.current === 'search' ? '#project-search' : 'h1';
      frame.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
      pendingFocus.current = null;
    }
  }, []);
  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (!event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || dialog || document.querySelector('dialog[open]')) return;
      const key = event.key.toLowerCase();
      if (key === 'k') {
        event.preventDefault();
        navigate('dashboard', 'search');
      } else if (key === 'n' && snapshot.ready) {
        event.preventDefault();
        setDialog({ type: 'new' });
      }
    }
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [dialog, navigate, snapshot.ready]);

  function showLogs(run?: RunRecord) {
    setLogsId(run?.id ?? null);
    setConsoleOpen(true);
  }

  function failed(error: unknown) { notify({ tone: 'error', title: uiError(error).message }); }
  function start(project?: Project) { void service.start(project?.id).then(() => showLogs()).catch(failed); }

  function saved(name: string, editing: boolean) {
    setDialog(null);
    if (!editing) {
      setSearch('');
      navigate('dashboard');
    }
    notify({ tone: 'success', title: editing ? 'Зміни збережено' : 'Проєкт додано', detail: name });
  }

  function deleteProject(id: string) {
    void service.deleteProject(id).then(() => {
      setDialog(null);
      notify({ tone: 'success', title: 'Проєкт видалено' });
    }).catch(failed);
  }

  const closeDialog = () => setDialog(null);
  const waiting = snapshot.activeRun?.stage === 'waiting-password' ? snapshot.activeRun : null;
  const details = dialog?.type === 'details' ? snapshot.history.find((run) => run.id === dialog.run.id) ?? dialog.run : null;
  const page = {
    dashboard: (
      <Dashboard snapshot={snapshot} search={search} onSearch={setSearch}
        onView={(projectView) => void service.setPreferences({ projectView }).catch(failed)}
        onAdd={() => setDialog({ type: 'new' })} onEdit={(project) => setDialog({ type: 'edit', project })}
        onDelete={(project) => setDialog({ type: 'delete', project })}
        onHistory={(project) => { setHistoryProject(project.id); navigate('history'); }}
        onFolder={(project) => void service.openFolder({ project: project.id }).catch(failed)} onRun={start} onRunAll={() => start()} />
    ),
    history: (
      <HistoryPage projects={snapshot.projects} records={snapshot.history} projectId={historyProject}
        onProjectChange={setHistoryProject} onLogs={showLogs} onDetails={(run) => setDialog({ type: 'details', run })}
        onFolder={(run) => void service.openFolder({ archive: run.id }).catch(failed)} />
    ),
    calendar: <CalendarPage projects={snapshot.projects} history={snapshot.history} onLogs={showLogs} />,
    settings: (
      <SettingsPage snapshot={snapshot} busy={isBusy(snapshot)} service={service} updates={updates}
        onChange={(changes) => void service.setPreferences(changes).catch(failed)} />
    ),
  }[section];

  return (
    <AnimationContext.Provider value={animations}>
      <MotionConfig reducedMotion={animations ? 'never' : 'always'}>
        <motion.div className={'app-shell' + (preferences.compact ? ' density-compact' : '')}
          initial={animations ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: animations ? 0.22 : 0 }}>
          <TitleBar onNotice={notify} />
          <div className="app-workspace">
            <Sidebar current={section} onNavigate={(target) => navigate(target)} />
            <div className="work-area">
              <main className="main-scroll" ref={pageRef}>
                {(snapshot.storageIssue || snapshot.recovered || snapshot.startupError) && (
                  <div className="storage-banner" role="status">
                    <AlertTriangle size={17} aria-hidden="true" />
                    {snapshot.startupError ?? (snapshot.storageIssue
                      ? 'Є проблема із записом локального сховища. Перевірте вільне місце та права доступу.'
                      : 'Робочий простір відновлено з попередньої копії налаштувань.')}
                  </div>
                )}
                <AnimatePresence mode="wait" initial={false}><PageFrame key={section} onMount={mountPage}>{page}</PageFrame></AnimatePresence>
              </main>
              <LogConsole snapshot={snapshot} expanded={consoleOpen} selectedId={logsId} onLive={() => setLogsId(null)}
                onToggle={() => setConsoleOpen((open) => !open)} onNotice={notify}
                onCancel={() => void service.cancel().catch(failed)} onStop={() => void service.stopQueue().catch(failed)} />
            </div>
          </div>
          <ToastTray items={toasts} onDismiss={dismissToast} />
        </motion.div>
        <AnimatePresence mode="wait">
          {dialog?.type === 'new' && <ProjectEditor key="new" backupRoot={snapshot.settings.backupRoot} service={service} onDismiss={closeDialog} onSaved={(name) => saved(name, false)} />}
          {dialog?.type === 'edit' && <ProjectEditor key={'edit-' + dialog.project.id} project={dialog.project} service={service}
            backupRoot={snapshot.settings.backupRoot} onDismiss={closeDialog} onSaved={(name) => saved(name, true)} />}
          {dialog?.type === 'delete' && (
            <Modal key="delete" title={'Видалити «' + dialog.project.name + '»?'} description="Архіви й записи запусків залишаться на диску."
              onDismiss={closeDialog}
              footer={(
                <div className="modal-actions">
                  <button type="button" className="button button-secondary" data-initial-focus onClick={closeDialog}>Скасувати</button>
                  <button type="button" className="button button-danger" onClick={() => deleteProject(dialog.project.id)}>Видалити проєкт</button>
                </div>
              )} />
          )}
          {details && <RunDetails key={details.id} run={details} onDismiss={closeDialog}
            onLogs={() => { showLogs(details); closeDialog(); }} onFolder={() => void service.openFolder({ archive: details.id }).catch(failed)} />}
          {!dialog && waiting && <PasswordPrompt key={waiting.id} run={waiting} service={service}
            canStop={snapshot.queue.length > 0 || !!snapshot.batch && snapshot.batch.completed < snapshot.batch.total} />}
          {!dialog && !waiting && updates.prompt && updates.available && <UpdateDialog key="update" updates={updates} busy={isBusy(snapshot)} />}
        </AnimatePresence>
      </MotionConfig>
    </AnimationContext.Provider>
  );
}

function PageFrame({ children, onMount }: { children: ReactNode; onMount: (element: HTMLDivElement) => void }) {
  const frame = useRef<HTMLDivElement>(null);
  const animations = useAnimations();
  useLayoutEffect(() => { if (frame.current) onMount(frame.current); }, [onMount]);
  return (
    <motion.div ref={frame} className="page-frame"
      initial={animations ? { opacity: 0, y: 5 } : false} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -3 }}
      transition={{ duration: animations ? 0.18 : 0, ease: easeOut, opacity: { duration: animations ? 0.15 : 0 } }}>
      {children}
    </motion.div>
  );
}
