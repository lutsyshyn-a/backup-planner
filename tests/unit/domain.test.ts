import { describe, expect, it } from 'vitest';
import { addDays, dateKey, daysBetween } from '../../src/domain/dates';
import { blankProject } from '../../src/domain/models';
import { validateProject } from '../../src/domain/project-validation';
import { calendarEvents, getFreshness, monthDays, summarizeWorkspace } from '../../src/domain/selectors';
import { createDemoDataSource } from '../../src/services/mock/demo-data';

describe('dates, freshness and form validation', () => {
  const now = new Date(2026, 10, 26, 12);
  const data = createDemoDataSource(() => now).create();

  it('counts freshness against local calendar days and places all three kinds of events', () => {
    expect(data.projects.map((project) => getFreshness(project, now))).toEqual([
      'current', 'current', 'due-soon', 'overdue', 'never', 'never',
    ]);
    expect(summarizeWorkspace(data.projects, now)).toEqual({ total: 6, current: 3, soon: 1, needsBackup: 3, percent: 50 });
    const { byDay, overdue } = calendarEvents(data, now);
    expect(byDay.get('2026-11-25')).toContainEqual(expect.objectContaining({ type: 'completed', name: 'Invito' }));
    expect(byDay.get('2026-11-26')).toContainEqual(expect.objectContaining({ type: 'planned', name: 'Folio' }));
    expect(overdue.map((event) => event.name)).toEqual(['MIRA']);
  });

  it('uses a Monday-aligned grid and renders six weeks when the month requires them', () => {
    expect(monthDays(now).map(dateKey)[0]).toBe('2026-10-26');
    expect(monthDays(now)).toHaveLength(42);
    expect(daysBetween(now, addDays(now, 10))).toBe(10);
  });

  it('accepts supported extensions and rejects relative paths and invalid intervals', () => {
    const valid = { ...blankProject, name: 'Atlas', scriptPath: 'D:\\scripts\\backup.BAT' };
    expect(validateProject(valid)).toEqual({});
    expect(validateProject({ ...valid, scriptPath: 'backup.cmd', intervalDays: 2.5 })).toMatchObject({
      scriptPath: expect.any(String), intervalDays: expect.any(String),
    });
    expect(validateProject({ ...valid, backupDirectory: '\\\\example\\share' })).toHaveProperty('backupDirectory');
    expect(validateProject({ ...valid, name: ' atlas ' }, ['Atlas'])).toHaveProperty('name');
  });
});
