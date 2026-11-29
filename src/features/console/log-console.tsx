import { Activity, ChevronDown, ChevronUp, CircleStop, Clipboard, ListX, Search, SquareTerminal } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { formatBytes, formatDateTime, formatDuration, formatLogTime } from '../../domain/dates';
import type { ActiveRun, PlannerSnapshot, RunRecord } from '../../domain/models';
import { stageLabels } from '../../domain/models';
import { copyText } from '../../platform/desktop';
import { useClock } from '../../state/use-clock';
import { easeOut, useAnimations } from '../../ui/motion';
import { IconButton, StatusPill } from '../../ui/primitives';
import type { Notice } from '../../ui/toasts';

function Elapsed({ since }: { since: string }) {
  const now = useClock(250);
  return <span className="elapsed" aria-label="Час виконання">{formatDuration(now.getTime() - Date.parse(since))}</span>;
}

export function LogConsole({ snapshot, expanded, selectedId, onToggle, onLive, onNotice, onCancel, onStop }: {
  snapshot: PlannerSnapshot;
  expanded: boolean;
  selectedId: string | null;
  onToggle: () => void;
  onLive: () => void;
  onNotice: (notice: Notice) => void;
  onCancel: () => void;
  onStop: () => void;
}) {
  const animations = useAnimations();
  const active = snapshot.activeRun;
  const selected = snapshot.history.find((run) => run.id === selectedId);
  const run = selected ?? active ?? snapshot.history[0];
  const batch = snapshot.batch;
  const batchRunning = Boolean(batch && batch.completed < batch.total);
  const running = active && active.stage !== 'waiting-password';
  return (
    <section className={'console-dock ' + (expanded ? 'console-expanded' : '')} aria-label="Поточна активність">
      {running && <div className="running-track" role="progressbar" aria-label="Виконання резервного копіювання"><span /></div>}
      <div className="dock-bar">
        <div className="dock-activity">
          <span className={'activity-icon ' + (active ? 'is-active' : '')}><Activity size={17} aria-hidden="true" /></span>
          <div className="dock-activity-copy">
            <span className="activity-title">Поточна активність</span>
            <span className="dock-detail" role="status">
              {active ? active.projectName + ' · ' + stageLabels[active.stage]
                : batchRunning ? 'Підготовка черги'
                  : batch ? 'Чергу завершено' : 'Немає активних запусків'}
            </span>
          </div>
          {active && <Elapsed since={active.startedAt} />}
          {batch && (
            <span className="batch-count" title={batch.successful + ' успішно · ' + batch.warnings + ' з попередженнями · ' + batch.failed + ' помилок · ' + batch.cancelled + ' скасовано · ' + batch.skipped + ' пропущено'}>
              {batch.completed} з {batch.total} завершено
            </span>
          )}
          {!batch && snapshot.queue.length > 0 && <span className="batch-count">У черзі {snapshot.queue.length}</span>}
        </div>
        <div className="dock-actions">
          {active && <IconButton icon={CircleStop} label="Скасувати поточний запуск" disabled={active.stage === 'finalizing'} onClick={onCancel} />}
          {(batchRunning || snapshot.queue.length > 0) && <IconButton icon={ListX} label="Зупинити чергу" onClick={onStop} />}
          <button type="button" className="button button-subtle console-toggle" aria-expanded={expanded}
            aria-controls="log-console" aria-label="Консоль" onClick={onToggle}>
            <SquareTerminal size={16} aria-hidden="true" /><span>Консоль</span>
            {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
          </button>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id="log-console" className="console-panel" role="region" aria-label="Консоль логів"
            initial={animations ? { height: 0, opacity: 0 } : false} animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }} transition={{ duration: animations ? 0.22 : 0, ease: easeOut }}
          >
            {!batchRunning && batch && (
              <div className="batch-summary" role="status">
                {batch.successful} успішно · {batch.warnings} з попередженнями · {batch.failed} помилок · {batch.cancelled} скасовано · {batch.skipped} пропущено
              </div>
            )}
            <LogContent run={run} selected={!!selected} onLive={onLive} onNotice={onNotice} />
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

function LogContent({ run, selected, onLive, onNotice }: {
  run?: ActiveRun | RunRecord;
  selected: boolean;
  onLive: () => void;
  onNotice: (notice: Notice) => void;
}) {
  const [search, setSearch] = useState('');
  const logList = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const query = search.trim().toLocaleLowerCase('uk-UA');
  const logs = run?.logs ?? [];
  const visible = logs.filter((log) => (log.level + ' ' + log.text + ' ' + formatLogTime(log.at)).toLocaleLowerCase('uk-UA').includes(query));
  const status = !run ? undefined : 'outcome' in run ? run.outcome : run.stage;

  useLayoutEffect(() => {
    follow.current = true;
  }, [run?.id, query]);

  useLayoutEffect(() => {
    const panel = logList.current;
    if (panel && follow.current) panel.scrollTop = query ? 0 : panel.scrollHeight;
  }, [visible.length, run?.id, query]);

  async function copy() {
    try {
      await copyText(logs.map((log) => formatLogTime(log.at) + ' [' + log.level + '] ' + log.text).join('\n'));
      onNotice({ tone: 'success', title: 'Логи скопійовано' });
    } catch {
      onNotice({ tone: 'error', title: 'Не вдалося скопіювати логи' });
    }
  }

  return (
    <div className="console-inner">
      <div className="console-toolbar">
        <div className="console-caption">
          <strong>{run?.projectName ?? 'Логи виконання'}</strong>
          {status && <StatusPill status={status} />}
          {selected && <button type="button" className="button button-subtle live-logs" onClick={onLive}>До поточного</button>}
        </div>
        <div className="console-tools">
          <div className="search-box log-search">
            <Search size={14} aria-hidden="true" />
            <input
              type="search" aria-label="Пошук у логах" placeholder="Пошук у логах" value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <IconButton icon={Clipboard} label="Копіювати всі логи" disabled={!logs.length} onClick={() => void copy()} />
        </div>
      </div>
      {run && 'archive' in run && run.archive && (
        <div className="console-archive">
          <span title={run.archive.name}>{run.archive.name}</span>
          <span>{formatBytes(run.archive.sizeBytes)} · {formatDuration(run.durationMs)} · {formatDateTime(run.finishedAt)}</span>
        </div>
      )}
      <div
        ref={logList} className="log-entries" role="region" aria-label="Записи журналу" tabIndex={0}
        onScroll={(event) => {
          const panel = event.currentTarget;
          follow.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 24;
        }}
      >
        {visible.map((log, index) => (
          <div className="log-line" key={log.at + '-' + index}>
            <time dateTime={log.at}>{formatLogTime(log.at)}</time>
            <span className={'log-level log-' + log.level.toLowerCase()}>{log.level}</span>
            <span>{log.text}</span>
          </div>
        ))}
        {!visible.length && (
          <p className="log-empty">{query ? 'Збігів у логах немає.' : 'Тут з’являться записи після запуску бекапу.'}</p>
        )}
      </div>
    </div>
  );
}
