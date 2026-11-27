export const providers = {
  supabase: 'Supabase',
  neon: 'Neon',
  postgresql: 'PostgreSQL',
  other: 'Інший',
} as const;

export const databaseTypes = {
  postgresql: 'PostgreSQL',
  mysql: 'MySQL / MariaDB',
  sqlserver: 'SQL Server',
  sqlite: 'SQLite',
  mongodb: 'MongoDB',
  other: 'Інший',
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
  databaseType: keyof typeof databaseTypes;
  color: keyof typeof projectColors;
  icon: keyof typeof projectIcons;
  scriptPath: string;
  workingDirectory: string;
  backupDirectory: string;
  intervalDays: number;
}

export interface Project extends ProjectDraft {
  id: string;
  lastSuccessAt: string | null;
}

export type Freshness = 'current' | 'due-soon' | 'overdue' | 'never';
export type Outcome = 'success' | 'error' | 'missing';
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
  outcome: Outcome;
  exitCode: number | null;
  logs: LogEntry[];
}

export interface Preferences {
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
}

export interface QueuedRun {
  id: string;
  projectId: string;
}

export interface ActiveRun extends QueuedRun {
  projectName: string;
  startedAt: string;
  logs: LogEntry[];
}

export interface Batch {
  total: number;
  completed: number;
}

export interface PlannerSnapshot extends PlannerData {
  queue: QueuedRun[];
  activeRun: ActiveRun | null;
  batch: Batch | null;
  storageIssue: boolean;
}

export const defaultPreferences: Preferences = {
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
  databaseType: 'postgresql',
  color: 'violet',
  icon: 'database',
  scriptPath: '',
  workingDirectory: '',
  backupDirectory: '',
  intervalDays: 7,
};
