import { AlertCircle, Check, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect } from 'react';
import { easeOut, useAnimations } from './motion';
import { IconButton } from './primitives';

export interface Notice {
  tone: 'success' | 'error' | 'info';
  title: string;
  detail?: string;
}

export interface ToastItem extends Notice {
  id: string;
}

const noticeIcon = { success: Check, error: AlertCircle, info: Info } as const;

function Toast({ notice, onDismiss }: { notice: ToastItem; onDismiss: (id: string) => void }) {
  const animations = useAnimations();
  const Icon = noticeIcon[notice.tone];
  useEffect(() => {
    const timeout = window.setTimeout(() => onDismiss(notice.id), 5500);
    return () => window.clearTimeout(timeout);
  }, [notice.id, onDismiss]);

  return (
    <motion.div
      layout={animations} className={'toast toast-' + notice.tone}
      initial={animations ? { opacity: 0, y: 8, scale: 0.98 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 5, scale: 0.98 }}
      transition={{ duration: animations ? 0.21 : 0, ease: easeOut }}
      role={notice.tone === 'error' ? 'alert' : 'status'}
    >
      <span className="toast-icon"><Icon size={17} aria-hidden="true" /></span>
      <div><strong>{notice.title}</strong>{notice.detail && <p>{notice.detail}</p>}</div>
      <IconButton icon={X} label="Закрити сповіщення" onClick={() => onDismiss(notice.id)} />
    </motion.div>
  );
}

export function ToastTray({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: string) => void }) {
  return <div className="toast-tray"><AnimatePresence>{items.map((notice) => (
    <Toast key={notice.id} notice={notice} onDismiss={onDismiss} />
  ))}</AnimatePresence></div>;
}
