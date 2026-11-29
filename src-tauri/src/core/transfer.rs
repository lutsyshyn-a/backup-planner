use std::fs::File;
use std::io::{Read, Write};
use std::path::Path;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::archive::{canonical_directory, validate_path};
use super::connection::validate_project;
use super::model::{
    BackupSettings, Color, Connection, Failure, Icon, Preferences, Project, ProjectFields,
    Provider, Result,
};

const MAX_BYTES: u64 = 4 * 1024 * 1024;
const FORMAT: &str = "backup-planner-config";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Configuration {
    format: String,
    version: u32,
    projects: Vec<Entry>,
    pub preferences: Preferences,
    pub settings: BackupSettings,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Entry {
    name: String,
    description: String,
    provider: Provider,
    color: Color,
    icon: Icon,
    connection: Connection,
    backup_directory: String,
    interval_days: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreview {
    pub id: Uuid,
    projects: Vec<PreviewProject>,
    warnings: Vec<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PreviewProject {
    name: String,
    duplicate: bool,
    directory_available: bool,
    ca_available: bool,
}

fn invalid() -> Failure {
    Failure::new(
        "configFormat",
        "Файл конфігурації пошкоджений або використовує непідтримуваний формат.",
    )
}

fn file_error() -> Failure {
    Failure::new("configFile", "Не вдалося прочитати або створити файл конфігурації. Для експорту виберіть нове ім’я файла.")
}

fn json_path(path: &Path) -> Result<&Path> {
    validate_path(path.to_str().ok_or_else(file_error)?)?;
    if !path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
    {
        return Err(file_error());
    }
    Ok(path)
}

fn check_metadata(project: &ProjectFields) -> Result<()> {
    let name_and_description = [
        project.name.as_str(),
        &project.description,
        &project.connection.database,
        &project.connection.username,
        &project.connection.ca_file,
        &project.backup_directory,
    ];
    for value in name_and_description {
        let lower = value.to_ascii_lowercase();
        if lower.contains("private key-----")
            || lower.contains("password=")
            || lower.contains("sb_secret_")
            || lower.split_whitespace().any(|word| {
                word.split_once("://").is_some_and(|(_, authority)| {
                    authority
                        .split('/')
                        .next()
                        .and_then(|part| part.rsplit_once('@'))
                        .is_some_and(|(credentials, _)| credentials.contains(':'))
                })
            })
        {
            return Err(Failure::new(
                "configSecret",
                "Приберіть облікові дані з текстових полів конфігурації.",
            ));
        }
    }
    Ok(())
}

impl Configuration {
    pub fn snapshot(
        projects: &[Project],
        preferences: Preferences,
        settings: BackupSettings,
    ) -> Result<Self> {
        let mut entries = Vec::with_capacity(projects.len());
        for project in projects {
            let fields = &project.fields;
            check_metadata(fields)?;
            entries.push(Entry {
                name: fields.name.clone(),
                description: fields.description.clone(),
                provider: fields.provider,
                color: fields.color,
                icon: fields.icon,
                connection: fields.connection.clone(),
                backup_directory: fields.backup_directory.clone(),
                interval_days: fields.interval_days,
            });
        }
        Ok(Self {
            format: FORMAT.into(),
            version: 1,
            projects: entries,
            preferences,
            settings,
        })
    }

    pub fn write(&self, path: &Path) -> Result<()> {
        let path = json_path(path)?;
        let bytes = serde_json::to_vec_pretty(self).map_err(|_| invalid())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(invalid());
        }
        let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or_else(file_error)?)
            .map_err(|_| file_error())?;
        file.write_all(&bytes)
            .and_then(|()| file.as_file().sync_all())
            .map_err(|_| file_error())?;
        file.persist_noclobber(path).map_err(|_| file_error())?;
        Ok(())
    }

    pub fn read(path: &Path) -> Result<Self> {
        let mut bytes = Vec::new();
        File::open(json_path(path)?)
            .map_err(|_| file_error())?
            .take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| file_error())?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err(invalid());
        }
        let config: Self = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
        if config.format != FORMAT || config.version != 1 {
            return Err(invalid());
        }
        for path in [
            &config.settings.backup_root,
            &config.settings.tool_directory,
        ] {
            if !path.is_empty() {
                validate_path(path)?;
            }
        }
        config.projects_for(&[])?;
        Ok(config)
    }

    pub fn preview(&self, id: Uuid, existing: &[Project]) -> Result<ImportPreview> {
        let mut names: std::collections::HashSet<_> = existing
            .iter()
            .map(|p| p.fields.name.to_lowercase())
            .collect();
        let mut projects = Vec::new();
        for entry in &self.projects {
            let fields = entry.fields()?;
            projects.push(PreviewProject {
                duplicate: !names.insert(fields.name.to_lowercase()),
                name: fields.name,
                directory_available: canonical_directory(&fields.backup_directory).is_ok(),
                ca_available: fields.connection.ca_file.is_empty()
                    || Path::new(&fields.connection.ca_file).is_file(),
            });
        }
        let mut warnings = Vec::new();
        if !self.settings.backup_root.is_empty()
            && canonical_directory(&self.settings.backup_root).is_err()
        {
            warnings.push("Основна папка резервних копій зараз недоступна.");
        }
        if !self.settings.tool_directory.is_empty() {
            warnings.push(if canonical_directory(&self.settings.tool_directory).is_ok() {
                "Для іншого комплекту утиліт підтвердьте його папку в системному діалозі налаштувань."
            } else {
                "Імпортований каталог утиліт зараз недоступний."
            });
        }
        Ok(ImportPreview {
            id,
            projects,
            warnings,
        })
    }

    pub fn projects_for(&self, existing: &[Project]) -> Result<Vec<Project>> {
        let mut names: std::collections::HashSet<_> = existing
            .iter()
            .map(|p| p.fields.name.to_lowercase())
            .collect();
        let mut projects = Vec::new();
        for entry in &self.projects {
            let fields = entry.fields()?;
            if names.insert(fields.name.to_lowercase()) {
                projects.push(Project {
                    id: Uuid::new_v4(),
                    fields,
                });
            }
        }
        Ok(projects)
    }
}

impl Entry {
    fn fields(&self) -> Result<ProjectFields> {
        let fields = validate_project(
            ProjectFields {
                name: self.name.clone(),
                description: self.description.clone(),
                provider: self.provider,
                color: self.color,
                icon: self.icon,
                connection: self.connection.clone(),
                remember_password: false,
                backup_directory: self.backup_directory.clone(),
                interval_days: self.interval_days,
            },
            None,
            &[],
        )?;
        check_metadata(&fields)?;
        Ok(fields)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn round_trips_without_credentials_and_skips_duplicate_names() {
        let fields: ProjectFields = serde_json::from_value(json!({
            "name": "Каталог", "description": "Тестовий", "provider": "postgresql",
            "color": "violet", "icon": "database",
            "connection": { "host": "example.invalid", "port": 5432, "database": "demo",
                "username": "qa", "caFile": "" },
            "rememberPassword": true, "backupDirectory": "D:\\Fixture", "intervalDays": 7
        }))
        .unwrap();
        let existing = Project {
            id: Uuid::new_v4(),
            fields,
        };
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("workspace.backup-planner.json");
        let config = Configuration::snapshot(
            std::slice::from_ref(&existing),
            Preferences::default(),
            BackupSettings::default(),
        )
        .unwrap();
        config.write(&path).unwrap();
        assert!(config.write(&path).is_err());
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.to_lowercase().contains("password"));
        let decoded = Configuration::read(&path).unwrap();
        assert!(decoded
            .projects_for(std::slice::from_ref(&existing))
            .unwrap()
            .is_empty());
        let imported = decoded.projects_for(&[]).unwrap();
        assert_ne!(imported[0].id, existing.id);
        assert!(!imported[0].fields.remember_password);
        std::fs::write(&path, raw.replace("\"version\": 1", "\"version\": 2")).unwrap();
        assert!(Configuration::read(&path).is_err());
        std::fs::write(
            &path,
            raw.replace(
                "\"intervalDays\": 7",
                "\"intervalDays\": 7, \"password\": \"fixture\"",
            ),
        )
        .unwrap();
        assert!(Configuration::read(&path).is_err());
    }
}
