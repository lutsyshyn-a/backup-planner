use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, BufReader, Write};
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use super::archive::{recover_partial, validate_path};
use super::connection::validate_project;
use super::model::{
    push_log, BackupSettings, Failure, Level, Outcome, Pending, Preferences, Project, Record,
    Result, LOG_LIMIT,
};

const SCHEMA: u32 = 1;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Data {
    version: u32,
    pub projects: Vec<Project>,
    pub preferences: Preferences,
    pub preferences_initialized: bool,
    pub settings: BackupSettings,
    pub history: Vec<Record>,
    pub pending: Option<Pending>,
}

impl Default for Data {
    fn default() -> Self {
        Self {
            version: SCHEMA,
            projects: Vec::new(),
            preferences: Preferences::default(),
            preferences_initialized: false,
            settings: BackupSettings::default(),
            history: Vec::new(),
            pending: None,
        }
    }
}

#[derive(Clone)]
pub struct Store {
    directory: PathBuf,
}

enum ReadError {
    Absent,
    Invalid,
    Version,
}

impl Store {
    pub fn new(directory: PathBuf) -> Self {
        Self { directory }
    }
    pub fn directory(&self) -> &Path {
        &self.directory
    }

    pub fn load(&self) -> Result<(Data, bool)> {
        match self.read("workspace.json") {
            Ok(data) => Ok((data, false)),
            Err(ReadError::Version) => Err(Failure::new(
                "schema",
                "Формат локальних даних потребує іншої версії Backup Planner.",
            )),
            Err(primary) => match self.read("workspace.previous.json") {
                Ok(data) => Ok((data, true)),
                Err(ReadError::Absent) if matches!(primary, ReadError::Absent) => {
                    Ok((Data::default(), false))
                }
                Err(_) => Err(Failure::new(
                    "storageRead",
                    "Не вдалося прочитати робочі дані та їхню попередню копію.",
                )),
            },
        }
    }

    fn read(&self, name: &str) -> std::result::Result<Data, ReadError> {
        let file = match File::open(self.directory.join(name)) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(ReadError::Absent),
            Err(_) => return Err(ReadError::Invalid),
        };
        let value: serde_json::Value =
            serde_json::from_reader(BufReader::new(file)).map_err(|_| ReadError::Invalid)?;
        // Never overwrite newer or unrecognized schemas with the fallback.
        match value.get("version").and_then(serde_json::Value::as_u64) {
            Some(version) if version != u64::from(SCHEMA) => return Err(ReadError::Version),
            Some(_) => {}
            None => return Err(ReadError::Invalid),
        }
        let mut data: Data = serde_json::from_value(value).map_err(|_| ReadError::Invalid)?;
        data.validate()?;
        Ok(data)
    }

    pub fn commit(&self, previous: &Data, next: &Data) -> Result<()> {
        self.atomic_write("workspace.previous.json", previous)?;
        self.atomic_write("workspace.json", next)
    }

    fn atomic_write(&self, name: &str, data: &Data) -> Result<()> {
        let mut temp = tempfile::Builder::new()
            .prefix(".workspace-")
            .suffix(".tmp")
            .tempfile_in(&self.directory)
            .map_err(|_| Failure::storage())?;
        serde_json::to_writer(&mut temp, data).map_err(|_| Failure::storage())?;
        temp.flush()
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|_| Failure::storage())?;
        temp.persist(self.directory.join(name))
            .map_err(|_| Failure::storage())?;
        Ok(())
    }

    pub fn open_workspace(directory: PathBuf) -> Result<(Self, File, Data, bool)> {
        fs::create_dir_all(&directory).map_err(|_| Failure::storage())?;
        let lock = super::windows::lock_instance(&directory).map_err(|_| {
            Failure::new(
                "workspaceLock",
                "Робочий простір уже відкритий або недоступний для запису.",
            )
        })?;
        let store = Self::new(directory);
        let (mut data, restored) = store.load()?;
        if data.pending.is_some() || restored {
            let mut recovered = data.clone();
            recovered.recover();
            store.commit(&data, &recovered)?;
            data = recovered;
        }
        Ok((store, lock, data, restored))
    }
}

impl Data {
    fn validate(&mut self) -> std::result::Result<(), ReadError> {
        let mut ids = HashSet::new();
        let mut verified = Vec::new();
        for project in &mut self.projects {
            if project.id.is_nil() || !ids.insert(project.id) {
                return Err(ReadError::Invalid);
            }
            project.fields = validate_project(project.fields.clone(), Some(project.id), &verified)
                .map_err(|_| ReadError::Invalid)?;
            verified.push(project.clone());
        }
        for value in [&self.settings.backup_root, &self.settings.tool_directory] {
            if !value.is_empty() && validate_path(value).is_err() {
                return Err(ReadError::Invalid);
            }
        }
        let mut records = HashSet::new();
        for record in &self.history {
            if record.id.is_nil()
                || record.project_id.is_nil()
                || !records.insert(record.id)
                || record.archive.is_some() != record.outcome.has_archive()
                || record.logs.len() > LOG_LIMIT
                || record.logs.iter().any(|log| log.text.len() > 512)
            {
                return Err(ReadError::Invalid);
            }
            if let Some(archive) = &record.archive {
                let path = validate_path(&archive.path).map_err(|_| ReadError::Invalid)?;
                if path.file_name().and_then(|name| name.to_str()) != Some(&archive.name)
                    || !archive.name.ends_with(".dump")
                    || archive.size_bytes == 0
                {
                    return Err(ReadError::Invalid);
                }
            }
        }
        if let Some(pending) = &self.pending {
            if !ids.contains(&pending.active.project_id)
                || pending.active.id.is_nil()
                || records.contains(&pending.active.id)
                || pending.active.logs.len() > LOG_LIMIT
            {
                return Err(ReadError::Invalid);
            }
        }
        Ok(())
    }

    fn recover(&mut self) {
        let Some(pending) = self.pending.take() else {
            return;
        };
        let active = pending.active;
        let now = Utc::now();
        let mut logs = active.logs;
        if let (Some(directory), Some(identity)) = (pending.temp_directory, pending.file_identity) {
            if recover_partial(&directory, active.id, identity).is_err() {
                push_log(&mut logs, Level::Warning, "Тимчасовий файл недоступний або його ідентичність змінилася. Залишено без змін.");
            }
        }
        push_log(
            &mut logs,
            Level::Error,
            "Попередній запуск перервався під час закриття застосунку.",
        );
        self.history.insert(
            0,
            Record {
                id: active.id,
                project_id: active.project_id,
                project_name: active.project_name,
                started_at: active.started_at,
                finished_at: now,
                duration_ms: (now - active.started_at).num_milliseconds().max(0) as u64,
                outcome: Outcome::Interrupted,
                exit_code: None,
                archive: None,
                dump_version: None,
                server_version: None,
                error_code: Some("interrupted".into()),
                logs,
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::model::Theme;

    #[test]
    fn local_data_is_empty_atomically_persisted_and_recovers_previous_snapshot() {
        let temp = tempfile::tempdir().unwrap();
        let (store, _lock, original, _) = Store::open_workspace(temp.path().to_owned()).unwrap();
        assert!(original.projects.is_empty() && original.history.is_empty());
        assert!(Store::open_workspace(temp.path().to_owned()).is_err());
        let mut next = original.clone();
        next.preferences.theme = Theme::Light;
        store.commit(&original, &next).unwrap();
        assert!(matches!(
            store.load().unwrap().0.preferences.theme,
            Theme::Light
        ));
        fs::write(temp.path().join("workspace.json"), b"{ invalid }").unwrap();
        assert!(store.load().unwrap().1);
        fs::write(temp.path().join("workspace.json"), b"{\"version\":55}").unwrap();
        assert_eq!(store.load().unwrap_err().code, "schema");
    }

    #[test]
    fn crash_recovery_marks_only_the_pending_job_and_removes_only_its_file() {
        use crate::core::model::{Active, Color, Connection, Icon, ProjectFields, Provider, Stage};
        use std::collections::VecDeque;
        use uuid::Uuid;

        let dir = tempfile::tempdir().unwrap();
        let (store, lock, original, _) = Store::open_workspace(dir.path().to_owned()).unwrap();
        let project_id = Uuid::new_v4();
        let run_id = Uuid::new_v4();
        let name = "Crash fixture".to_owned();
        let folder = dir.path().to_string_lossy().into_owned();
        let partial = dir.path().join(format!(".backup-planner-{run_id}.partial"));
        let file = File::create(&partial).unwrap();
        let identity = crate::core::windows::identity(&file).unwrap();
        drop(file);
        let unrelated = dir.path().join("existing.dump");
        fs::write(&unrelated, b"untouched").unwrap();
        let mut running = original.clone();
        running.projects.push(Project {
            id: project_id,
            fields: ProjectFields {
                name: name.clone(),
                description: String::new(),
                provider: Provider::Postgresql,
                color: Color::Violet,
                icon: Icon::Database,
                connection: Connection {
                    host: "127.0.0.1".into(),
                    port: 5432,
                    database: "test".into(),
                    username: "test".into(),
                    ca_file: String::new(),
                },
                remember_password: false,
                backup_directory: folder.clone(),
                interval_days: 7,
            },
        });
        running.pending = Some(Pending {
            active: Active {
                id: run_id,
                project_id,
                project_name: name,
                started_at: Utc::now(),
                stage: Stage::Dumping,
                logs: VecDeque::new(),
            },
            temp_directory: Some(folder),
            file_identity: Some(identity),
        });
        store.commit(&original, &running).unwrap();
        drop(lock);
        let (_, _lock, state, _) = Store::open_workspace(dir.path().to_owned()).unwrap();
        assert_eq!(state.history[0].outcome, Outcome::Interrupted);
        assert!(state.pending.is_none());
        assert!(!partial.exists());
        assert_eq!(fs::read(unrelated).unwrap(), b"untouched");
    }
}
