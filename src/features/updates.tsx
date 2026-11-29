import { Channel, invoke } from '@tauri-apps/api/core';
import { ArrowUpCircle, ExternalLink, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatBytes } from '../domain/dates';
import { uiError } from '../services/application';
import { Modal } from '../ui/modal';
import type { Notice } from '../ui/toasts';

interface Status { version: string; configured: boolean }
interface Available { version: string; notes: string }
interface Check { checkedAt: string; available: Available | null }
interface Progress { phase: 'downloading' | 'verifying' | 'installing'; bytes: number; total?: number | null }

export function useUpdates(ready: boolean, automatic: boolean, notify: (notice: Notice) => void) {
  const [status, setStatus] = useState<Status>();
  const [available, setAvailable] = useState<Available | null>(null);
  const [checkedAt, setCheckedAt] = useState<string>();
  const [checked, setChecked] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [prompt, setPrompt] = useState(false);
  const [progress, setProgress] = useState<Progress>();
  const inFlight = useRef(false);
  const autoStarted = useRef(false);

  useEffect(() => {
    if (ready) void invoke<Status>('update_status').then(setStatus).catch(() => {});
  }, [ready]);

  const check = useCallback(async (manual: boolean) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    setChecked(false);
    setCheckedAt(new Date().toISOString());
    setError('');
    try {
      const result = await invoke<Check>('update_check');
      setCheckedAt(result.checkedAt);
      setChecked(true);
      setAvailable(result.available);
      if (result.available) {
        notify({ tone: 'info', title: 'Доступне оновлення', detail: 'Backup Planner ' + result.available.version });
        setPrompt(true);
      }
    } catch (failure) {
      setAvailable(null);
      if (manual) setError(uiError(failure).message);
    } finally {
      setChecking(false);
      inFlight.current = false;
    }
  }, [notify]);

  useEffect(() => {
    if (!status?.configured || !automatic || autoStarted.current) return;
    const timer = window.setTimeout(() => {
      autoStarted.current = true;
      void check(false);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [status, automatic, check]);

  async function install() {
    if (!available || inFlight.current) return;
    inFlight.current = true;
    setError('');
    const events = new Channel<Progress>(setProgress);
    setProgress({ phase: 'downloading', bytes: 0 });
    try {
      await invoke('update_install', { version: available.version, progress: events });
    } catch (failure) {
      setProgress(undefined);
      setError(uiError(failure).message);
    } finally { inFlight.current = false; }
  }

  async function openReleases() {
    try { await invoke('open_releases'); }
    catch (failure) { setError(uiError(failure).message); }
  }

  return { status, available, checkedAt, checked, checking, error, progress, prompt, setPrompt, check, install, openReleases };
}

type Updates = ReturnType<typeof useUpdates>;

export function UpdatePanel({ updates, automatic, onAutomatic }: {
  updates: Updates; automatic: boolean; onAutomatic: (value: boolean) => void;
}) {
  const { status, available, checking, checkedAt, progress, error } = updates;
  return (
    <section className="surface settings-panel" aria-labelledby="updates-title">
      <div className="settings-heading">
        <span className="metric-icon tone-violet"><ArrowUpCircle size={17} aria-hidden="true" /></span>
        <h2 id="updates-title">Оновлення застосунку</h2>
      </div>
      {status && <p className="settings-description">Поточна версія {status.version}</p>}
      <label className="check-option">
        <input type="checkbox" checked={automatic} onChange={(event) => onAutomatic(event.target.checked)} />
        Автоматично перевіряти оновлення
      </label>
      <div className="backup-settings-footer">
        <button type="button" className="button button-secondary" disabled={!status?.configured || checking || !!progress}
          onClick={() => void updates.check(true)}><RefreshCw size={15} /> Перевірити оновлення</button>
        {status?.configured && <button type="button" className="button button-secondary" onClick={() => void updates.openReleases()}><ExternalLink size={15} /> GitHub Releases</button>}
        {available && <button type="button" className="button button-primary" onClick={() => updates.setPrompt(true)}>Деталі релізу {available.version}</button>}
      </div>
      <p className="settings-description" role="status">
        {checking ? 'Перевіряємо оновлення…' : status && !status.configured ? 'Канал оновлень цієї збірки не налаштовано.'
          : available ? 'Доступна версія ' + available.version : updates.checked ? 'Установлено актуальну версію.' : ''}
        {checkedAt && <><br />Остання перевірка {new Date(checkedAt).toLocaleString('uk-UA')}</>}
      </p>
      {error && !updates.prompt && <p className="field-error" role="alert">{error}</p>}
    </section>
  );
}

export function UpdateDialog({ updates, busy }: { updates: Updates; busy: boolean }) {
  const { available, error, progress, install, setPrompt } = updates;
  if (!available) return null;
  const close = () => { if (!progress) setPrompt(false); };
  return (
    <Modal title={'Backup Planner ' + available.version} description="Доступне підписане оновлення" onDismiss={close}
      footer={<div className="modal-actions">
        <button type="button" className="button button-secondary" disabled={!!progress} onClick={close}>Пізніше</button>
        <button type="button" className="button button-primary" disabled={busy || !!progress} onClick={() => void install()}>Оновити зараз</button>
      </div>}>
      <div className="modal-body configuration-preview">
        {available.notes && <p className="release-notes">{available.notes}</p>}
        {busy && !progress && <p className="settings-description">Дочекайтеся завершення черги резервного копіювання.</p>}
        {progress?.phase === 'downloading' && <>
          <p role="status">Завантажено {formatBytes(progress.bytes)}{progress.total ? ' із ' + formatBytes(progress.total) : ''}</p>
          <progress aria-label="Завантаження оновлення" max={progress.total || undefined}
            value={progress.total ? Math.min(progress.bytes, progress.total) : undefined} />
        </>}
        {progress?.phase === 'verifying' && <p role="status">Перевіряємо цифровий підпис…</p>}
        {progress?.phase === 'installing' && <p role="status">Встановлюємо оновлення…</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
