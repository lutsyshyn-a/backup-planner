import { DatabaseBackup, FolderOpen, RefreshCw, Save } from 'lucide-react';
import { useState } from 'react';
import type { BackupSettings, ToolScan } from '../domain/models';
import { uiError } from '../services/application';
import type { PlannerService } from '../services/contracts';
import { IconButton } from '../ui/primitives';
import { DirectoryControl } from './directory-control';

export function BackupSettingsPanel({ settings, tools, service, busy }: {
  settings: BackupSettings; tools: ToolScan; service: PlannerService; busy: boolean;
}) {
  const [draft, setDraft] = useState(settings);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState<{ okay: boolean; text: string }>();
  const selected = tools.selected;
  const changed = draft.backupRoot !== settings.backupRoot || draft.toolDirectory !== settings.toolDirectory
    || draft.fullVerification !== settings.fullVerification;
  const disabled = busy || pending;

  async function browse() {
    setPending(true);
    setFeedback(undefined);
    try {
      const path = await service.choosePath('tools', draft.toolDirectory || selected?.directory);
      if (path) setDraft((current) => ({ ...current, toolDirectory: path }));
    } catch (error) { setFeedback({ okay: false, text: uiError(error).message }); }
    finally { setPending(false); }
  }

  async function execute(save: boolean) {
    setPending(true);
    setFeedback(undefined);
    try {
      if (save) await service.saveSettings(draft);
      const scan = await service.scanTools();
      setFeedback(scan.issue ? { okay: false, text: scan.issue } : { okay: true, text: save ? 'Налаштування збережено.' : 'Усі три утиліти відповідають.' });
    } catch (error) { setFeedback({ okay: false, text: uiError(error).message }); }
    finally { setPending(false); }
  }

  const paths = [...new Set([...tools.candidates.map((candidate) => candidate.directory), draft.toolDirectory].filter(Boolean))];

  return (
    <section className="surface settings-panel backup-settings" aria-labelledby="backup-options-title">
      <div className="settings-heading">
        <span className="metric-icon tone-violet"><DatabaseBackup size={17} aria-hidden="true" /></span>
        <h2 id="backup-options-title">Утиліти PostgreSQL</h2>
      </div>
      <div className="form-field">
        <label htmlFor="toolDirectory">Комплект утиліт</label>
        <div className="input-with-action">
          <select id="toolDirectory" value={draft.toolDirectory} disabled={disabled}
            onChange={(event) => setDraft((current) => ({ ...current, toolDirectory: event.target.value }))}>
            <option value="">Автоматичне виявлення</option>
            {paths.map((path) => <option key={path} value={path}>{path}</option>)}
          </select>
          <IconButton icon={FolderOpen} label="Вибрати папку утиліт" disabled={disabled} onClick={() => void browse()} />
        </div>
      </div>
      {selected && (
        <div className="tool-versions">
          <code title={selected.directory}>{selected.directory}</code>
          <span>pg_dump {selected.dumpVersion} · pg_restore {selected.restoreVersion} · psql {selected.psqlVersion}</span>
        </div>
      )}
      {tools.issue && (
        <p className="settings-description">Установіть PostgreSQL для Windows із компонентом Command Line Tools або виберіть папку <code>bin</code> наявного комплекту.</p>
      )}
      <button type="button" className="button button-secondary" disabled={disabled || changed} onClick={() => void execute(false)}>
        <RefreshCw size={15} aria-hidden="true" /> Перевірити утиліти
      </button>
      <div className="form-field backup-root">
        <label htmlFor="backupRoot">Основна папка резервних копій</label>
        <DirectoryControl id="backupRoot" label="Основна папка резервних копій" path={draft.backupRoot} kind="root"
          service={service} disabled={disabled} onPath={(backupRoot) => setDraft((current) => ({ ...current, backupRoot }))} />
      </div>
      <label className="check-option">
        <input type="checkbox" checked={draft.fullVerification} disabled={disabled}
          onChange={(event) => setDraft((current) => ({ ...current, fullVerification: event.target.checked }))} />
        <span>Повністю читати архів після створення</span>
      </label>
      <p className="settings-description">Файли <code>.dump</code> стиснені й зберігаються без шифрування. Використовуйте захищену папку або диск із BitLocker.</p>
      <div className="backup-settings-footer">
        <button type="button" className="button button-primary" disabled={disabled || !changed} onClick={() => void execute(true)}>
          <Save size={15} aria-hidden="true" /> Зберегти параметри
        </button>
        {feedback && <span className={feedback.okay ? 'field-success' : 'field-error'} role="status">{feedback.text}</span>}
      </div>
    </section>
  );
}
