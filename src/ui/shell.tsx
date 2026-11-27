import {
  CalendarDays, Copy, FlaskConical, History, LayoutDashboard, Minus, Settings, Square, X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { desktopWindow } from '../platform/desktop';
import { quickSpring, useAnimations } from './motion';
import { BrandMark } from './primitives';
import type { Notice } from './toasts';

export const sections = {
  dashboard: { label: 'Головна', icon: LayoutDashboard },
  history: { label: 'Історія', icon: History },
  calendar: { label: 'Календар', icon: CalendarDays },
  settings: { label: 'Налаштування', icon: Settings },
} as const;

export type Section = keyof typeof sections;

export function TitleBar({ onNotice }: { onNotice: (notice: Notice) => void }) {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    const appWindow = desktopWindow;
    if (!appWindow) return;
    let live = true;
    const refresh = () => {
      void appWindow.isMaximized().then((value) => { if (live) setMaximized(value); }).catch(() => {});
    };
    refresh();
    const cleanup = appWindow.onResized(refresh);
    return () => {
      live = false;
      void cleanup.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  function control(action: () => Promise<void>) {
    void action().catch(() => onNotice({ tone: 'error', title: 'Не вдалося виконати дію з вікном' }));
  }

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="app-brand" data-tauri-drag-region><BrandMark /><span>Backup Planner</span></div>
      <div className="titlebar-space" data-tauri-drag-region />
      {desktopWindow && (
        <div className="window-controls" aria-label="Керування вікном">
          <button type="button" aria-label="Згорнути вікно" title="Згорнути вікно" onClick={() => control(() => desktopWindow!.minimize())}>
            <Minus size={15} aria-hidden="true" />
          </button>
          <button
            type="button" aria-label={maximized ? 'Відновити вікно' : 'Розгорнути вікно'}
            title={maximized ? 'Відновити вікно' : 'Розгорнути вікно'}
            onClick={() => control(() => desktopWindow!.toggleMaximize())}
          >
            {maximized ? <Copy size={12} aria-hidden="true" /> : <Square size={12} aria-hidden="true" />}
          </button>
          <button type="button" className="window-close" aria-label="Закрити вікно" title="Закрити вікно" onClick={() => control(() => desktopWindow!.close())}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </header>
  );
}

export function Sidebar({ current, onNavigate }: { current: Section; onNavigate: (section: Section) => void }) {
  const animations = useAnimations();
  return (
    <aside className="sidebar">
      <nav aria-label="Основна навігація">
        <p className="nav-heading">Робочий простір</p>
        {(Object.entries(sections) as [Section, typeof sections[Section]][]).map(([section, { label, icon: Icon }]) => (
          <button
            key={section} type="button" className={'nav-button ' + (current === section ? 'selected' : '')}
            aria-current={current === section ? 'page' : undefined} title={label} aria-label={label}
            onClick={() => onNavigate(section)}
          >
            {current === section && <motion.span layoutId={animations ? 'nav-selection' : undefined} className="nav-selection" transition={quickSpring} />}
            <Icon size={17} aria-hidden="true" />
            <span className="nav-label">{label}</span>
          </button>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="demo-label" title="Демонстраційний режим. Імітація бекапів.">
          <span className="demo-icon"><FlaskConical size={15} aria-hidden="true" /></span>
          <span className="demo-text"><strong>Демо-режим</strong><small>Імітація бекапів</small></span>
          <span className="demo-short" aria-hidden="true">Демо</span>
        </div>
      </div>
    </aside>
  );
}
