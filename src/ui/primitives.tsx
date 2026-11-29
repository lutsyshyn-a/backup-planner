import {
  Activity, AlertCircle, Check, CircleDashed, Clock3, FileX, HardDrive, KeyRound, Layers, ShieldCheck, Timer, X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { motion } from 'motion/react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import type { ProjectStatus } from '../domain/selectors';
import { stageStatuses } from '../domain/selectors';
import { stageLabels } from '../domain/models';
import { useAnimations } from './motion';

export function BrandMark({ className = '' }: { className?: string }) {
  return <span className={'brand-mark ' + className} aria-hidden="true"><Layers strokeWidth={2} /></span>;
}

type IconButtonProps = ComponentPropsWithoutRef<'button'> & {
  label: string;
  icon: LucideIcon;
};

export function IconButton({ label, icon: Icon, className = '', ...props }: IconButtonProps) {
  return (
    <button
      type="button" className={'icon-button ' + className} title={label} aria-label={label}
      {...props}
    >
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}

export const statusInfo = {
  current: { label: 'Актуальний', tone: 'green', icon: ShieldCheck },
  'due-soon': { label: 'Наближається термін', tone: 'amber', icon: Clock3 },
  overdue: { label: 'Прострочений', tone: 'red', icon: AlertCircle },
  never: { label: 'Без запусків', tone: 'muted', icon: CircleDashed },
  queued: { label: 'У черзі', tone: 'muted', icon: Timer },
  preparing: { label: stageLabels.preparing, tone: 'violet', icon: Activity },
  'waiting-password': { label: stageLabels['waiting-password'], tone: 'amber', icon: KeyRound },
  connecting: { label: stageLabels.connecting, tone: 'violet', icon: Activity },
  dumping: { label: stageLabels.dumping, tone: 'violet', icon: Activity },
  verifying: { label: stageLabels.verifying, tone: 'violet', icon: ShieldCheck },
  finalizing: { label: stageLabels.finalizing, tone: 'violet', icon: Activity },
  success: { label: 'Успішно', tone: 'green', icon: Check },
  warning: { label: 'З попередженнями', tone: 'amber', icon: AlertCircle },
  error: { label: 'Помилка', tone: 'red', icon: X },
  cancelled: { label: 'Скасовано', tone: 'muted', icon: X },
  interrupted: { label: 'Перервано', tone: 'red', icon: AlertCircle },
  skipped: { label: 'Пропущено', tone: 'muted', icon: CircleDashed },
  'archive-missing': { label: 'Архів відсутній', tone: 'amber', icon: FileX },
  'disk-unavailable': { label: 'Диск недоступний', tone: 'amber', icon: HardDrive },
} as const;

export function StatusPill({ status, feedback = false, title }: { status: ProjectStatus; feedback?: boolean; title?: string }) {
  const animations = useAnimations();
  const { label, tone, icon: Icon } = statusInfo[status];
  const animate = animations && feedback && status === 'success' ? { scale: [0.55, 1.18, 1] }
    : animations && feedback && status === 'error' ? { x: [0, -2, 2, 0] } : undefined;
  return (
    <span className={'status-pill tone-' + tone} title={title}>
      <motion.span
        key={status} className={stageStatuses.has(status) ? 'live-graphic' : undefined}
        animate={animate} transition={{ duration: 0.25 }} aria-hidden="true"
      >
        <Icon size={13} />
      </motion.span>
      {label}
    </span>
  );
}

export function EmptyState({ icon: Icon, title, description, children }: {
  icon: LucideIcon;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  const animations = useAnimations();
  return (
    <motion.div
      className="empty-state" initial={animations ? { opacity: 0, y: 5 } : false}
      animate={{ opacity: 1, y: 0 }} transition={{ duration: animations ? 0.2 : 0 }}
    >
      <span className="empty-icon"><Icon size={24} aria-hidden="true" /></span>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {children}
    </motion.div>
  );
}
