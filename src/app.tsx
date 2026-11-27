import { AlertTriangle, Copy, FolderOpen } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { Project, ProjectDraft, RunRecord } from './domain/models';
import { isBusy } from './domain/selectors';
import { LogConsole } from './features/console/log-console';
import { ProjectEditor } from './features/projects/project-editor';
import { CalendarPage } from './pages/calendar';
import { Dashboard } from './pages/dashboard';
import { HistoryPage } from './pages/history';
import { SettingsPage } from './pages/settings';
import { copyText, errorMessage, openBackupFolder } from './platform/desktop';
import { planner } from './services/application';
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
  | { type: 'edit'; project: Project }
  | { type: 'delete'; project: Project }
  | { type: 'clear' | 'restore' }
  | { type: 'folder'; project: Project; explanation: string };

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

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = preferences.theme === 'system'
      ? (systemLight ? 'light' : 'dark')
      : preferences.theme;
  }, [preferences.theme, systemLight]);

  useLayoutEffect(() => {
    document.documentElement.dataset.motion = animations ? 'on' : 'off';
  }, [animations]);

  const notify = useCallback((notice: Notice) => {
    const id = (++toastSequence.current).toString();
    setToasts((current) => [...current.slice(-2), { ...notice, id }]);
  }, []);
  const dismissToast = useCallback((id: string) => setToasts((current) => current.filter((notice) => notice.id !== id)), []);

  useEffect(() => service.onRunFinished((run) => {
    const mode = service.getSnapshot().preferences.notifications;
    const success = run.outcome === 'success';
    if (mode === 'off' || (mode === 'errors' && success)) return;
    const titles = {
      success: 'Бекап завершено',
      error: 'Помилка бекапу',
      missing: 'Скрипт не знайдено',
    };
    notify({ tone: success ? 'success' : 'error', title: titles[run.outcome], detail: run.projectName });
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
      } else if (key === 'n') {
        event.preventDefault();
        setDialog({ type: 'new' });
      }
    }
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [dialog, navigate]);

  function showLogs(run?: RunRecord) {
    setLogsId(run?.id ?? null);
    setConsoleOpen(true);
  }

  function start(project?: Project) {
    const started = project ? service.runProject(project.id) : service.runAll();
    if (started) showLogs();
  }

  function saveProject(draft: ProjectDraft, id?: string) {
    const result = service.saveProject(draft, id);
    if (result.ok) {
      setDialog(null);
      if (!id) {
        setSearch('');
        navigate('dashboard');
      }
      notify({ tone: 'success', title: id ? 'Зміни збережено' : 'Проєкт додано', detail: result.project.name });
    }
    return result;
  }

  async function openFolder(project: Project) {
    if (!project.backupDirectory) {
      setDialog({ type: 'folder', project, explanation: 'Виберіть папку резервних копій під час редагування проєкту.' });
      return;
    }
    try {
      const result = await openBackupFolder(project.backupDirectory);
      if (result === 'demo') {
        setDialog({ type: 'folder', project, explanation: 'Цей шлях належить демонстраційному набору. Виберіть наявну папку, щоб відкривати її у Провіднику.' });
      } else if (result === 'preview') {
        setDialog({ type: 'folder', project, explanation: 'Цю папку можна відкрити у Провіднику з Windows-застосунку.' });
      }
    } catch (error) {
      notify({ tone: 'error', title: 'Не вдалося відкрити папку', detail: errorMessage(error, 'Перевірте шлях у проєкті.') });
    }
  }

  function confirm(kind: 'delete' | 'clear' | 'restore', apply: () => boolean) {
    const done = apply();
    setDialog(null);
    if (!done) {
      notify({ tone: 'error', title: 'Дія зараз недоступна', detail: 'Перевірте, чи завершилися активні запуски.' });
      return;
    }
    if (kind !== 'delete') {
      setSearch('');
      setHistoryProject('');
      setLogsId(null);
    }
    const text = { delete: 'Проєкт видалено', clear: 'Робочий простір очищено', restore: 'Демонстраційні дані відновлено' };
    notify({ tone: 'success', title: text[kind] });
  }

  const closeDialog = () => setDialog(null);
  const folderProject = dialog?.type === 'folder' ? dialog.project : null;
  const folderBusy = folderProject && (snapshot.activeRun?.projectId === folderProject.id || snapshot.queue.some((job) => job.projectId === folderProject.id));
  const page = {
    dashboard: (
      <Dashboard
        snapshot={snapshot} search={search} onSearch={setSearch} onView={(projectView) => service.setPreferences({ projectView })}
        onAdd={() => setDialog({ type: 'new' })} onEdit={(project) => setDialog({ type: 'edit', project })}
        onDelete={(project) => setDialog({ type: 'delete', project })}
        onHistory={(project) => { setHistoryProject(project.id); navigate('history'); }}
        onFolder={(project) => void openFolder(project)} onRun={start} onRunAll={() => start()}
      />
    ),
    history: <HistoryPage projects={snapshot.projects} records={snapshot.history} projectId={historyProject} onProjectChange={setHistoryProject} onLogs={showLogs} />,
    calendar: <CalendarPage projects={snapshot.projects} history={snapshot.history} onLogs={showLogs} />,
    settings: (
      <SettingsPage
        preferences={preferences} busy={isBusy(snapshot)} onChange={service.setPreferences}
        onClear={() => setDialog({ type: 'clear' })} onRestore={() => setDialog({ type: 'restore' })}
      />
    ),
  }[section];

  return (
    <AnimationContext.Provider value={animations}>
      <MotionConfig reducedMotion={animations ? 'never' : 'always'}>
        <motion.div
          className={'app-shell' + (preferences.compact ? ' density-compact' : '')}
          initial={animations ? { opacity: 0 } : false} animate={{ opacity: 1 }}
          transition={{ duration: animations ? 0.22 : 0 }}
        >
          <TitleBar onNotice={notify} />
          <div className="app-workspace">
            <Sidebar current={section} onNavigate={(target) => navigate(target)} />
            <div className="work-area">
              <main className="main-scroll" ref={pageRef}>
                {snapshot.storageIssue && (
                  <div className="storage-banner" role="status">
                    <AlertTriangle size={17} aria-hidden="true" />
                    Є проблема з локальним сховищем. Зміни цієї сесії можуть зникнути після закриття.
                  </div>
                )}
                <AnimatePresence mode="wait" initial={false}>
                  <PageFrame key={section} onMount={mountPage}>{page}</PageFrame>
                </AnimatePresence>
              </main>
              <LogConsole
                snapshot={snapshot} expanded={consoleOpen} selectedId={logsId} onLive={() => setLogsId(null)}
                onToggle={() => setConsoleOpen((open) => !open)} onNotice={notify}
              />
            </div>
          </div>
          <ToastTray items={toasts} onDismiss={dismissToast} />
        </motion.div>
        <AnimatePresence mode="wait">
          {dialog?.type === 'new' && <ProjectEditor key="new" onDismiss={closeDialog} onSave={saveProject} />}
          {dialog?.type === 'edit' && <ProjectEditor key={'edit-' + dialog.project.id} project={dialog.project} onDismiss={closeDialog} onSave={saveProject} />}
          {dialog?.type === 'delete' && (
            <Confirmation
              key="delete" title={'Видалити «' + dialog.project.name + '»?'} detail="Записи запусків залишаться в історії."
              action="Видалити проєкт" destructive onDismiss={closeDialog}
              onConfirm={() => confirm('delete', () => service.deleteProject(dialog.project.id))}
            />
          )}
          {dialog?.type === 'clear' && (
            <Confirmation
              key="clear" title="Очистити дані?" detail="Буде видалено всі проєкти, історію та логи. Налаштування інтерфейсу збережуться."
              action="Очистити дані" destructive onDismiss={closeDialog} onConfirm={() => confirm('clear', service.clearWorkspace)}
            />
          )}
          {dialog?.type === 'restore' && (
            <Confirmation
              key="restore" title="Відновити демонстраційний набір?"
              detail="Шість зразків проєктів та їхні запуски замінять поточні проєкти й історію."
              action="Відновити набір" onDismiss={closeDialog} onConfirm={() => confirm('restore', service.restoreDemo)}
            />
          )}
          {dialog?.type === 'folder' && folderProject && (
            <Modal
              key="folder" title="Папка резервних копій" description={folderProject.name} onDismiss={closeDialog}
              footer={(
                <div className="modal-actions">
                  <button type="button" className="button button-secondary" data-initial-focus onClick={closeDialog}>Закрити</button>
                  <button
                    type="button" className="button button-primary" disabled={!!folderBusy}
                    onClick={() => setDialog({ type: 'edit', project: folderProject })}
                  >
                    Редагувати проєкт
                  </button>
                </div>
              )}
            >
              <div className="modal-body folder-body">
                <p>{dialog.explanation}</p>
                {folderProject.backupDirectory && (
                  <div className="folder-path">
                    <FolderOpen size={17} aria-hidden="true" /><code>{folderProject.backupDirectory}</code>
                    <button type="button" className="icon-button" title="Копіювати шлях" aria-label="Копіювати шлях" onClick={() => void (
                      copyText(folderProject.backupDirectory)
                        .then(() => notify({ tone: 'success', title: 'Шлях скопійовано' }))
                        .catch(() => notify({ tone: 'error', title: 'Не вдалося скопіювати шлях' }))
                    )}>
                      <Copy size={16} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            </Modal>
          )}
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
    <motion.div
      ref={frame} className="page-frame"
      initial={animations ? { opacity: 0, y: 5 } : false} animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -3 }}
      transition={{ duration: animations ? 0.18 : 0, ease: easeOut, opacity: { duration: animations ? 0.15 : 0 } }}
    >
      {children}
    </motion.div>
  );
}

function Confirmation({ title, detail, action, destructive, onDismiss, onConfirm }: {
  title: string; detail: string; action: string; destructive?: boolean; onDismiss: () => void; onConfirm: () => void;
}) {
  return (
    <Modal
      title={title} description={detail} onDismiss={onDismiss}
      footer={(
        <div className="modal-actions">
          <button type="button" className="button button-secondary" data-initial-focus onClick={onDismiss}>Скасувати</button>
          <button type="button" className={'button ' + (destructive ? 'button-danger' : 'button-primary')} onClick={onConfirm}>{action}</button>
        </div>
      )}
    />
  );
}
