import { describe, expect, it } from 'vitest';
import { addDays, dateKey, daysBetween, formatBytes } from '../../src/domain/dates';
import { blankProject } from '../../src/domain/models';
import type { PlannerSnapshot, Project, RunRecord } from '../../src/domain/models';
import { calendarEvents, getFreshness, getProjectStatus, monthDays, summarizeWorkspace } from '../../src/domain/selectors';
import { legacyPreferences } from '../../src/services/preferences-migration';

describe('archive freshness and old UI preferences', () => {
  const now = new Date(2026, 10, 27, 12);
  const success = addDays(now, -6).toISOString();
  const project: Project = {
    ...blankProject, id: 'fixture', name: 'Назва', archiveIssue: null, lastSuccessAt: success,
  };
  const run: RunRecord = {
    id: 'fixture-run', projectId: project.id, projectName: project.name, startedAt: success, finishedAt: success,
    durationMs: 1000, outcome: 'warning', exitCode: 0, archive: {
      name: 'archive.dump', path: 'D:\\Fixture\\archive.dump', sizeBytes: 2048, verification: 'full',
    },
    availability: 'available', dumpVersion: '18.7', serverVersion: '18.7', errorCode: null, logs: [],
  };
  const status = { activeRun: null, queue: [] } as unknown as PlannerSnapshot;

  it('keeps warning backups eligible and missing files out of freshness', () => {
    expect(getFreshness(project, now)).toBe('due-soon');
    expect(summarizeWorkspace([project], now).current).toBe(1);
    expect(calendarEvents({ projects: [project], history: [run] }, now).byDay.get(dateKey(new Date(success))))
      .toContainEqual(expect.objectContaining({ type: 'completed' }));
    const missing = { ...project, lastSuccessAt: null, archiveIssue: 'missing' as const };
    expect(getProjectStatus(missing, status, { ...run, availability: 'missing' }, now)).toBe('archive-missing');
    expect(summarizeWorkspace([missing], now).needsBackup).toBe(1);
    expect(formatBytes(2048)).toMatch(/2.*КіБ/);
  });

  it('maintains local day math for the existing calendar', () => {
    expect(monthDays(now).map(dateKey)[0]).toBe('2026-10-26');
    expect(monthDays(now)).toHaveLength(42);
    expect(daysBetween(now, addDays(now, 10))).toBe(10);
  });

  it('migrates only the five whitelisted alpha.1 preferences', () => {
    const settings = { theme: 'light', animations: false, compact: true, notifications: 'errors', projectView: 'cards' };
    expect(legacyPreferences(JSON.stringify({
      preferences: { ...settings, autoUpdates: false, embedded: 'ignore' }, projects: [project], history: [run],
    }))).toEqual({ ...settings, autoUpdates: true });
    expect(legacyPreferences('bad json')).toBeNull();
    expect(legacyPreferences(JSON.stringify({ preferences: { ...settings, theme: 'other' } }))).toBeNull();
  });
});
