import type { LogEntry, Preferences, Project, RunRecord } from '../domain/models';
import { databaseTypes, projectColors, projectIcons, providers } from '../domain/models';
import type { PlannerRepository } from './contracts';

const storageKey = 'backup-planner.workspace.v1';

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isProject(value: unknown): value is Project {
  if (!isObject(value)) return false;
  const strings = ['id', 'name', 'description', 'scriptPath', 'workingDirectory', 'backupDirectory'];
  return strings.every((key) => typeof value[key] === 'string')
    && typeof value.provider === 'string' && Object.hasOwn(providers, value.provider)
    && typeof value.databaseType === 'string' && Object.hasOwn(databaseTypes, value.databaseType)
    && typeof value.color === 'string' && Object.hasOwn(projectColors, value.color)
    && typeof value.icon === 'string' && Object.hasOwn(projectIcons, value.icon)
    && typeof value.intervalDays === 'number' && Number.isInteger(value.intervalDays) && value.intervalDays > 0
    && (value.lastSuccessAt === null || isDate(value.lastSuccessAt));
}

function isLog(value: unknown): value is LogEntry {
  return isObject(value) && isDate(value.at) && typeof value.text === 'string'
    && ['INFO', 'SUCCESS', 'WARNING', 'ERROR'].some((level) => level === value.level);
}

function isRun(value: unknown): value is RunRecord {
  return isObject(value)
    && ['id', 'projectId', 'projectName'].every((key) => typeof value[key] === 'string')
    && isDate(value.startedAt) && isDate(value.finishedAt)
    && ['success', 'error', 'missing'].some((outcome) => outcome === value.outcome)
    && (value.exitCode === null || typeof value.exitCode === 'number')
    && Array.isArray(value.logs) && value.logs.every(isLog);
}

function isPreferences(value: unknown): value is Preferences {
  return isObject(value)
    && ['dark', 'light', 'system'].some((theme) => theme === value.theme)
    && ['all', 'errors', 'off'].some((notice) => notice === value.notifications)
    && ['list', 'cards'].some((view) => view === value.projectView)
    && typeof value.animations === 'boolean' && typeof value.compact === 'boolean';
}

export function createLocalRepository(storage: () => Storage = () => window.localStorage): PlannerRepository {
  return {
    load() {
      const serialized = storage().getItem(storageKey);
      if (serialized === null) return null;
      const data: unknown = JSON.parse(serialized);
      if (!isObject(data) || !Array.isArray(data.projects) || !data.projects.every(isProject)
        || !Array.isArray(data.history) || !data.history.every(isRun) || !isPreferences(data.preferences)) {
        throw new Error('Формат даних робочого простору пошкоджено.');
      }
      return { projects: data.projects, history: data.history, preferences: data.preferences };
    },
    save(data) {
      storage().setItem(storageKey, JSON.stringify(data));
    },
  };
}
