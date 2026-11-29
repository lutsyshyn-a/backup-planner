import { AnimatePresence, motion } from 'motion/react';
import { FolderOpen, MoreHorizontal, Play, SearchX, Server, Timer, Activity } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import type { MouseEvent } from 'react';
import { formatDateTime } from '../../domain/dates';
import { providers } from '../../domain/models';
import type { PlannerSnapshot, Project } from '../../domain/models';
import { getFreshness, getProjectStatus, latestRuns, stageStatuses } from '../../domain/selectors';
import type { ProjectStatus } from '../../domain/selectors';
import { EmptyState, IconButton, StatusPill, statusInfo } from '../../ui/primitives';
import { ProjectGlyph, ProviderLabel } from '../../ui/project-identity';
import { easeOut, useAnimations } from '../../ui/motion';
import { ProjectMenu } from './project-menu';
import type { ProjectMenuAnchor } from './project-menu';

interface ProjectActions {
  onRun: (project: Project) => void;
  onFolder: (project: Project) => void;
  onEdit: (project: Project) => void;
  onHistory: (project: Project) => void;
  onDelete: (project: Project) => void;
}

const isProjectBusy = (status: ProjectStatus) => stageStatuses.has(status) || status === 'queued';

export function ProjectCollection({ snapshot, now, search, onClearSearch, onAdd, ...actions }: ProjectActions & {
  snapshot: PlannerSnapshot;
  now: Date;
  search: string;
  onClearSearch: () => void;
  onAdd: () => void;
}) {
  const [menu, setMenu] = useState<ProjectMenuAnchor | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const animations = useAnimations();
  const cards = snapshot.preferences.projectView === 'cards';
  const latest = useMemo(() => latestRuns(snapshot.history), [snapshot.history]);
  const query = search.trim().toLocaleLowerCase('uk-UA');
  const matched = snapshot.projects.filter((project) => [
    project.name, project.description, providers[project.provider], project.connection.database,
  ].join(' ').toLocaleLowerCase('uk-UA').includes(query));
  const menuProject = matched.find((project) => project.id === menu?.projectId);
  const statusOf = (project: Project) => getProjectStatus(project, snapshot, latest.get(project.id), now);

  function openMenu(event: MouseEvent<HTMLElement>, projectId: string) {
    event.preventDefault();
    if (event.type === 'contextmenu') {
      const element = event.currentTarget.querySelector<HTMLElement>('.project-more');
      if (element) setMenu({ projectId, element, x: event.clientX + 150, y: event.clientY });
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    if (menu?.projectId === projectId) closeMenu();
    else setMenu({ projectId, element: event.currentTarget, x: rect.right, y: rect.bottom + 4 });
  }

  if (!snapshot.projects.length) {
    return (
      <div className="surface empty-surface">
        <EmptyState icon={Server} title={snapshot.ready ? 'Додайте перший проєкт' : 'Робочий простір'}
          description={snapshot.ready ? 'Налаштуйте підключення PostgreSQL і виберіть папку для резервних копій.' : undefined}>
          {snapshot.ready && <button type="button" className="button button-secondary" onClick={onAdd}>Додати проєкт</button>}
        </EmptyState>
      </div>
    );
  }
  if (!matched.length) {
    return (
      <div className="surface empty-surface">
        <EmptyState icon={SearchX} title="Проєкти не знайдено" description="Спробуйте іншу назву або провайдера.">
          <button type="button" className="button button-secondary" onClick={onClearSearch}>Очистити пошук</button>
        </EmptyState>
      </div>
    );
  }

  return (
    <>
      <motion.div
        key={cards ? 'cards' : 'table'} role={cards ? undefined : 'table'} aria-label="Проєкти"
        className={cards ? 'project-grid' : 'surface project-table'} initial={animations ? { opacity: 0.65 } : false}
        animate={{ opacity: 1 }} transition={{ duration: animations ? 0.18 : 0 }}
      >
        {!cards && (
          <div className="project-table-header project-columns" role="row">
            <span role="columnheader">Проєкт</span>
            <span role="columnheader" className="project-provider-cell">Провайдер</span>
            <span role="columnheader" className="project-date-cell">Останній бекап</span>
            <span role="columnheader">Статус</span>
            <span role="columnheader" className="table-actions-heading">Дії</span>
          </div>
        )}
        <AnimatePresence key={query} initial={!query} mode="popLayout">
          {matched.map((project, index) => {
            const status = statusOf(project);
            return (
              <motion.div
                key={project.id} role={cards ? 'article' : 'row'} aria-label={cards ? project.name : undefined}
                layout={animations ? 'position' : false} layoutDependency={snapshot.projects}
                className={cards ? 'surface project-card' : 'project-row project-columns'}
                initial={animations ? { opacity: 0, y: 4 } : false}
                animate={{ opacity: 1, y: 0, transition: { duration: animations ? 0.19 : 0, delay: animations ? Math.min(index, 8) * 0.022 : 0, ease: easeOut } }}
                exit={{ opacity: 0, scale: 0.98, transition: { duration: animations ? 0.15 : 0 } }}
                transition={{ layout: { duration: animations ? 0.2 : 0, ease: easeOut } }}
                onContextMenu={(event) => openMenu(event, project.id)}
              >
                <ProjectItem
                  project={project} status={status} now={now} cards={cards} onRun={actions.onRun}
                  onFolder={actions.onFolder} menuOpen={menuProject?.id === project.id}
                  onMenu={(event) => openMenu(event, project.id)}
                />
              </motion.div>
            );
          })}
        </AnimatePresence>
      </motion.div>
      <AnimatePresence>
        {menu && menuProject && (
          <ProjectMenu
            key={menu.projectId} anchor={menu} busy={isProjectBusy(statusOf(menuProject))} onDismiss={closeMenu}
            onEdit={() => { closeMenu(); actions.onEdit(menuProject); }}
            onHistory={() => { closeMenu(); actions.onHistory(menuProject); }}
            onDelete={() => { closeMenu(); actions.onDelete(menuProject); }}
          />
        )}
      </AnimatePresence>
    </>
  );
}

function ProjectItem({ project, status, now, cards, onRun, onFolder, onMenu, menuOpen }: {
  project: Project;
  status: ProjectStatus;
  now: Date;
  cards: boolean;
  onRun: ProjectActions['onRun'];
  onFolder: ProjectActions['onFolder'];
  onMenu: (event: MouseEvent<HTMLButtonElement>) => void;
  menuOpen: boolean;
}) {
  const inQueue = isProjectBusy(status);
  const runLabel = inQueue ? statusInfo[status].label : 'Запустити';
  const runIcon = status === 'queued' ? Timer : inQueue ? Activity : Play;
  const last = project.lastSuccessAt
    ? <time dateTime={project.lastSuccessAt}>{formatDateTime(project.lastSuccessAt)}</time>
    : <span className="no-date" aria-label="Успішних запусків ще немає">—</span>;
  const provider = <ProviderLabel provider={project.provider} />;
  const title = statusInfo[getFreshness(project, now)].label;
  const pill = <StatusPill status={status} feedback title={'Актуальність · ' + title} />;
  const more = (
    <IconButton
      icon={MoreHorizontal} className="project-more" label={'Дії для ' + project.name}
      aria-haspopup="menu" aria-expanded={menuOpen} onClick={onMenu}
    />
  );
  const folder = <IconButton icon={FolderOpen} label={'Відкрити папку · ' + project.name} onClick={() => onFolder(project)} />;
  const identity = (
    <>
      <ProjectGlyph color={project.color} icon={project.icon} />
      <div className="project-name-wrap">
        <strong className="project-name" title={project.name}>{project.name}</strong>
        <span className="project-inline-provider">{provider}</span>
      </div>
    </>
  );

  if (cards) {
    const RunIcon = runIcon;
    return (
      <>
        <div className="card-heading"><div className="project-identity">{identity}</div>{more}</div>
        <div className="card-info"><span>Останній бекап</span>{last}</div>
        <div className="card-footer">
          {pill}
          <div className="project-actions">
            {folder}
            <IconButton
              icon={RunIcon} className="run-button" label={runLabel + ' · ' + project.name}
              disabled={inQueue} onClick={() => onRun(project)}
            />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div role="cell" className="project-identity">{identity}</div>
      <div role="cell" className="project-provider-cell">{provider}</div>
      <div role="cell" className="project-date-cell">{last}</div>
      <div role="cell" className="project-status-cell">{pill}</div>
      <div role="cell" className="project-actions">
        <IconButton icon={runIcon} className="run-button" label={runLabel + ' · ' + project.name} disabled={inQueue} onClick={() => onRun(project)} />
        {folder}
        {more}
      </div>
    </>
  );
}
