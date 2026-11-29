import { Check, FileKey2, Plug, Save } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { blankProject, projectColors, projectIcons, providers } from '../../domain/models';
import type { Connection, Project, ProjectDraft } from '../../domain/models';
import { uiError } from '../../services/application';
import type { PlannerError, PlannerService } from '../../services/contracts';
import { Modal } from '../../ui/modal';
import { IconButton } from '../../ui/primitives';
import { ProjectGlyph, ProviderLabel } from '../../ui/project-identity';
import { DirectoryControl } from '../directory-control';

function Field({ name, label, optional, error, children }: {
  name: string; label: string; optional?: boolean; error?: string; children: ReactNode;
}) {
  return (
    <div className="form-field">
      <label htmlFor={name}>{label} {optional && <span>необов’язково</span>}</label>
      {children}
      {error && <span id={name + '-error'} className="field-error">{error}</span>}
    </div>
  );
}

function initialFields(project?: Project): ProjectDraft {
  if (!project) return blankProject;
  const { name, description, provider, color, icon, connection, rememberPassword, backupDirectory, intervalDays } = project;
  return { name, description, provider, color, icon, connection, rememberPassword, backupDirectory, intervalDays };
}

export function ProjectEditor({ project, backupRoot, service, onDismiss, onSaved }: {
  project?: Project;
  backupRoot: string;
  service: PlannerService;
  onDismiss: () => void;
  onSaved: (name: string) => void;
}) {
  const [draft, setDraft] = useState<ProjectDraft>(() => initialFields(project));
  const [failure, setFailure] = useState<PlannerError>();
  const [connectionMessage, setConnectionMessage] = useState('');
  const [action, setAction] = useState<'save' | 'test' | 'parse' | 'ca'>();
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const busy = action !== undefined;

  function update<Key extends keyof ProjectDraft>(key: Key, value: ProjectDraft[Key]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setFailure(undefined);
  }

  function connection<Key extends keyof Connection>(key: Key, value: Connection[Key]) {
    setDraft((previous) => ({ ...previous, connection: { ...previous.connection, [key]: value } }));
    setFailure(undefined);
    setConnectionMessage('');
  }

  const fieldError = (field: string) => failure?.code === field ? failure.message : undefined;

  function showFailure(error: unknown) {
    const detail = uiError(error);
    setFailure(detail);
    const field = form.current?.elements.namedItem(detail.code);
    if (field instanceof HTMLElement) field.focus();
  }

  function consumePassword() {
    const field = passwordInput.current;
    const value = field?.value || undefined;
    if (field) field.value = '';
    return value;
  }

  async function suggest() {
    if (!backupRoot || !draft.name.trim() || draft.backupDirectory) return;
    try {
      const path = await service.suggestDirectory(backupRoot, draft.name);
      setDraft((current) => current.backupDirectory ? current : { ...current, backupDirectory: path });
    } catch {
      // A path can still be entered directly or selected with Windows.
    }
  }

  function hasValidPort() {
    if (Number.isInteger(draft.connection.port) && draft.connection.port >= 1 && draft.connection.port <= 65535) return true;
    showFailure({ code: 'port', message: 'Вкажіть порт від 1 до 65535.' });
    return false;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !hasValidPort()) return;
    if (!Number.isInteger(draft.intervalDays) || draft.intervalDays < 1 || draft.intervalDays > 365) {
      showFailure({ code: 'intervalDays', message: 'Вкажіть ціле число від 1 до 365.' });
      return;
    }
    setAction('save');
    setFailure(undefined);
    try {
      const value = consumePassword();
      const saved = await service.saveProject(draft, project?.id, draft.rememberPassword ? value : undefined);
      onSaved(saved.name);
    } catch (error) { showFailure(error); }
    finally { setAction(undefined); }
  }

  async function test() {
    if (busy || !hasValidPort()) return;
    setAction('test');
    setFailure(undefined);
    setConnectionMessage('');
    try {
      const result = await service.testConnection(draft.connection, draft.provider, project?.id, consumePassword());
      setConnectionMessage('Підключено до PostgreSQL ' + result.serverVersion + ' · pg_dump ' + result.dumpVersion);
    } catch (error) { showFailure(error); }
    finally { setAction(undefined); }
  }

  async function pasteLink(value: string) {
    if (linkInput.current) linkInput.current.value = '';
    if (!value.trim() || busy) return;
    setAction('parse');
    setFailure(undefined);
    setConnectionMessage('');
    try {
      const parsed = await service.parseConnection(value, draft.provider);
      const extracted = decodeURIComponent(new URL(value.trim()).password);
      setDraft((previous) => ({ ...previous, connection: { ...parsed, caFile: previous.connection.caFile } }));
      if (passwordInput.current) passwordInput.current.value = extracted;
      setConnectionMessage('Параметри підключення заповнено.');
    } catch (error) {
      if (passwordInput.current) passwordInput.current.value = '';
      showFailure(error);
    } finally { setAction(undefined); }
  }

  async function browseCa() {
    setAction('ca');
    try {
      const path = await service.choosePath('ca', draft.connection.caFile);
      if (path) connection('caFile', path);
    } catch (error) { showFailure(error); }
    finally { setAction(undefined); }
  }

  const errorText = (field: string) => fieldError(field) ? field + '-error' : undefined;
  const fields = [
    { key: 'database', label: 'База даних' }, { key: 'username', label: 'Користувач' },
  ] as const;

  return (
    <Modal title={project ? 'Редагувати проєкт' : 'Новий проєкт'}
      description={project ? project.name : 'Вкажіть підключення PostgreSQL і папку резервних копій.'}
      kind="drawer" onDismiss={onDismiss}
      footer={
        <>
          {failure && <span role="alert" className="form-message">{failure.message}</span>}
          <div className="modal-actions">
            <button type="button" className="button button-secondary" onClick={onDismiss}>Скасувати</button>
            <button type="submit" form={formId} className="button button-primary" disabled={busy}>
              <Save size={16} aria-hidden="true" /> {project ? 'Зберегти зміни' : 'Додати проєкт'}
            </button>
          </div>
        </>
      }>
      <form id={formId} ref={form} className="modal-body project-form" onSubmit={(event) => void submit(event)} noValidate autoComplete="off">
        <Field name="name" label="Назва проєкту" error={fieldError('name')}>
          <input data-initial-focus id="name" name="name" value={draft.name} placeholder="Назва проєкту" required maxLength={60}
            aria-invalid={!!fieldError('name')} aria-describedby={errorText('name')} onBlur={() => void suggest()}
            onChange={(event) => update('name', event.target.value)} />
        </Field>
        <Field name="description" label="Опис" optional error={fieldError('description')}>
          <textarea id="description" name="description" rows={2} value={draft.description} maxLength={300} placeholder="Коротка примітка про проєкт"
            onChange={(event) => update('description', event.target.value)} />
        </Field>
        <Field name="provider" label="Провайдер БД">
          <select id="provider" value={draft.provider} onChange={(event) => update('provider', event.target.value as ProjectDraft['provider'])}>
            {Object.entries(providers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <div className="identity-editor">
          <div className="identity-preview">
            <ProjectGlyph color={draft.color} icon={draft.icon} />
            <div><strong>{draft.name.trim() || 'Новий проєкт'}</strong><ProviderLabel provider={draft.provider} /></div>
          </div>
          <div className="identity-options">
            <fieldset>
              <legend>Колір</legend>
              <div className="picker-options">
                {(Object.keys(projectColors) as ProjectDraft['color'][]).map((color) => (
                  <button type="button" key={color} className={'color-picker project-' + color} aria-pressed={color === draft.color}
                    title={projectColors[color]} aria-label={projectColors[color]} onClick={() => update('color', color)}>
                    {color === draft.color && <Check size={13} aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Іконка</legend>
              <div className="picker-options">
                {(Object.keys(projectIcons) as ProjectDraft['icon'][]).map((icon) => (
                  <button type="button" key={icon} className="glyph-picker" aria-pressed={icon === draft.icon}
                    title={projectIcons[icon]} aria-label={projectIcons[icon]} onClick={() => update('icon', icon)}>
                    <ProjectGlyph color={draft.color} icon={icon} />
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        </div>
        <fieldset className="connection-fields">
          <legend>Підключення PostgreSQL</legend>
          <Field name="connectionString" label="Рядок підключення" optional error={fieldError('connectionString')}>
            <div className="input-with-action">
              <input id="connectionString" name="connectionString" ref={linkInput} type="password" autoComplete="off" spellCheck={false}
                placeholder="postgresql://користувач@сервер/база"
                onPaste={(event) => { event.preventDefault(); void pasteLink(event.clipboardData.getData('text')); }}
                onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void pasteLink(event.currentTarget.value); } }} />
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => void pasteLink(linkInput.current?.value ?? '')}>Розібрати</button>
            </div>
          </Field>
          <div className="form-columns connection-address">
            <Field name="host" label="Сервер (host)" error={fieldError('host')}>
              <input id="host" name="host" value={draft.connection.host} required spellCheck={false}
                aria-invalid={!!fieldError('host')} aria-describedby={errorText('host')} onChange={(event) => connection('host', event.target.value)} />
            </Field>
            <Field name="port" label="Порт" error={fieldError('port')}>
              <input id="port" name="port" type="number" min={1} max={65535} required value={Number.isNaN(draft.connection.port) ? '' : draft.connection.port}
                aria-invalid={!!fieldError('port')} aria-describedby={errorText('port')} onChange={(event) => connection('port', event.target.valueAsNumber)} />
            </Field>
          </div>
          <div className="form-columns">
            {fields.map(({ key, label }) => (
              <Field key={key} name={key} label={label} error={fieldError(key)}>
                <input id={key} name={key} value={draft.connection[key]} required onChange={(event) => connection(key, event.target.value)} />
              </Field>
            ))}
          </div>
          <Field name="password" label="Пароль" error={fieldError('password')}>
            <PasswordInput id="password" name="password" ref={passwordInput} autoComplete="new-password"
              placeholder={project?.rememberPassword ? 'Введіть, щоб замінити збережений' : 'Для перевірки або збереження пароля'} />
          </Field>
          <label className="check-option">
            <input type="checkbox" checked={draft.rememberPassword} onChange={(event) => update('rememberPassword', event.target.checked)} />
            <span>Запам’ятати пароль у Credential Manager</span>
          </label>
          <details className="connection-advanced">
            <summary>Довірені сертифікати TLS</summary>
            <Field name="caFile" label="Файл CA-сертифіката" optional>
              <div className="input-with-action">
                <input id="caFile" name="caFile" value={draft.connection.caFile} placeholder="Довірені сертифікати Windows" spellCheck={false}
                  onChange={(event) => connection('caFile', event.target.value)} />
                <IconButton icon={FileKey2} label="Вибрати CA-сертифікат" disabled={busy} onClick={() => void browseCa()} />
              </div>
            </Field>
          </details>
          <div className="connection-test">
            <button type="button" className="button button-secondary" disabled={busy} onClick={() => void test()}>
              <Plug size={15} aria-hidden="true" />{action === 'test' ? 'Перевіряємо…' : 'Перевірити підключення'}
            </button>
            {connectionMessage && <span className="field-success" role="status">{connectionMessage}</span>}
          </div>
        </fieldset>
        <Field name="backupDirectory" label="Папка резервних копій" error={fieldError('backupDirectory')}>
          <DirectoryControl id="backupDirectory" label="Папка резервних копій" path={draft.backupDirectory} initial={backupRoot}
            kind="backup" invalid={!!fieldError('backupDirectory')} disabled={busy} service={service} onPath={(path) => update('backupDirectory', path)} />
        </Field>
        <Field name="intervalDays" label="Інтервал між бекапами" error={fieldError('intervalDays')}>
          <div className="number-with-unit">
            <input id="intervalDays" name="intervalDays" type="number" min={1} max={365} step={1} required
              value={Number.isNaN(draft.intervalDays) ? '' : draft.intervalDays} aria-invalid={!!fieldError('intervalDays')}
              aria-describedby={errorText('intervalDays')} onChange={(event) => update('intervalDays', event.target.valueAsNumber)} />
            <span>днів</span>
          </div>
        </Field>
      </form>
    </Modal>
  );
}
import { PasswordInput } from '../../ui/password-input';
