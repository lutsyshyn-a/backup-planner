import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';
import { open } from '@tauri-apps/plugin-dialog';
import { isDemoDirectory } from '../services/mock/demo-data';

export const desktopWindow = isTauri() ? getCurrentWindow() : null;

export async function choosePath(kind: 'script' | 'work' | 'backup') {
  if (!desktopWindow) throw new Error('Системний діалог доступний у Windows-застосунку. Шлях можна ввести вручну.');
  const titles = {
    script: 'Виберіть скрипт резервного копіювання',
    work: 'Виберіть робочу директорію',
    backup: 'Виберіть папку резервних копій',
  };
  return open({
    title: titles[kind],
    multiple: false,
    directory: kind !== 'script',
    filters: kind === 'script' ? [{ name: 'Скрипти резервного копіювання', extensions: ['ps1', 'bat', 'cmd'] }] : undefined,
  });
}

export async function openBackupFolder(path: string) {
  if (isDemoDirectory(path)) return 'demo';
  if (!desktopWindow) return 'preview';
  await invoke('open_backup_directory', { path });
  return 'opened';
}

export async function copyText(text: string) {
  if (desktopWindow) await writeText(text);
  else await navigator.clipboard.writeText(text);
}

export function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return fallback;
}
