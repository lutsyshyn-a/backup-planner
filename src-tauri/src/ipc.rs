use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

use crate::core::archive::{
    canonical_directory, check_directory, suggested_directory, validate_path,
};
use crate::core::connection::{parse_link, require_direct};
use crate::core::model::{
    BackupSettings, Connection, Failure, Preferences, ProjectFields, Provider, Result, Secret,
};
use crate::core::planner::{Planner, Snapshot};

pub struct PlannerState {
    pub planner: Result<Arc<Planner>>,
    pub closing: AtomicBool,
}

impl PlannerState {
    fn planner(&self) -> Result<&Arc<Planner>> {
        self.planner.as_ref().map_err(Clone::clone)
    }
}

#[tauri::command]
pub fn planner_snapshot(state: State<'_, PlannerState>) -> Result<Snapshot> {
    Ok(state.planner()?.snapshot())
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Action {
    SaveProject {
        id: Option<Uuid>,
        project: ProjectFields,
        password: Option<Secret>,
    },
    DeleteProject {
        id: Uuid,
    },
    Preferences {
        values: Preferences,
        migrate: bool,
    },
    SaveSettings {
        settings: BackupSettings,
    },
    ScanTools,
    RefreshArchives,
    ParseConnection {
        link: Secret,
        provider: Provider,
    },
    TestConnection {
        connection: Connection,
        provider: Provider,
        id: Option<Uuid>,
        password: Option<Secret>,
    },
    SuggestDirectory {
        root: String,
        name: String,
    },
    CheckDirectory {
        path: String,
        create: bool,
    },
    OpenFolder {
        project: Option<Uuid>,
        archive: Option<Uuid>,
    },
    Start {
        id: Option<Uuid>,
    },
    Password {
        id: Uuid,
        password: Secret,
    },
    Skip {
        id: Uuid,
    },
    Cancel,
    StopQueue,
}

fn response(value: impl Serialize) -> Result<Value> {
    serde_json::to_value(value)
        .map_err(|_| Failure::new("response", "Не вдалося прочитати відповідь застосунку."))
}

#[tauri::command]
pub async fn planner_action(
    window: WebviewWindow,
    state: State<'_, PlannerState>,
    action: Action,
) -> Result<Value> {
    let planner = state.planner()?;
    match action {
        Action::SaveProject {
            id,
            project,
            password,
        } => {
            let project = planner.save_project(id, project, password)?;
            response(serde_json::json!({ "id": project.id, "name": project.fields.name }))
        }
        Action::DeleteProject { id } => {
            planner.delete_project(id)?;
            Ok(Value::Null)
        }
        Action::Preferences { values, migrate } => {
            planner.preferences(values, migrate)?;
            Ok(Value::Null)
        }
        Action::SaveSettings { settings } => {
            planner.save_settings(settings)?;
            Ok(Value::Null)
        }
        Action::ScanTools => response(planner.scan_tools().await),
        Action::RefreshArchives => {
            planner.refresh_files().await;
            Ok(Value::Null)
        }
        Action::ParseConnection { link, provider } => {
            let (connection, _secret) = parse_link(link)?;
            require_direct(provider, &connection)?;
            response(connection)
        }
        Action::TestConnection {
            connection,
            provider,
            id,
            password,
        } => response(
            planner
                .check_connection(connection, provider, id, password)
                .await?,
        ),
        Action::SuggestDirectory { root, name } => response(suggested_directory(&root, &name)?),
        Action::CheckDirectory { path, create } => {
            let info = tokio::task::spawn_blocking(move || check_directory(&path, create))
                .await
                .map_err(|_| {
                    Failure::new("directoryUnavailable", "Не вдалося перевірити папку.")
                })??;
            response(info)
        }
        Action::OpenFolder { project, archive } => {
            let path = planner.directory_for(project, archive)?;
            let folder = tokio::task::spawn_blocking(move || canonical_directory(&path))
                .await
                .map_err(|_| Failure::new("directoryUnavailable", "Папка недоступна."))??;
            window
                .opener()
                .open_path(folder.to_string_lossy().into_owned(), None::<&str>)
                .map_err(|_| Failure::new("explorer", "Не вдалося відкрити папку в Провіднику."))?;
            Ok(Value::Null)
        }
        Action::Start { id } => {
            planner.enqueue(id)?;
            Ok(Value::Null)
        }
        Action::Password { id, password } => {
            planner.answer(id, Some(password))?;
            Ok(Value::Null)
        }
        Action::Skip { id } => {
            planner.answer(id, None)?;
            Ok(Value::Null)
        }
        Action::Cancel => {
            planner.cancel_current()?;
            Ok(Value::Null)
        }
        Action::StopQueue => {
            planner.stop_queue()?;
            Ok(Value::Null)
        }
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PickKind {
    Backup,
    Root,
    Tools,
    Ca,
}

#[tauri::command]
pub async fn planner_pick_path(
    window: WebviewWindow,
    state: State<'_, PlannerState>,
    kind: PickKind,
    initial: Option<String>,
) -> Result<Option<String>> {
    let planner = state.planner()?;
    let title = match kind {
        PickKind::Backup => "Виберіть папку резервних копій",
        PickKind::Root => "Виберіть основну папку резервних копій",
        PickKind::Tools => "Виберіть папку bin утиліт PostgreSQL",
        PickKind::Ca => "Виберіть CA-сертифікат PostgreSQL",
    };
    let mut dialog = window.dialog().file().set_title(title).set_parent(&window);
    if let Some(initial) = initial.as_deref().and_then(|path| validate_path(path).ok()) {
        if let Some(directory) = initial.ancestors().find(|directory| directory.is_dir()) {
            dialog = dialog.set_directory(directory);
        }
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let receive = move |path| {
        let _ = sender.send(path);
    };
    if kind == PickKind::Ca {
        dialog
            .add_filter("CA-сертифікати PEM", &["pem", "crt", "cer"])
            .pick_file(receive);
    } else {
        dialog.pick_folder(receive);
    }
    let selected: Option<tauri_plugin_dialog::FilePath> = receiver.await.map_err(|_| {
        Failure::new(
            "picker",
            "Не вдалося отримати відповідь системного діалогу.",
        )
    })?;
    let Some(path) = selected else {
        return Ok(None);
    };
    let failure = || Failure::new("picker", "Системний діалог повернув непідтримуваний шлях.");
    let path = path.into_path().map_err(|_| failure())?;
    let path = path.to_str().ok_or_else(failure)?;
    validate_path(path)?;
    let resolved = if kind != PickKind::Ca {
        canonical_directory(path)?
    } else {
        dunce::canonicalize(Path::new(path)).map_err(|_| failure())?
    };
    let selected = resolved
        .into_os_string()
        .into_string()
        .map_err(|_| failure())?;
    if kind == PickKind::Tools {
        planner.allow_tools_directory(selected.clone());
    }
    Ok(Some(selected))
}
