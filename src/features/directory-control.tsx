import { FolderOpen } from 'lucide-react';
import { useState } from 'react';
import { formatBytes } from '../domain/dates';
import { uiError } from '../services/application';
import type { PickKind, PlannerService } from '../services/contracts';
import { IconButton } from '../ui/primitives';

export function DirectoryControl({ id, label, path, initial, kind, disabled, invalid, service, onPath }: {
  id: string;
  label: string;
  path: string;
  initial?: string;
  kind: 'root' | 'backup';
  disabled?: boolean;
  invalid?: boolean;
  service: PlannerService;
  onPath: (path: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ path: string; text: string; missing: boolean; good: boolean }>();
  const feedback = result?.path === path ? result : undefined;

  async function browse(pick: PickKind) {
    setPending(true);
    try {
      const selected = await service.choosePath(pick, path || initial);
      if (selected) { setResult(undefined); onPath(selected); }
    } catch (error) {
      setResult({ path, text: uiError(error).message, missing: false, good: false });
    } finally { setPending(false); }
  }

  async function check(create: boolean) {
    setPending(true);
    try {
      const result = await service.checkDirectory(path, create);
      const hasSpace = result.freeBytes > 0;
      setResult({ path, good: hasSpace, missing: false, text: hasSpace
        ? 'Запис доступний · Вільно ' + formatBytes(result.freeBytes)
        : 'На диску немає вільного місця.' });
    } catch (error) {
      const issue = uiError(error);
      setResult({ path, text: issue.message, missing: issue.code === 'directoryMissing', good: false });
    } finally { setPending(false); }
  }

  return (
    <>
      <div className="input-with-action">
        <input id={id} name={id} value={path} spellCheck={false} autoComplete="off" disabled={disabled} aria-invalid={invalid}
          placeholder="D:\Backups" onChange={(event) => onPath(event.target.value)} />
        <IconButton icon={FolderOpen} label={'Вибрати · ' + label.toLocaleLowerCase('uk-UA')} disabled={pending || disabled} onClick={() => void browse(kind)} />
      </div>
      <div className="directory-actions">
        <button type="button" className="button button-subtle" disabled={!path.trim() || pending || disabled} onClick={() => void check(false)}>Перевірити папку</button>
        {feedback?.missing && <button type="button" className="button button-secondary" disabled={pending || disabled} onClick={() => void check(true)}>Створити папку</button>}
      </div>
      {feedback && <span className={feedback.good ? 'field-success' : 'field-error'} role="status">{feedback.text}</span>}
    </>
  );
}
