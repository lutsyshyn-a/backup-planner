import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { writeText } from '@tauri-apps/plugin-clipboard-manager';

export const desktopWindow = isTauri() ? getCurrentWindow() : null;

export async function copyText(text: string) {
  if (desktopWindow) await writeText(text);
  else await navigator.clipboard.writeText(text);
}
