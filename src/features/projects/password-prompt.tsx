import { KeyRound } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import type { ActiveRun } from '../../domain/models';
import { uiError } from '../../services/application';
import type { PlannerService } from '../../services/contracts';
import { Modal } from '../../ui/modal';
import { PasswordInput } from '../../ui/password-input';

export function PasswordPrompt({ run, service, canStop }: { run: ActiveRun; service: PlannerService; canStop: boolean }) {
  const id = useId();
  const password = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function perform(action: 'submit' | 'skip' | 'cancel' | 'stop') {
    if (pending) return;
    const value = password.current?.value ?? '';
    if (action === 'submit' && !value) { setError('Введіть пароль PostgreSQL.'); return; }
    if (password.current) password.current.value = '';
    setPending(true);
    setError('');
    try {
      if (action === 'submit') await service.submitPassword(run.id, value);
      else if (action === 'skip') await service.skip(run.id);
      else if (action === 'stop') await service.stopQueue();
      else await service.cancel();
    } catch (failure) {
      setPending(false);
      setError(uiError(failure).message);
    }
  }

  return (
    <Modal title="Пароль PostgreSQL" description={run.projectName + ' · Лише для цього запуску'} onDismiss={() => void perform('cancel')}
      footer={(
        <div className="modal-actions">
          {canStop && <button type="button" className="button button-danger-quiet" disabled={pending} onClick={() => void perform('stop')}>Зупинити чергу</button>}
          <button type="button" className="button button-secondary" disabled={pending} onClick={() => void perform('cancel')}>Скасувати запуск</button>
          <button type="button" className="button button-secondary" disabled={pending} onClick={() => void perform('skip')}>Пропустити</button>
          <button type="submit" form={id} className="button button-primary" disabled={pending}><KeyRound size={15} aria-hidden="true" /> Продовжити</button>
        </div>
      )}>
      <form className="modal-body password-body form-field" id={id} onSubmit={(event) => { event.preventDefault(); void perform('submit'); }}>
        <label htmlFor={id + '-password'}>Пароль</label>
        <PasswordInput ref={password} data-initial-focus id={id + '-password'} autoComplete="new-password" aria-invalid={!!error} disabled={pending} />
        {error && <span className="field-error" role="alert">{error}</span>}
      </form>
    </Modal>
  );
}
