import { FolderOpen, History, Info, SearchX, SquareTerminal } from 'lucide-react';
import { useState } from 'react';
import { dateKey, daysBetween, formatBytes, formatDateTime, formatDuration } from '../domain/dates';
import type { Outcome, Project, RunRecord } from '../domain/models';
import { useClock } from '../state/use-clock';
import { outcomeOrder } from '../domain/selectors';
import { EmptyState, IconButton, StatusPill, statusInfo } from '../ui/primitives';

type Period = 'all' | '7' | '30' | '90' | 'custom';

export function HistoryPage({ projects, records, projectId, onProjectChange, onLogs, onDetails, onFolder }: {
  projects: Project[];
  records: RunRecord[];
  projectId: string;
  onProjectChange: (id: string) => void;
  onLogs: (run: RunRecord) => void;
  onDetails: (run: RunRecord) => void;
  onFolder: (run: RunRecord) => void;
}) {
  const [status, setStatus] = useState<Outcome | ''>('');
  const [period, setPeriod] = useState<Period>('all');
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const now = useClock();
  const choices = new Map(projects.map(({ id, name }) => [id, name]));
  for (const record of records) {
    if (!choices.has(record.projectId)) choices.set(record.projectId, record.projectName);
  }
  const projectFilter = choices.has(projectId) ? projectId : '';
  const invalidRange = period === 'custom' && from && until && from > until;
  const visible = records.filter((run) => {
    if (projectFilter && run.projectId !== projectFilter) return false;
    if (status && run.outcome !== status) return false;
    if (period === 'all') return true;
    const start = new Date(run.startedAt);
    if (period === 'custom') {
      const date = dateKey(start);
      return !invalidRange && (!from || from <= date) && (!until || date <= until);
    }
    const days = daysBetween(start, now);
    return days >= 0 && days < Number(period);
  });

  function reset() {
    onProjectChange('');
    setStatus('');
    setPeriod('all');
    setFrom('');
    setUntil('');
  }

  return (
    <>
      <div className="page-header">
        <div><h1 tabIndex={-1}>Історія запусків</h1><p className="page-subtitle">Результати виконання та журнали бекапів</p></div>
      </div>
      <section className="surface history-filters" aria-label="Фільтри історії">
        <div className="filter-controls">
          <label className="filter-field">
            <span>Проєкт</span>
            <select value={projectFilter} onChange={(event) => onProjectChange(event.target.value)}>
              <option value="">Усі проєкти</option>
              {[...choices].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="filter-field">
            <span>Статус</span>
            <select value={status} onChange={(event) => setStatus(event.target.value as Outcome | '')}>
              <option value="">Усі статуси</option>
              {outcomeOrder.map((value) => <option key={value} value={value}>{statusInfo[value].label}</option>)}
            </select>
          </label>
          <label className="filter-field">
            <span>Період</span>
            <select value={period} onChange={(event) => setPeriod(event.target.value as Period)}>
              <option value="all">Увесь час</option>
              <option value="7">Останні 7 днів</option>
              <option value="30">Останні 30 днів</option>
              <option value="90">Останні 90 днів</option>
              <option value="custom">Вибрати дати</option>
            </select>
          </label>
        </div>
        {period === 'custom' && (
          <div className="custom-range">
            <label className="filter-field"><span>З дати</span><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
            <label className="filter-field"><span>До дати</span><input type="date" value={until} onChange={(event) => setUntil(event.target.value)} /></label>
            {invalidRange && <span role="alert" className="field-error">Кінцева дата має бути після початкової або збігатися з нею.</span>}
          </div>
        )}
      </section>
      <section className="history-section" aria-labelledby="history-table-title">
        <div className="section-title">
          <h2 id="history-table-title">Запуски</h2><span className="count-pill">{visible.length}</span>
        </div>
        {visible.length ? (
          <div className="surface history-table-wrap">
            <table className="history-table" aria-labelledby="history-table-title">
              <thead><tr>
                <th scope="col">Проєкт</th><th scope="col">Час запуску</th><th scope="col">Тривалість</th>
                <th scope="col">Результат</th><th scope="col">Код</th><th scope="col">Архів</th><th scope="col" className="history-log-heading">Дії</th>
              </tr></thead>
              <tbody>
                {visible.map((run) => (
                  <tr key={run.id}>
                    <th scope="row">{run.projectName}</th>
                    <td><time dateTime={run.startedAt}>{formatDateTime(run.startedAt)}</time></td>
                    <td className="time-cell">{formatDuration(run.durationMs)}</td>
                    <td><StatusPill status={run.outcome} /></td>
                    <td className="time-cell">{run.exitCode ?? '—'}</td>
                    <td className="history-archive">
                      {!run.archive ? '—' : run.availability === 'missing' ? <StatusPill status="archive-missing" />
                        : run.availability === 'unavailable' ? <StatusPill status="disk-unavailable" />
                          : run.availability === 'checking' ? 'Перевіряємо…'
                            : <span title={run.archive.name}>{formatBytes(run.archive.sizeBytes)} · {run.archive.verification === 'full' ? 'Повна' : 'Каталог'}</span>}
                    </td>
                    <td><div className="history-actions">
                      {run.archive && <IconButton icon={FolderOpen} label={'Папка архіву · ' + run.projectName} onClick={() => onFolder(run)} />}
                      <IconButton icon={Info} label={'Деталі · ' + run.projectName} onClick={() => onDetails(run)} />
                      <button type="button" className="button button-subtle history-log-button" aria-label={'Логи · ' + run.projectName} onClick={() => onLogs(run)}>
                        <SquareTerminal size={15} aria-hidden="true" /><span>Логи</span>
                      </button>
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="surface empty-surface">
            {records.length ? (
              <EmptyState icon={SearchX} title="Немає збігів" description="Змініть проєкт, статус або період.">
                <button type="button" className="button button-secondary" onClick={reset}>Скинути фільтри</button>
              </EmptyState>
            ) : (
              <EmptyState icon={History} title="Запусків ще не було" description="Історія поповнюватиметься після завершення бекапів." />
            )}
          </div>
        )}
      </section>
    </>
  );
}
