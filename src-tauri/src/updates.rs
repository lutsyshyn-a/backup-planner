use std::sync::atomic::Ordering;
use std::time::Duration;

use chrono::Utc;
use semver::Version;
use serde::Serialize;
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;
use url::Url;

use crate::core::model::{Failure, Result};
use crate::ipc::PlannerState;

#[derive(Default)]
pub struct Updates(Mutex<Option<Update>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    version: String,
    configured: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Available {
    version: String,
    notes: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    checked_at: String,
    available: Option<Available>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    phase: &'static str,
    bytes: u64,
    total: Option<u64>,
}

pub fn busy() -> Failure {
    Failure::new("updateBusy", "Дочекайтеся завершення поточної операції.")
}

fn unavailable() -> Failure {
    Failure::new(
        "updateUnavailable",
        "Канал GitHub Releases для цієї збірки не налаштовано.",
    )
}

fn check_error() -> Failure {
    Failure::new(
        "updateCheck",
        "Не вдалося перевірити оновлення. Перевірте мережу та доступність GitHub Releases.",
    )
}

fn release_page(app: &AppHandle) -> Option<String> {
    let plugin = app.config().plugins.0.get("updater")?.as_object()?;
    if plugin.get("pubkey")?.as_str()?.is_empty() {
        return None;
    }
    let endpoints = plugin.get("endpoints")?.as_array()?;
    let endpoint = Url::parse(endpoints.first()?.as_str()?).ok()?;
    let parts: Vec<_> = endpoint.path_segments()?.collect();
    if endpoints.len() != 1
        || endpoint.origin().ascii_serialization() != "https://github.com"
        || !endpoint.username().is_empty()
        || endpoint.password().is_some()
        || endpoint.query().is_some()
        || endpoint.fragment().is_some()
        || parts.len() != 6
        || parts[2..] != ["releases", "latest", "download", "latest.json"]
        || parts[..2].iter().any(|part| {
            part.is_empty()
                || !part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
    {
        return None;
    }
    Some(format!(
        "https://github.com/{}/{}/releases",
        parts[0], parts[1]
    ))
}

fn stable_update(current: &Version, remote: &Version) -> bool {
    remote.pre.is_empty() && remote.cmp_precedence(current).is_gt()
}

fn valid_asset(update: &Update, releases: &str) -> bool {
    let prefix = format!("{releases}/download/v{}/", update.version);
    update
        .download_url
        .as_str()
        .strip_prefix(&prefix)
        .is_some_and(|asset| {
            !asset.contains('/') && asset.ends_with(".exe") && !update.signature.trim().is_empty()
        })
        && update.download_url.query().is_none()
        && update.download_url.fragment().is_none()
}

#[tauri::command]
pub fn update_status(app: AppHandle) -> Status {
    Status {
        version: app.package_info().version.to_string(),
        configured: release_page(&app).is_some(),
    }
}

#[tauri::command]
pub async fn update_check(app: AppHandle, updates: State<'_, Updates>) -> Result<Check> {
    let releases = release_page(&app).ok_or_else(unavailable)?;
    let mut available = updates.0.try_lock().map_err(|_| busy())?;
    *available = None;
    let update = app
        .updater_builder()
        .timeout(Duration::from_secs(15))
        .version_comparator(|current, remote| stable_update(&current, &remote.version))
        .configure_client(|client| client.https_only(true))
        .build()
        .map_err(|_| check_error())?
        .check()
        .await
        .map_err(|_| check_error())?;
    if update
        .as_ref()
        .is_some_and(|entry| !valid_asset(entry, &releases))
    {
        return Err(check_error());
    }
    let summary = update.as_ref().map(|update| Available {
        version: update.version.clone(),
        notes: update
            .body
            .as_deref()
            .unwrap_or_default()
            .chars()
            .take(4800)
            .collect(),
    });
    *available = update;
    Ok(Check {
        checked_at: Utc::now().to_rfc3339(),
        available: summary,
    })
}

#[tauri::command]
pub async fn update_install(
    planner: State<'_, PlannerState>,
    updates: State<'_, Updates>,
    version: String,
    progress: Channel<Progress>,
) -> Result<()> {
    let _operation = planner.operations.try_write().map_err(|_| busy())?;
    if planner.closing.load(Ordering::Acquire) {
        return Err(busy());
    }
    let mut available = updates.0.try_lock().map_err(|_| busy())?;
    let update = available
        .as_ref()
        .filter(|update| update.version == version)
        .ok_or_else(|| Failure::new("updateExpired", "Повторіть перевірку оновлень."))?;
    planner.planner()?.flush_for_update()?;
    let mut bytes = 0_u64;
    let downloaded = update
        .download(
            |chunk, total| {
                bytes += chunk as u64;
                let _ = progress.send(Progress {
                    phase: "downloading",
                    bytes,
                    total,
                });
            },
            || {
                let _ = progress.send(Progress {
                    phase: "verifying",
                    bytes: 0,
                    total: None,
                });
            },
        )
        .await
        .map_err(|_| {
            Failure::new(
                "updateDownload",
                "Не вдалося завантажити або перевірити підпис оновлення.",
            )
        })?;
    let _ = progress.send(Progress {
        phase: "installing",
        bytes: 0,
        total: None,
    });
    update.install(downloaded).map_err(|_| {
        Failure::new(
            "updateInstall",
            "Не вдалося запустити інсталятор оновлення.",
        )
    })?;
    *available = None;
    Ok(())
}

#[tauri::command]
pub fn open_releases(app: AppHandle) -> Result<()> {
    let url = release_page(&app).ok_or_else(unavailable)?;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| check_error())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_newer_stable_versions_are_offered() {
        let current = Version::parse("0.1.0").unwrap();
        for rejected in ["0.0.9", "0.1.0", "0.1.0+rebuilt", "0.1.1-rc.1"] {
            assert!(!stable_update(&current, &Version::parse(rejected).unwrap()));
        }
        assert!(stable_update(&current, &Version::parse("0.1.1").unwrap()));
    }
}
