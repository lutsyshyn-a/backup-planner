import { CalendarDays, ChevronLeft, ChevronRight, Clock3, History, ShieldAlert } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { addDays, dateKey, formatDay, formatFullDate, formatLogTime, formatMonth } from '../domain/dates';
import type { RunRecord, WorkspaceData } from '../domain/models';
import { calendarEvents, monthDays } from '../domain/selectors';
import type { CalendarEvent } from '../domain/selectors';
import { useClock } from '../state/use-clock';
import { EmptyState, IconButton } from '../ui/primitives';

const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
const eventTypes = {
  completed: { label: 'Виконано', icon: History },
  planned: { label: 'Рекомендовано', icon: Clock3 },
  overdue: { label: 'Прострочено', icon: ShieldAlert },
} as const;

export function CalendarPage({ projects, history, onLogs }: WorkspaceData & { onLogs: (run: RunRecord) => void }) {
  const today = useClock();
  const [selected, setSelected] = useState(() => addDays(today, 0));
  const { byDay, overdue } = useMemo(() => calendarEvents({ projects, history }, today), [projects, history, today]);
  const grid = useRef<HTMLDivElement>(null);
  const shouldFocusDay = useRef(false);
  const days = monthDays(selected);
  const todayKey = dateKey(today);
  const selectedKey = dateKey(selected);
  const activeEvents = byDay.get(selectedKey) ?? [];
  const olderOverdue = selectedKey === todayKey ? overdue : [];

  useLayoutEffect(() => {
    if (!shouldFocusDay.current) return;
    shouldFocusDay.current = false;
    grid.current?.querySelector<HTMLButtonElement>('[data-day="' + selectedKey + '"]')?.focus();
  }, [selectedKey]);

  function goTo(date: Date, focus = false) {
    if (dateKey(date) === selectedKey) return;
    shouldFocusDay.current = focus;
    setSelected(date);
  }

  function shiftMonth(delta: number, focus = false) {
    const next = new Date(selected.getFullYear(), selected.getMonth() + delta, 1, 12);
    goTo(next.getMonth() === today.getMonth() && next.getFullYear() === today.getFullYear() ? today : next, focus);
  }

  function onDayKey(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (offset !== undefined) {
      event.preventDefault();
      goTo(addDays(date, offset), true);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      goTo(addDays(date, (event.key === 'Home' ? 0 : 6) - (date.getDay() + 6) % 7), true);
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      shiftMonth(event.key === 'PageUp' ? -1 : 1, true);
    }
  }

  return (
    <>
      <div className="page-header">
        <div><h1 tabIndex={-1}>Календар бекапів</h1><p className="page-subtitle">Виконані бекапи та рекомендовані дати запуску</p></div>
      </div>
      <div className="calendar-layout">
        <section className="surface calendar-panel" aria-labelledby="calendar-month">
          <div className="calendar-toolbar">
            <h2 id="calendar-month">{formatMonth(selected)}</h2>
            <div className="month-controls">
              <button type="button" className="button button-secondary" onClick={() => goTo(today)}>Сьогодні</button>
              <div className="segmented-control">
                <IconButton icon={ChevronLeft} label="Попередній місяць" onClick={() => shiftMonth(-1)} />
                <IconButton icon={ChevronRight} label="Наступний місяць" onClick={() => shiftMonth(1)} />
              </div>
            </div>
          </div>
          <div className="calendar-weekdays" aria-hidden="true">
            {weekdays.map((day) => <span key={day}>{day}</span>)}
          </div>
          <div className="calendar-grid" ref={grid} role="group" aria-labelledby="calendar-month">
            {days.map((date) => {
              const key = dateKey(date);
              const events = byDay.get(key) ?? [];
              const kinds = [...new Set(events.map((event) => event.type))];
              const label = formatFullDate(date) + (kinds.length ? ', ' + kinds.map((type) =>
                eventTypes[type].label + ' ' + events.filter((event) => event.type === type).length).join(', ') : '');
              const elsewhere = date.getMonth() !== selected.getMonth();
              return (
                <button
                  key={key} type="button" data-day={key} className={'calendar-day ' + (elsewhere ? 'outside-month' : '')}
                  aria-label={label} aria-pressed={key === selectedKey} aria-current={key === todayKey ? 'date' : undefined}
                  tabIndex={key === selectedKey ? 0 : -1} onClick={() => goTo(date)} onKeyDown={(event) => onDayKey(event, date)}
                >
                  <span className="day-number">{date.getDate()}</span>
                  <span className="day-marks" aria-hidden="true">
                    {kinds.map((kind) => <span className={'calendar-dot event-' + kind} key={kind} />)}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="calendar-legend" aria-label="Позначення календаря">
            {Object.entries(eventTypes).map(([type, { label }]) => (
              <span key={type}><i className={'calendar-dot event-' + type} aria-hidden="true" />{label}</span>
            ))}
          </div>
        </section>
        <section className="surface day-details" aria-labelledby="selected-date">
          <div className="day-details-heading">
            <span className="metric-icon tone-violet"><CalendarDays size={17} aria-hidden="true" /></span>
            <div>
              <span className="detail-kicker">{selectedKey === todayKey ? 'Сьогодні' : 'Вибраний день'}</span>
              <h2 id="selected-date">{formatDay(selected)}</h2>
            </div>
          </div>
          {activeEvents.length ? (
            <div className="calendar-event-list">
              {activeEvents.map((event) => <CalendarItem key={event.type + '-' + event.id} event={event} onLogs={onLogs} />)}
            </div>
          ) : (
            <EmptyState icon={CalendarDays} title="Немає подій" description="Оберіть інший день, щоб переглянути бекапи." />
          )}
          {olderOverdue.length > 0 && (
            <div className="overdue-summary">
              <h3>Прострочені проєкти</h3>
              {olderOverdue.map((event) => (
                <button type="button" key={event.id} onClick={() => goTo(event.date, true)} className="overdue-link">
                  <span className="calendar-dot event-overdue" aria-hidden="true" /><strong>{event.name}</strong>
                  <span>{formatDay(event.date)}</span><ChevronRight size={13} aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function CalendarItem({ event, onLogs }: { event: CalendarEvent; onLogs: (run: RunRecord) => void }) {
  const { label, icon: Icon } = eventTypes[event.type];
  const run = event.run;
  const description = label + (run ? ' · ' + formatLogTime(run.finishedAt).slice(0, 5) : '');
  const content = (
    <>
      <span className={'calendar-event-icon event-' + event.type}><Icon size={15} aria-hidden="true" /></span>
      <span className="calendar-event-copy"><strong>{event.name}</strong><span>{description}</span></span>
      {run && <ChevronRight size={14} aria-hidden="true" />}
    </>
  );
  return run ? <button type="button" className="calendar-event" onClick={() => onLogs(run)}>{content}</button>
    : <div className="calendar-event">{content}</div>;
}
