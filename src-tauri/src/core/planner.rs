use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use chrono::Utc;
use serde::Serialize;
use tokio::sync::{oneshot, Notify};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::archive::{availability, validate_path};
use super::connection::{require_direct, validate_connection, validate_project};
use super::engine::{self, Backup, Complete, ConnectionReport, DatabaseTarget, Progress};
use super::model::*;
use super::store::{Data, Store};
use super::tools::{self, ToolInfo, ToolScan};
use super::transfer::{Configuration, ImportPreview};
use super::windows::Vault;

pub struct Planner {
    store: Store,
    _instance: File,
    state: Mutex<State>,
    vault: Vault,
    notify: Box<dyn Fn() + Send + Sync>,
    idle: Notify,
    shutdown: CancellationToken,
}

struct State {
    data: Data,
    recovered: bool,
    storage_issue: bool,
    queue: VecDeque<Job>,
    active: Option<Runtime>,
    worker: bool,
    batch: Option<Batch>,
    files: HashMap<Uuid, Availability>,
    tools: ToolScan,
    chosen_tools: Option<String>,
}

struct Runtime {
    cancel: CancellationToken,
    prompt: Option<oneshot::Sender<Option<Secret>>>,
    dump_version: Option<String>,
    server_version: Option<String>,
}

struct Work {
    job: Job,
    project: Project,
    settings: BackupSettings,
    tools: Option<ToolInfo>,
    cancel: CancellationToken,
    clock: Instant,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewProject {
    id: Uuid,
    #[serde(flatten)]
    fields: ProjectFields,
    last_success_at: Option<Time>,
    archive_issue: Option<Availability>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewRecord {
    #[serde(flatten)]
    run: Record,
    availability: Option<Availability>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    projects: Vec<ViewProject>,
    history: Vec<ViewRecord>,
    preferences: Preferences,
    settings: BackupSettings,
    preferences_initialized: bool,
    queue: Vec<Job>,
    active_run: Option<Active>,
    batch: Option<Batch>,
    tool_scan: ToolScan,
    storage_issue: bool,
    recovered: bool,
}

enum End {
    Complete(Complete),
    Failed(Failure),
    Skipped,
}

impl Planner {
    pub fn open(directory: PathBuf, notify: Box<dyn Fn() + Send + Sync>) -> Result<Self> {
        let (store, instance, data, recovered) = Store::open_workspace(directory)?;
        Ok(Self {
            store,
            _instance: instance,
            notify,
            vault: Vault,
            idle: Notify::new(),
            shutdown: CancellationToken::new(),
            state: Mutex::new(State {
                data,
                recovered,
                storage_issue: false,
                queue: VecDeque::new(),
                active: None,
                worker: false,
                batch: None,
                files: HashMap::new(),
                tools: ToolScan::default(),
                chosen_tools: None,
            }),
        })
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().expect("planner state mutex")
    }

    fn signal(&self) {
        (self.notify)();
    }

    pub fn snapshot(&self) -> Snapshot {
        let state = self.state();
        let mut latest_available = HashMap::new();
        let mut newest_archive = HashMap::new();
        let history = state
            .data
            .history
            .iter()
            .map(|run| {
                let health = run.archive.as_ref().map(|_| {
                    state
                        .files
                        .get(&run.id)
                        .copied()
                        .unwrap_or(Availability::Checking)
                });
                if let Some(health) = health {
                    newest_archive.entry(run.project_id).or_insert(health);
                    if health == Availability::Available {
                        latest_available
                            .entry(run.project_id)
                            .or_insert(run.finished_at);
                    }
                }
                ViewRecord {
                    run: run.clone(),
                    availability: health,
                }
            })
            .collect();
        let projects = state
            .data
            .projects
            .iter()
            .map(|project| ViewProject {
                id: project.id,
                fields: project.fields.clone(),
                last_success_at: latest_available.get(&project.id).copied(),
                archive_issue: newest_archive.get(&project.id).copied().filter(|health| {
                    matches!(health, Availability::Missing | Availability::Unavailable)
                }),
            })
            .collect();
        Snapshot {
            projects,
            history,
            preferences: state.data.preferences.clone(),
            settings: state.data.settings.clone(),
            preferences_initialized: state.data.preferences_initialized,
            queue: state.queue.iter().copied().collect(),
            active_run: state.data.pending.as_ref().map(|run| run.active.clone()),
            batch: state.batch.clone(),
            tool_scan: state.tools.clone(),
            storage_issue: state.storage_issue,
            recovered: state.recovered,
        }
    }

    fn commit(&self, state: &mut State, next: Data) -> Result<()> {
        let result = self.store.commit(&state.data, &next);
        state.storage_issue = result.is_err();
        result.map(|()| {
            state.data = next;
        })
    }

    fn project_locked(state: &State, id: Uuid) -> bool {
        state
            .data
            .pending
            .as_ref()
            .is_some_and(|item| item.active.project_id == id)
            || state.queue.iter().any(|item| item.project_id == id)
    }

    fn available_for_edit(&self, state: &State, id: Option<Uuid>) -> Result<()> {
        if self.shutdown.is_cancelled() || id.is_some_and(|id| Self::project_locked(state, id)) {
            return Err(Failure::new(
                "busy",
                "Дочекайтеся завершення запуску або приберіть проєкт із черги.",
            ));
        }
        Ok(())
    }

    pub fn save_project(
        &self,
        id: Option<Uuid>,
        fields: ProjectFields,
        password: Option<Secret>,
    ) -> Result<Project> {
        let mut state = self.state();
        self.available_for_edit(&state, id)?;
        let old = id
            .map(|id| {
                state
                    .data
                    .projects
                    .iter()
                    .find(|project| project.id == id)
                    .cloned()
                    .ok_or_else(project_missing)
            })
            .transpose()?;
        let fields = validate_project(fields, id, &state.data.projects)?;
        let project = Project {
            id: id.unwrap_or_else(Uuid::new_v4),
            fields,
        };
        let old_remembers = old.as_ref().is_some_and(|old| old.fields.remember_password);
        let current_binding = project.fields.connection.credential_binding();
        let old_binding = old
            .as_ref()
            .map(|old| old.fields.connection.credential_binding());
        let matching = old_binding.as_deref() == Some(current_binding.as_str());
        let modifies_credential = if project.fields.remember_password {
            if let Some(password) = &password {
                password.validate()?;
                true
            } else if old_remembers && matching {
                false
            } else {
                return Err(Failure::new(
                    "password",
                    "Введіть пароль для збереження в Credential Manager.",
                ));
            }
        } else {
            old_remembers
        };
        let prior_secret = if modifies_credential && old_remembers {
            self.vault
                .read(project.id, old_binding.as_deref().unwrap_or_default())?
        } else {
            None
        };
        if modifies_credential {
            if project.fields.remember_password {
                self.vault.write(
                    project.id,
                    &current_binding,
                    password.as_ref().expect("new password required"),
                )?;
            } else {
                self.vault.delete(project.id)?;
            }
        }
        let mut next = state.data.clone();
        if let Some(entry) = next.projects.iter_mut().find(|item| item.id == project.id) {
            *entry = project.clone();
        } else {
            next.projects.push(project.clone());
        }
        let result = self.commit(&mut state, next);
        if result.is_err() && modifies_credential {
            if let Some((prior, binding)) = prior_secret.as_ref().zip(old_binding.as_ref()) {
                let _ = self.vault.write(project.id, binding, prior);
            } else {
                let _ = self.vault.delete(project.id);
            }
        }
        drop(state);
        self.signal();
        result.map(|()| project)
    }

    pub fn delete_project(&self, id: Uuid) -> Result<()> {
        let mut state = self.state();
        self.available_for_edit(&state, Some(id))?;
        let project = state
            .data
            .projects
            .iter()
            .find(|project| project.id == id)
            .ok_or_else(project_missing)?;
        let binding = project.fields.connection.credential_binding();
        let remembers = project.fields.remember_password;
        let prior = if remembers {
            self.vault.read(id, &binding)?
        } else {
            None
        };
        if remembers {
            self.vault.delete(id)?;
        }
        let mut next = state.data.clone();
        next.projects.retain(|project| project.id != id);
        let result = self.commit(&mut state, next);
        if result.is_err() {
            if let Some(prior) = prior {
                let _ = self.vault.write(id, &binding, &prior);
            }
        }
        drop(state);
        self.signal();
        result
    }

    pub fn preferences(&self, preferences: Preferences, migrate: bool) -> Result<()> {
        let mut state = self.state();
        if migrate && state.data.preferences_initialized {
            return Ok(());
        }
        let mut next = state.data.clone();
        next.preferences_initialized = true;
        next.preferences = preferences;
        let result = self.commit(&mut state, next);
        drop(state);
        self.signal();
        result
    }

    pub fn allow_tools_directory(&self, directory: String) {
        self.state().chosen_tools = Some(directory);
    }

    pub fn save_settings(&self, mut settings: BackupSettings) -> Result<()> {
        let mut state = self.state();
        if state.worker {
            return Err(Failure::new(
                "busy",
                "Змінити параметри бекапу можна після завершення черги.",
            ));
        }
        settings.backup_root = settings.backup_root.trim().to_owned();
        if !settings.backup_root.is_empty() {
            validate_path(&settings.backup_root)?;
        }
        if !settings.tool_directory.is_empty()
            && settings.tool_directory != state.data.settings.tool_directory
        {
            validate_path(&settings.tool_directory)?;
            let allowed = state.chosen_tools.as_ref() == Some(&settings.tool_directory)
                || state
                    .tools
                    .candidates
                    .iter()
                    .any(|tool| tool.directory == settings.tool_directory);
            if !allowed {
                return Err(Failure::new(
                    "toolsDirectory",
                    "Виберіть комплект утиліт за допомогою системного діалогу.",
                ));
            }
        }
        let mut next = state.data.clone();
        let changed = next.settings.tool_directory != settings.tool_directory;
        next.settings = settings;
        let result = self.commit(&mut state, next);
        if result.is_ok() && changed {
            state.tools.selected = None;
        }
        drop(state);
        self.signal();
        result
    }

    pub async fn scan_tools(&self) -> ToolScan {
        let directory = self.state().data.settings.tool_directory.clone();
        let tools = tools::discover(&directory, &self.shutdown).await;
        let mut state = self.state();
        if state.data.settings.tool_directory == directory {
            state.tools = tools.clone();
        }
        drop(state);
        self.signal();
        tools
    }

    pub async fn refresh_files(&self) {
        let archives: Vec<_> = self
            .state()
            .data
            .history
            .iter()
            .filter_map(|run| run.archive.clone().map(|archive| (run.id, archive)))
            .collect();
        let checked = tokio::task::spawn_blocking(move || {
            archives
                .into_iter()
                .map(|(id, archive)| (id, availability(&archive)))
                .collect::<Vec<_>>()
        })
        .await
        .unwrap_or_default();
        let mut state = self.state();
        let mut changed = false;
        for (id, health) in checked {
            changed |= state.files.insert(id, health) != Some(health);
        }
        drop(state);
        if changed {
            self.signal();
        }
    }

    pub async fn check_connection(
        &self,
        connection: Connection,
        provider: Provider,
        id: Option<Uuid>,
        password: Option<Secret>,
    ) -> Result<ConnectionReport> {
        let connection = validate_connection(connection)?;
        require_direct(provider, &connection)?;
        let (preferred, last) = {
            let state = self.state();
            (
                state.data.settings.tool_directory.clone(),
                state.tools.selected.clone(),
            )
        };
        let tools = tools::resolve(&preferred, last, &self.shutdown).await?;
        let password = match password {
            Some(password) => password,
            None => {
                // Read only when the current project expects the matching credential.
                let state = self.state();
                let project =
                    id.and_then(|id| state.data.projects.iter().find(|project| project.id == id));
                let project = project.filter(|project| {
                    project.fields.remember_password
                        && project.fields.connection.credential_binding()
                            == connection.credential_binding()
                });
                project
                    .map(|project| {
                        self.vault
                            .read(project.id, &connection.credential_binding())
                    })
                    .transpose()?
                    .flatten()
                    .ok_or_else(password_required)?
            }
        };
        let target = DatabaseTarget {
            connection: &connection,
            provider,
            directory: self.store.directory(),
            tools: &tools,
        };
        target.check(&password, &self.shutdown).await
    }

    pub fn enqueue(self: &Arc<Self>, id: Option<Uuid>) -> Result<()> {
        let mut state = self.state();
        if self.shutdown.is_cancelled() {
            return Err(Failure::cancelled());
        }
        if state.storage_issue {
            // A new commit tests write access and flushes an in-memory result before starting again.
            let data = state.data.clone();
            self.commit(&mut state, data)?;
        }
        let ids = if let Some(id) = id {
            if !state.data.projects.iter().any(|project| project.id == id) {
                return Err(project_missing());
            }
            if Self::project_locked(&state, id) {
                return Err(Failure::new(
                    "busy",
                    "Проєкт уже виконується або очікує в черзі.",
                ));
            }
            if let Some(batch) = state.batch.as_mut() {
                if batch.completed < batch.total {
                    batch.total += 1;
                } else {
                    state.batch = None;
                }
            }
            vec![id]
        } else {
            if state.worker {
                return Err(Failure::new(
                    "busy",
                    "Дочекайтеся завершення поточної черги.",
                ));
            }
            let ids: Vec<_> = state
                .data
                .projects
                .iter()
                .map(|project| project.id)
                .collect();
            if ids.is_empty() {
                return Err(project_missing());
            }
            state.batch = Some(Batch {
                total: ids.len(),
                ..Batch::default()
            });
            ids
        };
        state.queue.extend(ids.into_iter().map(|project_id| Job {
            id: Uuid::new_v4(),
            project_id,
        }));
        let spawn = !state.worker;
        state.worker = true;
        drop(state);
        self.signal();
        if spawn {
            let planner = Arc::clone(self);
            tauri::async_runtime::spawn(async move { planner.run_queue().await });
        }
        Ok(())
    }

    fn next(&self) -> Option<Work> {
        let mut state = self.state();
        let work = state.queue.pop_front().and_then(|job| {
            let project = state
                .data
                .projects
                .iter()
                .find(|project| project.id == job.project_id)?
                .clone();
            let mut logs = VecDeque::new();
            push_log(
                &mut logs,
                Level::Info,
                "Перевіряємо утиліти PostgreSQL і папку резервних копій.",
            );
            let mut next = state.data.clone();
            next.pending = Some(Pending {
                active: Active {
                    id: job.id,
                    project_id: job.project_id,
                    project_name: project.fields.name.clone(),
                    started_at: Utc::now(),
                    stage: Stage::Preparing,
                    logs,
                },
                temp_directory: None,
                file_identity: None,
            });
            let cancel = self.shutdown.child_token();
            if self.commit(&mut state, next).is_err() {
                state.queue.clear();
                state.batch = None;
                return None;
            }
            state.active = Some(Runtime {
                cancel: cancel.clone(),
                prompt: None,
                dump_version: None,
                server_version: None,
            });
            Some(Work {
                job,
                project,
                settings: state.data.settings.clone(),
                tools: state.tools.selected.clone(),
                cancel,
                clock: Instant::now(),
            })
        });
        if work.is_none() {
            state.worker = false;
            self.idle.notify_one();
        }
        drop(state);
        self.signal();
        work
    }

    async fn run_queue(&self) {
        while let Some(work) = self.next() {
            let end = match self.do_work(&work).await {
                Ok(Some(done)) => End::Complete(done),
                Ok(None) => End::Skipped,
                Err(error) => End::Failed(error),
            };
            self.finish(work, end);
        }
    }

    async fn do_work(&self, work: &Work) -> Result<Option<Complete>> {
        let prepared = engine::prepare(
            &work.project,
            &work.settings,
            work.tools.clone(),
            &work.cancel,
        )
        .await?;
        self.progress(
            work.job.id,
            Progress::DumpVersion(&prepared.tools.dump_version),
        )?;
        let Some(password) = self.password(work).await? else {
            return Ok(None);
        };
        let backup = Backup {
            id: work.job.id,
            project: &work.project,
            prepared: &prepared,
            settings: &work.settings,
            state_directory: self.store.directory(),
        };
        backup
            .run(password, &work.cancel, &|update| {
                self.progress(work.job.id, update)
            })
            .await
            .map(Some)
    }

    async fn password(&self, work: &Work) -> Result<Option<Secret>> {
        if work.project.fields.remember_password {
            match self.vault.read(
                work.project.id,
                &work.project.fields.connection.credential_binding(),
            ) {
                Ok(Some(password)) => return Ok(Some(password)),
                Ok(None) => self.progress(
                    work.job.id,
                    Progress::Log(
                        Level::Warning,
                        "Збережений пароль відсутній. Введіть пароль для цього запуску.",
                    ),
                )?,
                Err(_) => self.progress(
                    work.job.id,
                    Progress::Log(
                        Level::Warning,
                        "Credential Manager недоступний. Введіть пароль для цього запуску.",
                    ),
                )?,
            }
        }
        let (sender, receiver) = oneshot::channel();
        {
            let mut state = self.state();
            let active = state.active.as_mut().ok_or_else(Failure::cancelled)?;
            active.prompt = Some(sender);
            let pending = state.data.pending.as_mut().ok_or_else(Failure::cancelled)?;
            pending.active.stage = Stage::WaitingPassword;
            push_log(
                &mut pending.active.logs,
                Level::Info,
                "Очікуємо пароль для цього запуску.",
            );
        }
        self.signal();
        tokio::select! {
            biased;
            _ = work.cancel.cancelled() => Err(Failure::cancelled()),
            password = receiver => password.map_err(|_| Failure::cancelled()),
        }
    }

    fn progress(&self, id: Uuid, update: Progress<'_>) -> Result<()> {
        let mut state = self.state();
        let active = state.active.as_mut().ok_or_else(Failure::cancelled)?;
        if active.cancel.is_cancelled() {
            return Err(Failure::cancelled());
        }
        match update {
            Progress::DumpVersion(version) => active.dump_version = Some(version.to_owned()),
            Progress::ServerVersion(version) => active.server_version = Some(version.to_owned()),
            update => {
                let pending = state
                    .data
                    .pending
                    .as_mut()
                    .filter(|pending| pending.active.id == id)
                    .ok_or_else(Failure::cancelled)?;
                match update {
                    Progress::Stage(stage) => {
                        pending.active.stage = stage;
                        let message = match stage {
                            Stage::Connecting => "Перевіряємо TLS-підключення і версію PostgreSQL.",
                            Stage::Dumping => "Створюємо стиснений архів PostgreSQL.",
                            Stage::Verifying => "Перевіряємо каталог і читабельність архіву.",
                            Stage::Finalizing => "Зберігаємо перевірений архів.",
                            _ => "Готуємо резервне копіювання.",
                        };
                        push_log(&mut pending.active.logs, Level::Info, message);
                    }
                    Progress::Partial(directory, identity) => {
                        let mut next = state.data.clone();
                        let pending = next
                            .pending
                            .as_mut()
                            .expect("running backup has persisted metadata");
                        pending.temp_directory = Some(directory.to_string_lossy().into_owned());
                        pending.file_identity = Some(identity);
                        self.commit(&mut state, next)?;
                    }
                    Progress::Log(level, text) => push_log(&mut pending.active.logs, level, text),
                    _ => unreachable!(),
                }
            }
        }
        drop(state);
        self.signal();
        Ok(())
    }

    fn finish(&self, work: Work, end: End) {
        let mut state = self.state();
        let mut next = state.data.clone();
        let mut pending = next
            .pending
            .take()
            .expect("completed operation was persisted");
        let status = state.active.take().expect("completed operation was active");
        let (outcome, archive, exit_code, error_code) = match end {
            End::Complete(done) => {
                let outcome = if done.warning {
                    Outcome::Warning
                } else {
                    Outcome::Success
                };
                push_log(
                    &mut pending.active.logs,
                    Level::Success,
                    "Архів створено та перевірено.",
                );
                (outcome, Some(done.archive), Some(0), None)
            }
            End::Skipped => {
                push_log(
                    &mut pending.active.logs,
                    Level::Warning,
                    "Запуск пропущено користувачем.",
                );
                (Outcome::Skipped, None, None, None)
            }
            End::Failed(error) => {
                let outcome = if error.code == "cancelled" {
                    Outcome::Cancelled
                } else {
                    Outcome::Error
                };
                push_log(
                    &mut pending.active.logs,
                    if outcome == Outcome::Cancelled {
                        Level::Warning
                    } else {
                        Level::Error
                    },
                    error.message,
                );
                (outcome, None, error.exit_code, Some(error.code.to_owned()))
            }
        };
        if let (Some(directory), Some(identity)) =
            (pending.temp_directory.as_ref(), pending.file_identity)
        {
            if !outcome.has_archive()
                && super::archive::recover_partial(directory, work.job.id, identity).is_err()
            {
                push_log(
                    &mut pending.active.logs,
                    Level::Warning,
                    "Не вдалося прибрати власний тимчасовий файл. Перевірте доступність диска.",
                );
            }
        }
        let active = pending.active;
        next.history.insert(
            0,
            Record {
                id: active.id,
                project_id: active.project_id,
                project_name: active.project_name,
                started_at: active.started_at,
                finished_at: Utc::now(),
                duration_ms: work.clock.elapsed().as_millis() as u64,
                outcome,
                archive,
                exit_code,
                error_code,
                dump_version: status.dump_version,
                server_version: status.server_version,
                logs: active.logs,
            },
        );
        if outcome.has_archive() {
            state.files.insert(work.job.id, Availability::Available);
        }
        if let Some(batch) = &mut state.batch {
            batch.add(outcome);
        }
        if self.commit(&mut state, next.clone()).is_err() {
            state.data = next;
            state.queue.clear();
            if let Some(batch) = &mut state.batch {
                batch.total = batch.completed;
            }
        }
        drop(state);
        self.signal();
    }

    pub fn answer(&self, id: Uuid, password: Option<Secret>) -> Result<()> {
        if let Some(password) = &password {
            password.validate()?;
        }
        let mut state = self.state();
        let active = state.data.pending.as_ref().ok_or_else(Failure::cancelled)?;
        if active.active.id != id || active.active.stage != Stage::WaitingPassword {
            return Err(Failure::cancelled());
        }
        let prompt = state
            .active
            .as_mut()
            .and_then(|active| active.prompt.take())
            .ok_or_else(Failure::cancelled)?;
        prompt.send(password).map_err(|_| Failure::cancelled())
    }

    pub fn cancel_current(&self) -> Result<()> {
        let state = self.state();
        let pending = state.data.pending.as_ref().ok_or_else(Failure::cancelled)?;
        if pending.active.stage == Stage::Finalizing {
            return Err(Failure::new(
                "finalizing",
                "Перевірений архів уже зберігається.",
            ));
        }
        if let Some(active) = &state.active {
            active.cancel.cancel();
        }
        Ok(())
    }

    pub fn stop_queue(&self) -> Result<()> {
        let mut state = self.state();
        let mut next = state.data.clone();
        let now = Utc::now();
        let mut skipped = 0;
        for job in &state.queue {
            if let Some(project) = next
                .projects
                .iter()
                .find(|project| project.id == job.project_id)
            {
                let mut logs = VecDeque::new();
                push_log(
                    &mut logs,
                    Level::Warning,
                    "Запуск пропущено після зупинки черги.",
                );
                next.history.insert(
                    0,
                    Record {
                        id: job.id,
                        project_id: job.project_id,
                        project_name: project.fields.name.clone(),
                        started_at: now,
                        finished_at: now,
                        duration_ms: 0,
                        outcome: Outcome::Skipped,
                        archive: None,
                        exit_code: None,
                        error_code: None,
                        dump_version: None,
                        server_version: None,
                        logs,
                    },
                );
                skipped += 1;
            }
        }
        let result = if skipped == 0 {
            Ok(())
        } else {
            self.commit(&mut state, next)
        };
        if result.is_ok() {
            state.queue.clear();
            if let Some(batch) = &mut state.batch {
                for _ in 0..skipped {
                    batch.add(Outcome::Skipped);
                }
            }
        }
        let finalizing = state
            .data
            .pending
            .as_ref()
            .is_some_and(|pending| pending.active.stage == Stage::Finalizing);
        if !finalizing {
            if let Some(active) = &state.active {
                active.cancel.cancel();
            }
        }
        drop(state);
        self.signal();
        result
    }

    pub fn directory_for(&self, project: Option<Uuid>, archive: Option<Uuid>) -> Result<String> {
        let state = self.state();
        if let Some(id) = archive {
            return state
                .data
                .history
                .iter()
                .find(|record| record.id == id)
                .and_then(|record| record.archive.as_ref())
                .and_then(|archive| Path::new(&archive.path).parent())
                .map(|directory| directory.to_string_lossy().into_owned())
                .ok_or_else(|| Failure::new("archive", "У цього запуску немає архіву."));
        }
        if let Some(id) = project {
            return state
                .data
                .projects
                .iter()
                .find(|item| item.id == id)
                .map(|item| item.fields.backup_directory.clone())
                .ok_or_else(project_missing);
        }
        Ok(state.data.settings.backup_root.clone())
    }

    pub fn busy(&self) -> bool {
        self.state().worker
    }

    pub fn flush_for_update(&self) -> Result<()> {
        let mut state = self.state();
        if state.worker || state.data.pending.is_some() || self.shutdown.is_cancelled() {
            return Err(Failure::new(
                "busy",
                "Дочекайтеся завершення резервного копіювання.",
            ));
        }
        let next = state.data.clone();
        self.commit(&mut state, next)
    }

    pub fn configuration(&self) -> Result<Configuration> {
        let state = self.state();
        Configuration::snapshot(
            &state.data.projects,
            state.data.preferences.clone(),
            state.data.settings.clone(),
        )
    }

    pub fn preview_configuration(&self, id: Uuid, config: &Configuration) -> Result<ImportPreview> {
        let projects = self.state().data.projects.clone();
        config.preview(id, &projects)
    }

    pub fn import_configuration(
        &self,
        config: &Configuration,
        apply_settings: bool,
    ) -> Result<usize> {
        let mut state = self.state();
        self.available_for_edit(&state, None)?;
        if state.worker {
            return Err(crate::updates::busy());
        }
        let projects = config.projects_for(&state.data.projects)?;
        let imported = projects.len();
        let mut next = state.data.clone();
        next.projects.extend(projects);
        if apply_settings {
            next.preferences = config.preferences.clone();
            next.preferences_initialized = true;
            let imported_tools = &config.settings.tool_directory;
            let trusted = imported_tools.is_empty()
                || state.chosen_tools.as_ref() == Some(imported_tools)
                || state
                    .tools
                    .candidates
                    .iter()
                    .any(|tool| tool.directory == *imported_tools);
            let current_tools = next.settings.tool_directory.clone();
            next.settings = config.settings.clone();
            if !trusted {
                next.settings.tool_directory = current_tools;
            }
        }
        let tools_changed = next.settings.tool_directory != state.data.settings.tool_directory;
        self.commit(&mut state, next)?;
        if tools_changed {
            state.tools.selected = None;
        }
        drop(state);
        self.signal();
        Ok(imported)
    }

    pub async fn close(&self) {
        self.shutdown.cancel();
        let _ = self.stop_queue();
        while self.busy() {
            self.idle.notified().await;
        }
        let state = self.state();
        if state.storage_issue {
            let _ = self.store.commit(&state.data, &state.data);
        }
    }
}

fn project_missing() -> Failure {
    Failure::new(
        "project",
        "Проєкт відсутній. Додайте проєкт для резервного копіювання.",
    )
}
fn password_required() -> Failure {
    Failure::new("password", "Введіть пароль для перевірки підключення.")
}
