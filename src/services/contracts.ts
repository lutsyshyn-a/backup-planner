import type {
  LogEntry, Outcome, PlannerData, PlannerSnapshot, Preferences, Project, ProjectDraft, RunRecord, WorkspaceData,
} from '../domain/models';
import type { ProjectErrors } from '../domain/project-validation';

export interface PlannerRepository {
  load(): PlannerData | null;
  save(data: PlannerData): void;
}

export interface BackupResult {
  outcome: Outcome;
  exitCode: number | null;
}

export interface BackupRunner {
  run(project: Project, appendLog: (log: LogEntry) => void): Promise<BackupResult>;
}

export interface DemoDataSource {
  create(): WorkspaceData;
}

export type SaveProjectResult =
  | { ok: true; project: Project }
  | { ok: false; errors: ProjectErrors; reason?: string };

export interface PlannerService {
  getSnapshot(): PlannerSnapshot;
  subscribe(listener: () => void): () => void;
  onRunFinished(listener: (record: RunRecord) => void): () => void;
  saveProject(draft: ProjectDraft, id?: string): SaveProjectResult;
  deleteProject(id: string): boolean;
  setPreferences(changes: Partial<Preferences>): void;
  clearWorkspace(): boolean;
  restoreDemo(): boolean;
  runProject(id: string): boolean;
  runAll(): boolean;
}
