import type { Preferences } from '../domain/models';

export function legacyPreferences(serialized: string | null): Preferences | null {
  if (!serialized) return null;
  try {
    const value = JSON.parse(serialized)?.preferences;
    if (!value || !['dark', 'light', 'system'].includes(value.theme)
      || typeof value.animations !== 'boolean' || typeof value.compact !== 'boolean'
      || !['all', 'errors', 'off'].includes(value.notifications)
      || !['list', 'cards'].includes(value.projectView)) return null;
    return {
      autoUpdates: true,
      theme: value.theme, animations: value.animations, compact: value.compact,
      notifications: value.notifications, projectView: value.projectView,
    };
  } catch {
    return null;
  }
}
