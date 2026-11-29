import { addDays, dateKey, daysBetween } from './dates';
import type { Freshness, Outcome, PlannerSnapshot, Project, RunRecord, Stage, WorkspaceData } from './models';
import { hasArchive } from './models';

export type ProjectStatus = Freshness | Outcome | Stage | 'queued' | 'archive-missing' | 'disk-unavailable';

export const outcomeOrder: Outcome[] = ['success', 'warning', 'error', 'cancelled', 'interrupted', 'skipped'];
export const stageStatuses = new Set<ProjectStatus>(['preparing', 'waiting-password', 'connecting', 'dumping', 'verifying', 'finalizing']);

export function recommendedDate(project: Project, now: Date) {
  return project.lastSuccessAt
    ? addDays(new Date(project.lastSuccessAt), project.intervalDays)
    : addDays(now, 0);
}

export function getFreshness(project: Project, now: Date): Freshness {
  if (!project.lastSuccessAt) return 'never';
  const remaining = daysBetween(now, recommendedDate(project, now));
  if (remaining < 0) return 'overdue';
  const warningDays = Math.min(2, Math.floor(project.intervalDays / 4));
  return remaining <= warningDays ? 'due-soon' : 'current';
}

export function summarizeWorkspace(projects: Project[], now: Date) {
  const total = projects.length;
  let current = 0;
  let soon = 0;
  for (const project of projects) {
    const freshness = getFreshness(project, now);
    if (freshness === 'current' || freshness === 'due-soon') current++;
    if (freshness === 'due-soon') soon++;
  }
  return { total, current, soon, needsBackup: total - current, percent: total ? Math.round(current / total * 100) : 0 };
}

export function latestRuns(history: RunRecord[]) {
  const latest = new Map<string, RunRecord>();
  for (const run of history) {
    if (!latest.has(run.projectId)) latest.set(run.projectId, run);
  }
  return latest;
}

export function isBusy(snapshot: PlannerSnapshot) {
  return Boolean(snapshot.activeRun || snapshot.queue.length);
}

export function getProjectStatus(
  project: Project,
  snapshot: PlannerSnapshot,
  latest: RunRecord | undefined,
  now: Date,
): ProjectStatus {
  if (snapshot.activeRun?.projectId === project.id) return snapshot.activeRun.stage;
  if (snapshot.queue.some((job) => job.projectId === project.id)) return 'queued';
  if (latest && latest.finishedAt >= (project.lastSuccessAt ?? '')) {
    if (!hasArchive(latest.outcome)) return latest.outcome;
    if (latest.availability === 'available' && now.getTime() - Date.parse(latest.finishedAt) < 12_000) return latest.outcome;
  }
  if (project.archiveIssue === 'missing') return 'archive-missing';
  if (project.archiveIssue === 'unavailable') return 'disk-unavailable';
  return getFreshness(project, now);
}

export interface CalendarEvent {
  id: string;
  type: 'completed' | 'planned' | 'overdue';
  name: string;
  date: Date;
  run?: RunRecord;
}

export function calendarEvents(data: WorkspaceData, now: Date) {
  const byDay = new Map<string, CalendarEvent[]>();
  const overdue: CalendarEvent[] = [];

  function insert(event: CalendarEvent) {
    const key = dateKey(event.date);
    const events = byDay.get(key) ?? [];
    events.push(event);
    byDay.set(key, events);
  }

  for (const run of data.history) {
    if (hasArchive(run.outcome)) {
      insert({ id: run.id, type: 'completed', name: run.projectName, date: new Date(run.finishedAt), run });
    }
  }
  for (const project of data.projects) {
    const date = recommendedDate(project, now);
    const type = daysBetween(now, date) < 0 ? 'overdue' : 'planned';
    const event = { id: project.id, type, name: project.name, date } satisfies CalendarEvent;
    insert(event);
    if (type === 'overdue') overdue.push(event);
  }
  overdue.sort((a, b) => a.date.getTime() - b.date.getTime());
  return { byDay, overdue };
}

export function monthDays(month: Date) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1, 12);
  const start = (first.getDay() + 6) % 7;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Math.max(35, Math.ceil((start + length) / 7) * 7);
  return Array.from({ length: cells }, (_, index) => addDays(first, index - start));
}
