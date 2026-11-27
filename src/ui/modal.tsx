import { X } from 'lucide-react';
import { motion } from 'motion/react';
import { useId, useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { easeOut, useAnimations } from './motion';
import { IconButton } from './primitives';

export function Modal({ title, description, kind = 'modal', onDismiss, children, footer }: {
  title: string;
  description?: string;
  kind?: 'modal' | 'drawer';
  onDismiss: () => void;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const animate = useAnimations();
  const drawer = kind === 'drawer';

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={'modal-shell modal-shell-' + kind}
      aria-labelledby={id + '-title'}
      aria-describedby={description ? id + '-description' : undefined}
      onCancel={(event) => { event.preventDefault(); onDismiss(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onDismiss(); }}
    >
      <motion.div
        className="modal-scrim" aria-hidden="true"
        initial={animate ? { opacity: 0 } : false} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: animate ? 0.18 : 0 }}
      />
      <motion.section
        className={'modal-panel ' + kind}
        initial={animate ? { opacity: 0, x: drawer ? 36 : 0, y: drawer ? 0 : 8, scale: drawer ? 1 : 0.98 } : false}
        animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
        exit={{ opacity: 0, x: drawer ? 28 : 0, y: drawer ? 0 : 5 }}
        transition={{ duration: animate ? 0.23 : 0, ease: easeOut }}
      >
        <header className="modal-header">
          <div>
            <h2 id={id + '-title'}>{title}</h2>
            {description && <p id={id + '-description'}>{description}</p>}
          </div>
          <IconButton icon={X} label="Закрити діалог" onClick={onDismiss} />
        </header>
        {children}
        {footer && <footer className="modal-footer">{footer}</footer>}
      </motion.section>
    </dialog>
  );
}
