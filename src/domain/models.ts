export const providers = {
  supabase: 'Supabase',
  neon: 'Neon',
  postgresql: 'PostgreSQL',
} as const;

export const projectColors = {
  violet: 'Фіолетовий',
  mint: 'М’ятний',
  blue: 'Синій',
  rose: 'Рожевий',
  amber: 'Бурштиновий',
  cyan: 'Бірюзовий',
} as const;

export const projectIcons = {
  database: 'База даних',
  envelope: 'Конверт',
  bolt: 'Блискавка',
  brain: 'Мозок',
  orbit: 'Орбіта',
  music: 'Музика',
  book: 'Книга',
  code: 'Код',
} as const;

export interface ProjectDraft {
  name: string;
  description: string;
  provider: keyof typeof providers;
  color: keyof typeof projectColors;
  icon: keyof typeof projectIcons;
  connection: Connection;
  rememberPassword: boolean;
  backupDirectory: string;
  intervalDays: number;
}

export interface Project extends ProjectDraft {
  id: string;
  lastSuccessAt: string | null;
  archiveIssue: 'missing' | 'unavailable' | null;
}

export interface Connection {
  host: string;
  port: number;
  database: string;
  username: string;
  caFile: string;
}

export type Stage = 'preparing' | 'waiting-password' | 'connecting' | 'dumping' | 'verifying' | 'finalizing';
export const stageLabels: Record<Stage, string> = {
  preparing: 'Готується',
  'waiting-password': 'Очікує пароля',
  connecting: 'Перевіряє підключення',
  dumping: 'Створює копію',
  verifying: 'Перевіряє архів',
  finalizing: 'Зберігає архів',
};

export type Freshness = 'current' | 'due-soon' | 'overdue' | 'never';
export type Outcome = 'success' | 'warning' | 'error' | 'cancelled' | 'interrupted' | 'skipped';
export type Availability = 'available' | 'missing' | 'unavailable' | 'checking';
export type LogLevel = 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';

export interface LogEntry {
  at: string;
  level: LogLevel;
  text: string;
}

export interface RunRecord {
  id: string;
  projectId: string;
  projectName: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  outcome: Outcome;
  exitCode: number | null;
  archive: Archive | null;
  availability: Availability | null;
  dumpVersion: string | null;
  serverVersion: string | null;
  errorCode: string | null;
  logs: LogEntry[];
}

export interface Archive {
  name: string;
  path: string;
  sizeBytes: number;
  verification: 'catalog' | 'full';
}

export interface Preferences {
  autoUpdates: boolean;
  theme: 'dark' | 'light' | 'system';
  animations: boolean;
  compact: boolean;
  notifications: 'all' | 'errors' | 'off';
  projectView: 'list' | 'cards';
}

export interface WorkspaceData {
  projects: Project[];
  history: RunRecord[];
}

export interface PlannerData extends WorkspaceData {
  preferences: Preferences;
  settings: BackupSettings;
  preferencesInitialized: boolean;
}

export interface BackupSettings {
  backupRoot: string;
  toolDirectory: string;
  fullVerification: boolean;
}

export interface ToolInfo {
  directory: string;
  dumpVersion: string;
  restoreVersion: string;
  psqlVersion: string;
}

export interface ToolScan {
  candidates: ToolInfo[];
  selected: ToolInfo | null;
  issue: string | null;
}

export interface QueuedRun {
  id: string;
  projectId: string;
}

export interface ActiveRun extends QueuedRun {
  projectName: string;
  startedAt: string;
  stage: Stage;
  logs: LogEntry[];
}

export interface Batch {
  total: number;
  completed: number;
  successful: number;
  warnings: number;
  failed: number;
  cancelled: number;
  skipped: number;
}

export interface PlannerSnapshot extends PlannerData {
  queue: QueuedRun[];
  activeRun: ActiveRun | null;
  batch: Batch | null;
  storageIssue: boolean;
  toolScan: ToolScan;
  recovered: boolean;
  ready: boolean;
  startupError: string | null;
}

export const defaultPreferences: Preferences = {
  autoUpdates: true,
  theme: 'dark',
  animations: true,
  compact: false,
  notifications: 'all',
  projectView: 'list',
};

export const blankProject: ProjectDraft = {
  name: '',
  description: '',
  provider: 'postgresql',
  color: 'violet',
  icon: 'database',
  connection: { host: '', port: 5432, database: 'postgres', username: 'postgres', caFile: '' },
  rememberPassword: false,
  backupDirectory: '',
  intervalDays: 7,
};

export const defaultBackupSettings: BackupSettings = { backupRoot: '', toolDirectory: '', fullVerification: true };

export const hasArchive = (outcome: Outcome) => outcome === 'success' || outcome === 'warning';
