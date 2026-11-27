import { Check, FileCode2, FolderOpen, Save } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { blankProject, databaseTypes, projectColors, projectIcons, providers } from '../../domain/models';
import type { Project, ProjectDraft } from '../../domain/models';
import type { ProjectErrors } from '../../domain/project-validation';
import { choosePath, errorMessage } from '../../platform/desktop';
import type { SaveProjectResult } from '../../services/contracts';
import { Modal } from '../../ui/modal';
import { IconButton } from '../../ui/primitives';
import { ProjectGlyph, ProviderLabel } from '../../ui/project-identity';

const pathFields = {
  scriptPath: { label: 'Шлях до скрипта', kind: 'script', placeholder: 'C:\\Backup\\backup.ps1', icon: FileCode2 },
  workingDirectory: { label: 'Робоча директорія', kind: 'work', placeholder: 'C:\\Backup', icon: FolderOpen },
  backupDirectory: { label: 'Папка резервних копій', kind: 'backup', placeholder: 'D:\\Backups', icon: FolderOpen },
} as const;

type PathField = keyof typeof pathFields;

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

export function ProjectEditor({ project, onDismiss, onSave }: {
  project?: Project;
  onDismiss: () => void;
  onSave: (draft: ProjectDraft, id?: string) => SaveProjectResult;
}) {
  const [draft, setDraft] = useState<ProjectDraft>(project ?? blankProject);
  const [errors, setErrors] = useState<ProjectErrors>({});
  const [formMessage, setFormMessage] = useState('');
  const [picker, setPicker] = useState<PathField | null>(null);
  const formId = useId();
  const form = useRef<HTMLFormElement>(null);

  function update<Key extends keyof ProjectDraft>(key: Key, value: ProjectDraft[Key]) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    setErrors((previous) => ({ ...previous, [key]: undefined }));
    setFormMessage('');
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = onSave(draft, project?.id);
    if (result.ok) return;
    setErrors(result.errors);
    setFormMessage(result.reason ?? 'Перевірте позначені поля.');
    const fieldName = Object.keys(result.errors)[0];
    const field = fieldName ? form.current?.elements.namedItem(fieldName) : null;
    if (field instanceof HTMLElement) field.focus();
  }

  async function browse(field: PathField) {
    setPicker(field);
    try {
      const path = await choosePath(pathFields[field].kind);
      if (typeof path === 'string') update(field, path);
    } catch (error) {
      setFormMessage(errorMessage(error, 'Не вдалося відкрити системний діалог.'));
    } finally {
      setPicker(null);
    }
  }

  return (
    <Modal
      title={project ? 'Редагувати проєкт' : 'Новий проєкт'}
      description={project ? project.name : 'Заповніть основні дані й виберіть скрипт.'}
      kind="drawer" onDismiss={onDismiss}
      footer={(
        <>
          {formMessage && <span role="alert" className="form-message">{formMessage}</span>}
          <div className="modal-actions">
            <button type="button" className="button button-secondary" onClick={onDismiss}>Скасувати</button>
            <button type="submit" form={formId} className="button button-primary">
              <Save size={16} aria-hidden="true" /> {project ? 'Зберегти зміни' : 'Додати проєкт'}
            </button>
          </div>
        </>
      )}
    >
      <form id={formId} ref={form} className="modal-body project-form" onSubmit={submit} noValidate>
        <Field name="name" label="Назва проєкту" error={errors.name}>
          <input
            data-initial-focus id="name" name="name" value={draft.name} placeholder="Назва проєкту" required maxLength={60}
            aria-invalid={!!errors.name} aria-describedby={errors.name && 'name-error'}
            onChange={(event) => update('name', event.target.value)}
          />
        </Field>
        <Field name="description" label="Опис" optional error={errors.description}>
          <textarea
            id="description" name="description" rows={2} value={draft.description} maxLength={300}
            placeholder="Коротка примітка про проєкт" aria-invalid={!!errors.description}
            aria-describedby={errors.description && 'description-error'}
            onChange={(event) => update('description', event.target.value)}
          />
        </Field>
        <div className="form-columns">
          <Field name="provider" label="Провайдер БД">
            <select id="provider" value={draft.provider} onChange={(event) => update('provider', event.target.value as ProjectDraft['provider'])}>
              {Object.entries(providers).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
          <Field name="databaseType" label="Тип бази даних">
            <select id="databaseType" value={draft.databaseType} onChange={(event) => update('databaseType', event.target.value as ProjectDraft['databaseType'])}>
              {Object.entries(databaseTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </Field>
        </div>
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
                  <button
                    type="button" key={color} className={'color-picker project-' + color} aria-pressed={color === draft.color}
                    title={projectColors[color]} aria-label={projectColors[color]} onClick={() => update('color', color)}
                  >
                    {color === draft.color && <Check size={13} aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend>Іконка</legend>
              <div className="picker-options">
                {(Object.keys(projectIcons) as ProjectDraft['icon'][]).map((icon) => (
                  <button
                    type="button" key={icon} className="glyph-picker" aria-pressed={icon === draft.icon}
                    title={projectIcons[icon]} aria-label={projectIcons[icon]} onClick={() => update('icon', icon)}
                  >
                    <ProjectGlyph color={draft.color} icon={icon} />
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
        </div>
        <div className="form-paths">
          {(Object.keys(pathFields) as PathField[]).map((field) => {
            const spec = pathFields[field];
            return (
              <Field name={field} label={spec.label} optional={field !== 'scriptPath'} error={errors[field]} key={field}>
                <div className="input-with-action">
                  <input
                    id={field} name={field} value={draft[field]} placeholder={spec.placeholder} required={field === 'scriptPath'}
                    spellCheck={false} autoComplete="off" aria-invalid={!!errors[field]}
                    aria-describedby={errors[field] ? field + '-error' : undefined}
                    onChange={(event) => update(field, event.target.value)}
                  />
                  <IconButton
                    icon={spec.icon} label={'Вибрати · ' + spec.label.toLocaleLowerCase('uk-UA')}
                    disabled={picker !== null} onClick={() => void browse(field)}
                  />
                </div>
              </Field>
            );
          })}
        </div>
        <Field name="intervalDays" label="Інтервал між бекапами" error={errors.intervalDays}>
          <div className="number-with-unit">
            <input
              id="intervalDays" name="intervalDays" type="number" min={1} max={365} step={1} required
              value={Number.isNaN(draft.intervalDays) ? '' : draft.intervalDays} aria-invalid={!!errors.intervalDays}
              aria-describedby={errors.intervalDays && 'intervalDays-error'}
              onChange={(event) => update('intervalDays', event.target.valueAsNumber)}
            />
            <span>днів</span>
          </div>
        </Field>
      </form>
    </Modal>
  );
}
