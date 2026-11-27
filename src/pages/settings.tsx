import { Bell, DatabaseBackup, FlaskConical, Monitor, Moon, Palette, Sun } from 'lucide-react';
import { version } from '../../package.json';
import type { Preferences } from '../domain/models';
import { BrandMark } from '../ui/primitives';

const themes = {
  dark: { label: 'Темна', icon: Moon },
  light: { label: 'Світла', icon: Sun },
  system: { label: 'Системна', icon: Monitor },
} as const;

export function SettingsPage({ preferences, busy, onChange, onClear, onRestore }: {
  preferences: Preferences;
  busy: boolean;
  onChange: (changes: Partial<Preferences>) => void;
  onClear: () => void;
  onRestore: () => void;
}) {
  return (
    <>
      <div className="page-header">
        <div><h1 tabIndex={-1}>Налаштування</h1><p className="page-subtitle">Оформлення, сповіщення та локальні дані</p></div>
      </div>
      <div className="settings-layout">
        <div className="settings-stack">
          <section className="surface settings-panel" aria-labelledby="appearance-title">
            <div className="settings-heading">
              <span className="metric-icon tone-violet"><Palette size={17} aria-hidden="true" /></span><h2 id="appearance-title">Оформлення</h2>
            </div>
            <fieldset className="theme-options">
              <legend>Тема застосунку</legend>
              <div className="theme-cards">
                {(Object.entries(themes) as [Preferences['theme'], typeof themes[Preferences['theme']]][]).map(([value, { label, icon: Icon }]) => (
                  <label className="theme-choice" key={value}>
                    <input type="radio" name="theme" value={value} checked={preferences.theme === value} onChange={() => onChange({ theme: value })} />
                    <span className={'theme-preview theme-preview-' + value} aria-hidden="true"><i /><b /><em /></span>
                    <span className="theme-caption"><Icon size={15} aria-hidden="true" />{label}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="setting-options">
              <Toggle
                label="Анімації" description="Плавні переходи та візуальний відгук"
                checked={preferences.animations} onChange={(animations) => onChange({ animations })}
              />
              <Toggle
                label="Компактний режим" description="Менші відступи та щільніші списки"
                checked={preferences.compact} onChange={(compact) => onChange({ compact })}
              />
            </div>
          </section>
          <section className="surface settings-panel" aria-labelledby="demo-title">
            <div className="settings-heading">
              <span className="metric-icon tone-violet"><FlaskConical size={17} aria-hidden="true" /></span><h2 id="demo-title">Демонстраційні дані</h2>
            </div>
            <p className="settings-description">Відновіть шість зразків проєктів з історією або почніть із порожнього простору.</p>
            <div className="settings-actions">
              <button type="button" className="button button-secondary" onClick={onRestore} disabled={busy}>
                <DatabaseBackup size={15} aria-hidden="true" /> Відновити набір
              </button>
              <button type="button" className="button button-danger-quiet" onClick={onClear} disabled={busy}>Очистити дані</button>
            </div>
            {busy && <p className="settings-description">Дочекайтеся завершення черги.</p>}
          </section>
        </div>
        <div className="settings-stack">
          <section className="surface settings-panel" aria-labelledby="notifications-title">
            <div className="settings-heading">
              <span className="metric-icon tone-amber"><Bell size={17} aria-hidden="true" /></span><h2 id="notifications-title">Сповіщення</h2>
            </div>
            <label className="filter-field">
              <span>Результати запусків</span>
              <select value={preferences.notifications} onChange={(event) => onChange({ notifications: event.target.value as Preferences['notifications'] })}>
                <option value="all">Усі сповіщення</option>
                <option value="errors">Лише помилки</option>
                <option value="off">Вимкнено</option>
              </select>
            </label>
          </section>
          <section className="surface settings-panel about-panel" aria-labelledby="about-title">
            <div className="about-identity">
              <BrandMark />
              <div><h2 id="about-title">Backup Planner</h2><p className="settings-description">Версія {version}</p></div>
            </div>
            <p className="settings-description">Локальний планер резервних копій для Windows 10/11 x64.</p>
          </section>
        </div>
      </div>
    </>
  );
}

function Toggle({ label, description, checked, onChange }: {
  label: string; description: string; checked: boolean; onChange: (checked: boolean) => void;
}) {
  return (
    <label className="setting-toggle">
      <span><strong>{label}</strong><small>{description}</small></span>
      <span className="switch">
        <input type="checkbox" role="switch" checked={checked} aria-label={label} onChange={(event) => onChange(event.target.checked)} />
        <span className="switch-track"><span /></span>
      </span>
    </label>
  );
}
