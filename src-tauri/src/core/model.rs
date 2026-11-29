use std::collections::VecDeque;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zeroize::Zeroizing;

pub type Time = DateTime<Utc>;
pub type Result<T> = std::result::Result<T, Failure>;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    pub code: &'static str,
    pub message: String,
    pub exit_code: Option<i32>,
}

impl Failure {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            exit_code: None,
        }
    }

    pub fn with_exit(mut self, exit_code: Option<i32>) -> Self {
        self.exit_code = exit_code;
        self
    }

    pub fn storage() -> Self {
        Self::new(
            "storage",
            "Не вдалося зберегти локальні дані Backup Planner.",
        )
    }

    pub fn cancelled() -> Self {
        Self::new("cancelled", "Операцію скасовано.")
    }
}

// Deliberately lacks Serialize, Debug and Clone.
pub struct Secret(Zeroizing<String>);

impl Secret {
    pub fn new(value: String) -> Self {
        Self(Zeroizing::new(value))
    }
    pub fn expose(&self) -> &str {
        &self.0
    }

    pub fn validate(&self) -> Result<()> {
        if self.0.is_empty() || self.0.len() > 2560 || self.0.contains('\0') {
            return Err(Failure::new(
                "password",
                "Введіть пароль довжиною до 2560 байтів без нульових символів.",
            ));
        }
        Ok(())
    }
}

impl<'de> Deserialize<'de> for Secret {
    fn deserialize<D: serde::Deserializer<'de>>(
        deserializer: D,
    ) -> std::result::Result<Self, D::Error> {
        String::deserialize(deserializer).map(Self::new)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Supabase,
    Neon,
    Postgresql,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Color {
    Violet,
    Mint,
    Blue,
    Rose,
    Amber,
    Cyan,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Icon {
    Database,
    Envelope,
    Bolt,
    Brain,
    Orbit,
    Music,
    Book,
    Code,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Connection {
    pub host: String,
    pub port: u16,
    pub database: String,
    pub username: String,
    pub ca_file: String,
}

impl Connection {
    pub fn credential_binding(&self) -> String {
        let endpoint = (&self.host, self.port, &self.database, &self.username);
        let encoded = serde_json::to_vec(&endpoint).expect("a tuple of strings serializes");
        URL_SAFE_NO_PAD.encode(Sha256::digest(encoded))
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectFields {
    pub name: String,
    pub description: String,
    pub provider: Provider,
    pub color: Color,
    pub icon: Icon,
    pub connection: Connection,
    pub remember_password: bool,
    pub backup_directory: String,
    pub interval_days: u16,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: Uuid,
    pub fields: ProjectFields,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Dark,
    Light,
    System,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Notifications {
    #[default]
    All,
    Errors,
    Off,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProjectView {
    #[default]
    List,
    Cards,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Preferences {
    #[serde(default = "auto_updates_default")]
    pub auto_updates: bool,
    pub theme: Theme,
    pub animations: bool,
    pub compact: bool,
    pub notifications: Notifications,
    pub project_view: ProjectView,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            auto_updates: auto_updates_default(),
            theme: Theme::Dark,
            animations: true,
            compact: false,
            notifications: Notifications::All,
            project_view: ProjectView::List,
        }
    }
}

fn auto_updates_default() -> bool {
    true
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupSettings {
    pub backup_root: String,
    pub tool_directory: String,
    pub full_verification: bool,
}

impl Default for BackupSettings {
    fn default() -> Self {
        Self {
            backup_root: String::new(),
            tool_directory: String::new(),
            full_verification: true,
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Stage {
    Preparing,
    WaitingPassword,
    Connecting,
    Dumping,
    Verifying,
    Finalizing,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    Success,
    Warning,
    Error,
    Cancelled,
    Interrupted,
    Skipped,
}

impl Outcome {
    pub fn has_archive(self) -> bool {
        matches!(self, Self::Success | Self::Warning)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Level {
    Info,
    Success,
    Warning,
    Error,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Log {
    pub at: Time,
    pub level: Level,
    pub text: String,
}

pub const LOG_LIMIT: usize = 120;

pub fn push_log(logs: &mut VecDeque<Log>, level: Level, text: impl Into<String>) {
    if logs.len() >= LOG_LIMIT {
        logs.pop_front();
    }
    logs.push_back(Log {
        at: Utc::now(),
        level,
        text: text.into(),
    });
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Verification {
    Catalog,
    Full,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Availability {
    Available,
    Missing,
    Unavailable,
    Checking,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Archive {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub verification: Verification,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: Uuid,
    pub project_id: Uuid,
    pub project_name: String,
    pub started_at: Time,
    pub finished_at: Time,
    pub duration_ms: u64,
    pub outcome: Outcome,
    pub exit_code: Option<i32>,
    pub archive: Option<Archive>,
    pub dump_version: Option<String>,
    pub server_version: Option<String>,
    pub error_code: Option<String>,
    pub logs: VecDeque<Log>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Active {
    pub id: Uuid,
    pub project_id: Uuid,
    pub project_name: String,
    pub started_at: Time,
    pub stage: Stage,
    pub logs: VecDeque<Log>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub active: Active,
    pub temp_directory: Option<String>,
    pub file_identity: Option<FileIdentity>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct FileIdentity {
    pub volume: u32,
    pub index: u64,
    pub created: u64,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: Uuid,
    pub project_id: Uuid,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    pub total: usize,
    pub completed: usize,
    pub successful: usize,
    pub warnings: usize,
    pub failed: usize,
    pub cancelled: usize,
    pub skipped: usize,
}

impl Batch {
    pub fn add(&mut self, result: Outcome) {
        self.completed += 1;
        match result {
            Outcome::Success => self.successful += 1,
            Outcome::Warning => self.warnings += 1,
            Outcome::Error | Outcome::Interrupted => self.failed += 1,
            Outcome::Cancelled => self.cancelled += 1,
            Outcome::Skipped => self.skipped += 1,
        }
    }
}
