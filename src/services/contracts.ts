import type { BackupSettings, Connection, PlannerSnapshot, Preferences, ProjectDraft, RunRecord, ToolScan } from '../domain/models';

export interface PlannerError {
  code: string;
  message: string;
  exitCode: number | null;
}

export type PickKind = 'backup' | 'root' | 'tools' | 'ca';
export interface DirectoryInfo { freeBytes: number }
export interface ConnectionReport { serverVersion: string; dumpVersion: string }
export interface ConfigurationPreview {
  id: string;
  warnings: string[];
  projects: { name: string; duplicate: boolean; directoryAvailable: boolean; caAvailable: boolean }[];
}
type Provider = ProjectDraft['provider'];

export type PlannerAction =
  | { kind: 'saveProject'; project: ProjectDraft; id?: string; password?: string }
  | { kind: 'deleteProject'; id: string }
  | { kind: 'preferences'; values: Preferences; migrate: boolean }
  | { kind: 'saveSettings'; settings: BackupSettings }
  | { kind: 'scanTools' }
  | { kind: 'refreshArchives' }
  | { kind: 'parseConnection'; link: string; provider: Provider }
  | { kind: 'testConnection'; connection: Connection; provider: Provider; id?: string; password?: string }
  | { kind: 'suggestDirectory'; root: string; name: string }
  | { kind: 'checkDirectory'; path: string; create: boolean }
  | { kind: 'openFolder'; project?: string; archive?: string }
  | { kind: 'start'; id?: string }
  | { kind: 'password'; id: string; password: string }
  | { kind: 'skip'; id: string }
  | { kind: 'cancel' }
  | { kind: 'stopQueue' }
  | { kind: 'exportConfiguration' }
  | { kind: 'previewConfiguration' }
  | { kind: 'importConfiguration'; id: string; applySettings: boolean }
  | { kind: 'discardConfiguration'; id: string };

export interface PlannerService {
  initialize(): Promise<void>;
  getSnapshot(): PlannerSnapshot;
  subscribe(listener: () => void): () => void;
  onRunFinished(listener: (record: RunRecord) => void): () => void;
  saveProject(draft: ProjectDraft, id?: string, password?: string): Promise<{ id: string; name: string }>;
  deleteProject(id: string): Promise<void>;
  setPreferences(changes: Partial<Preferences>): Promise<void>;
  saveSettings(settings: BackupSettings): Promise<void>;
  scanTools(): Promise<ToolScan>;
  parseConnection(link: string, provider: Provider): Promise<Connection>;
  testConnection(connection: Connection, provider: Provider, id?: string, password?: string): Promise<ConnectionReport>;
  choosePath(kind: PickKind, initial?: string): Promise<string | null>;
  suggestDirectory(root: string, name: string): Promise<string>;
  checkDirectory(path: string, create?: boolean): Promise<DirectoryInfo>;
  openFolder(target: { project?: string; archive?: string }): Promise<void>;
  start(id?: string): Promise<void>;
  submitPassword(id: string, password: string): Promise<void>;
  skip(id: string): Promise<void>;
  cancel(): Promise<void>;
  stopQueue(): Promise<void>;
  exportConfiguration(): Promise<boolean>;
  previewConfiguration(): Promise<ConfigurationPreview | null>;
  importConfiguration(id: string, applySettings: boolean): Promise<number>;
  discardConfiguration(id: string): Promise<void>;
}
