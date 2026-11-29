import { FolderOpen, SquareTerminal } from 'lucide-react';
import { formatBytes, formatDateTime, formatDuration } from '../../domain/dates';
import type { RunRecord } from '../../domain/models';
import { Modal } from '../../ui/modal';
import { StatusPill } from '../../ui/primitives';

export function RunDetails({ run, onDismiss, onLogs, onFolder }: {
  run: RunRecord;
  onDismiss: () => void;
  onLogs: () => void;
  onFolder: () => void;
}) {
  const archive = run.archive;
  return (
    <Modal title="Деталі запуску" description={run.projectName} onDismiss={onDismiss}
      footer={(
        <div className="modal-actions">
          <button type="button" className="button button-secondary" onClick={onLogs}><SquareTerminal size={15} aria-hidden="true" /> Логи</button>
          {archive && <button type="button" className="button button-primary" onClick={onFolder}><FolderOpen size={15} aria-hidden="true" /> Відкрити папку</button>}
        </div>
      )}>
      <div className="modal-body run-details">
        <StatusPill status={run.outcome} />
        <dl>
          <dt>Початок</dt><dd>{formatDateTime(run.startedAt)}</dd>
          <dt>Завершення</dt><dd>{formatDateTime(run.finishedAt)}</dd>
          <dt>Тривалість</dt><dd>{formatDuration(run.durationMs)}</dd>
          <dt>PostgreSQL / pg_dump</dt><dd>{run.serverVersion ?? '—'} / {run.dumpVersion ?? '—'}</dd>
          <dt>Код завершення</dt><dd>{run.exitCode ?? '—'}</dd>
          {run.errorCode && <><dt>Код діагностики</dt><dd><code>{run.errorCode}</code></dd></>}
          <dt>UUID операції</dt><dd><code>{run.id}</code></dd>
          {archive && (
            <>
              <dt>Архів</dt><dd><code>{archive.path}</code></dd>
              <dt>Розмір</dt><dd>{formatBytes(archive.sizeBytes)}</dd>
              <dt>Перевірка</dt><dd>{archive.verification === 'full' ? 'Повне читання архіву' : 'Каталог архіву'}</dd>
              <dt>Доступність</dt><dd>{run.availability === 'missing' ? 'Архів відсутній'
                : run.availability === 'unavailable' ? 'Диск недоступний'
                  : run.availability === 'checking' ? 'Перевіряємо' : 'Доступний'}</dd>
            </>
          )}
        </dl>
      </div>
    </Modal>
  );
}
