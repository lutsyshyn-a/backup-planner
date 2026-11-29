import { Download, FileJson, Upload } from 'lucide-react';
import { useState } from 'react';
import { uiError } from '../services/application';
import type { ConfigurationPreview, PlannerService } from '../services/contracts';
import { Modal } from '../ui/modal';

export function ConfigurationPanel({ service, busy, onImported }: {
  service: PlannerService; busy: boolean; onImported: () => void;
}) {
  const [preview, setPreview] = useState<ConfigurationPreview | null>(null);
  const [settings, setSettings] = useState(false);
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  async function execute(action: 'export' | 'preview' | 'apply') {
    setPending(true);
    setError('');
    setFeedback('');
    try {
      if (action === 'export') {
        if (await service.exportConfiguration()) setFeedback('Конфігурацію експортовано.');
      } else if (action === 'preview') {
        setSettings(false);
        setPreview(await service.previewConfiguration());
      } else if (preview) {
        const count = await service.importConfiguration(preview.id, settings);
        setPreview(null);
        setFeedback('Додано проєктів · ' + count);
        onImported();
      }
    } catch (failure) { setError(uiError(failure).message); }
    finally { setPending(false); }
  }

  function dismiss() {
    if (pending || !preview) return;
    void service.discardConfiguration(preview.id).catch(() => {});
    setPreview(null);
    setError('');
  }

  const disabled = busy || pending;
  return (
    <section className="surface settings-panel" aria-labelledby="configuration-title">
      <div className="settings-heading">
        <span className="metric-icon tone-violet"><FileJson size={17} aria-hidden="true" /></span>
        <h2 id="configuration-title">Експорт та імпорт</h2>
      </div>
      <p className="settings-description">Перенесіть проєкти й налаштування у файлі JSON. Паролі, історія та архіви зберігаються окремо.</p>
      <div className="backup-settings-footer">
        <button type="button" className="button button-secondary" disabled={disabled} onClick={() => void execute('export')}><Download size={15} /> Експорт</button>
        <button type="button" className="button button-secondary" disabled={disabled} onClick={() => void execute('preview')}><Upload size={15} /> Імпорт</button>
      </div>
      {!preview && error && <p className="field-error" role="alert">{error}</p>}
      {feedback && <p className="field-success" role="status">{feedback}</p>}
      {preview && (
        <Modal title="Імпорт конфігурації" description="Проєкти з однаковими назвами буде пропущено." onDismiss={dismiss}
          footer={<div className="modal-actions">
            <button type="button" className="button button-secondary" disabled={pending} onClick={dismiss}>Скасувати</button>
            <button type="button" className="button button-primary" disabled={disabled} onClick={() => void execute('apply')}>Підтвердити імпорт</button>
          </div>}>
          <div className="modal-body configuration-preview">
            {preview.projects.length === 0 && <p className="settings-description">Файл містить лише налаштування.</p>}
            {preview.projects.length > 0 && <ul>
              {preview.projects.map((project, index) => <li key={index}><strong>{project.name}</strong>
                <span className="settings-description">{[
                  project.duplicate ? 'Буде пропущено' : 'Буде додано',
                  !project.directoryAvailable && 'Папка недоступна',
                  !project.caAvailable && 'CA-файл недоступний',
                ].filter(Boolean).join(' · ')}</span>
              </li>)}
            </ul>}
            {preview.warnings.map((warning) => <p key={warning} className="settings-description">{warning}</p>)}
            <label className="check-option"><input type="checkbox" checked={settings} disabled={pending} onChange={(event) => setSettings(event.target.checked)} /> Застосувати також налаштування</label>
            {error && <p className="field-error" role="alert">{error}</p>}
          </div>
        </Modal>
      )}
    </section>
  );
}
