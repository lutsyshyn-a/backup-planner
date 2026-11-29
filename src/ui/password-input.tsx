import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import type { ComponentPropsWithRef } from 'react';
import { IconButton } from './primitives';

export function PasswordInput(props: Omit<ComponentPropsWithRef<'input'>, 'type'>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="input-with-action" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setVisible(false);
    }}>
      <input {...props} type={visible ? 'text' : 'password'} />
      <IconButton icon={visible ? EyeOff : Eye} label={visible ? 'Приховати пароль' : 'Показати пароль'}
        disabled={props.disabled}
        onClick={(event) => {
          setVisible(!visible);
          event.currentTarget.parentElement?.querySelector('input')?.focus();
        }} />
    </div>
  );
}
