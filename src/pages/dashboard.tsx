import { AlertCircle, Check, Database, LayoutGrid, List, Play, Plus, Search, ShieldCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties } from 'react';
import { formatFullDate } from '../domain/dates';
import type { PlannerSnapshot, Preferences, Project } from '../domain/models';
import { isBusy, summarizeWorkspace } from '../domain/selectors';
import { ProjectCollection } from '../features/projects/project-collection';
import { useClock } from '../state/use-clock';
import { easeOut, useAnimations } from '../ui/motion';
import { IconButton } from '../ui/primitives';

export function Dashboard({
  snapshot, search, onSearch, onView, onAdd, onEdit, onDelete, onHistory, onFolder, onRun, onRunAll,
}: {
  snapshot: PlannerSnapshot;
  search: string;
  onSearch: (search: string) => void;
  onView: (view: Preferences['projectView']) => void;
  onAdd: () => void;
  onEdit: (project: Project) => void;
  onDelete: (project: Project) => void;
  onHistory: (project: Project) => void;
  onFolder: (project: Project) => void;
  onRun: (project: Project) => void;
  onRunAll: () => void;
}) {
  const now = useClock(1000);
  const busy = isBusy(snapshot);
  const batch = busy && snapshot.batch && snapshot.batch.completed < snapshot.batch.total ? snapshot.batch : null;
  return (
    <>
      <div className="page-header">
        <div><h1 tabIndex={-1}>Огляд резервних копій</h1><p className="page-subtitle">{formatFullDate(now)}</p></div>
        <button
          type="button" className="button button-primary"
          disabled={!snapshot.ready || busy || !snapshot.projects.length} onClick={onRunAll}
        >
          {batch ? <span className="spinner" aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          {batch ? 'Запуски в черзі' : 'Запустити всі бекапи'}
        </button>
      </div>
      <Summary snapshot={snapshot} now={now} />
      <section className="project-section" aria-labelledby="projects-title">
        <div className="project-toolbar">
          <div className="section-title">
            <h2 id="projects-title">Проєкти</h2>
            <span className="count-pill">{snapshot.projects.length}</span>
          </div>
          <div className="project-toolbar-actions">
            <div className="search-box project-search">
              <Search size={16} aria-hidden="true" />
              <input
                id="project-search" type="search" aria-label="Пошук проєктів" aria-keyshortcuts="Control+K"
                placeholder="Пошук проєктів" value={search} onChange={(event) => onSearch(event.target.value)}
              />
              {!search && <kbd aria-hidden="true">Ctrl K</kbd>}
            </div>
            <div className="segmented-control" role="group" aria-label="Подання проєктів">
              <IconButton
                icon={List} label="Компактний список"
                aria-pressed={snapshot.preferences.projectView === 'list'} onClick={() => onView('list')}
              />
              <IconButton
                icon={LayoutGrid} label="Картки"
                aria-pressed={snapshot.preferences.projectView === 'cards'} onClick={() => onView('cards')}
              />
            </div>
            <button type="button" className="button button-secondary add-project" disabled={!snapshot.ready} onClick={onAdd} aria-keyshortcuts="Control+N">
              <Plus size={16} aria-hidden="true" /><span>Додати проєкт</span>
            </button>
          </div>
        </div>
        <ProjectCollection
          snapshot={snapshot} now={now} search={search} onClearSearch={() => onSearch('')}
          onAdd={onAdd} onEdit={onEdit} onDelete={onDelete} onHistory={onHistory} onFolder={onFolder} onRun={onRun}
        />
      </section>
    </>
  );
}

function AnimatedNumber({ value }: { value: number }) {
  const animations = useAnimations();
  return (
    <span className="metric-number">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.span
          key={value} initial={animations ? { opacity: 0, y: 5 } : false}
          animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
          transition={{ duration: animations ? 0.18 : 0, ease: easeOut }}
        >
          {value}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

function Summary({ snapshot, now }: { snapshot: PlannerSnapshot; now: Date }) {
  const summary = summarizeWorkspace(snapshot.projects, now);
  const metrics = [
    { label: 'Усі проєкти', value: summary.total, icon: Database, tone: 'violet' },
    { label: 'Актуальні копії', value: summary.current, icon: Check, tone: 'green' },
    { label: 'Потребують бекапу', value: summary.needsBackup, icon: AlertCircle, tone: 'amber' },
  ] as const;
  const label = !summary.total ? 'Ще немає проєктів' : summary.needsBackup ? 'Потребує уваги' : 'Копії актуальні';
  return (
    <section className="overview" aria-label="Стан резервних копій">
      <div className="surface coverage-card">
        <div className="coverage-copy">
          <span className="coverage-label"><ShieldCheck size={15} aria-hidden="true" /> Актуальність</span>
          <strong>{label}</strong>
          <span className="coverage-description">
            {summary.total ? summary.current + ' з ' + summary.total + ' у межах інтервалу' : 'Додайте проєкт, щоб почати'}
          </span>
        </div>
        <div className="coverage-ring-frame" aria-hidden="true">
          <div className="coverage-ring" style={{ '--coverage': summary.percent + '%' } as CSSProperties}>
            <div className="coverage-ring-core"><AnimatedNumber value={summary.percent} /><span>%</span></div>
          </div>
        </div>
      </div>
      <div className="surface metrics">
        {metrics.map(({ label: name, value, icon: Icon, tone }) => (
          <div className="metric" key={name}>
            <span className={'metric-icon tone-' + tone}><Icon size={17} aria-hidden="true" /></span>
            <AnimatedNumber value={value} />
            <span className="metric-label">{name}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
