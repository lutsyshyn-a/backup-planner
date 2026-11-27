import { History, Pencil, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { easeOut, useAnimations } from '../../ui/motion';

export interface ProjectMenuAnchor {
  projectId: string;
  element: HTMLElement;
  x: number;
  y: number;
}

export function ProjectMenu({ anchor, busy, onDismiss, onEdit, onHistory, onDelete }: {
  anchor: ProjectMenuAnchor;
  busy: boolean;
  onDismiss: () => void;
  onEdit: () => void;
  onHistory: () => void;
  onDelete: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const animations = useAnimations();

  useLayoutEffect(() => {
    const menu = panel.current;
    if (!menu) return;
    const padding = 8;
    menu.style.left = Math.max(padding, Math.min(anchor.x - menu.offsetWidth, window.innerWidth - menu.offsetWidth - padding)) + 'px';
    const below = anchor.y + menu.offsetHeight + padding <= window.innerHeight;
    menu.style.top = (below ? anchor.y : Math.max(padding, anchor.y - menu.offsetHeight - 8)) + 'px';
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !menu?.contains(event.target) && !anchor.element.contains(event.target)) {
        onDismiss();
      }
    }
    window.addEventListener('pointerdown', outside);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('scroll', onDismiss, true);
    return () => {
      window.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('scroll', onDismiss, true);
    };
  }, [anchor, onDismiss]);

  function restoreFocus() {
    anchor.element.focus({ preventScroll: true });
  }

  return createPortal(
    <motion.div
      ref={panel} role="menu" aria-label="Дії з проєктом" className="project-menu"
      initial={animations ? { opacity: 0, scale: 0.96, y: -3 } : false}
      animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: animations ? 0.15 : 0, ease: easeOut }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') event.preventDefault();
          restoreFocus();
          onDismiss();
          return;
        }
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
          : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      }}
    >
      <button type="button" role="menuitem" disabled={busy} onClick={() => { restoreFocus(); onEdit(); }}>
        <Pencil size={15} aria-hidden="true" /> Редагувати
      </button>
      <button type="button" role="menuitem" onClick={onHistory}>
        <History size={15} aria-hidden="true" /> Переглянути історію
      </button>
      <div role="separator" />
      <button type="button" role="menuitem" className="danger-text" disabled={busy} onClick={() => { restoreFocus(); onDelete(); }}>
        <Trash2 size={15} aria-hidden="true" /> Видалити
      </button>
    </motion.div>,
    document.body,
  );
}
