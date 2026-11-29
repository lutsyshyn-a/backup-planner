use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use tokio_util::sync::CancellationToken;

use super::archive::canonical_directory;
use super::model::{Failure, Result};
use super::process::{command, execute, quiet};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolInfo {
    pub directory: String,
    pub dump_version: String,
    pub restore_version: String,
    pub psql_version: String,
    #[serde(skip)]
    major: u32,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolScan {
    pub candidates: Vec<ToolInfo>,
    pub selected: Option<ToolInfo>,
    pub issue: Option<String>,
}

const NAMES: [&str; 3] = ["pg_dump", "pg_restore", "psql"];

impl ToolInfo {
    pub fn dump(&self) -> PathBuf {
        self.executable(NAMES[0])
    }
    pub fn restore(&self) -> PathBuf {
        self.executable(NAMES[1])
    }
    pub fn psql(&self) -> PathBuf {
        self.executable(NAMES[2])
    }

    fn executable(&self, name: &str) -> PathBuf {
        Path::new(&self.directory).join(format!("{name}.exe"))
    }

    pub fn require_compatible(&self, server: u32) -> Result<()> {
        let server_major = if server >= 100_000 {
            server / 10_000 * 100
        } else {
            server / 100
        };
        if self.major < server_major {
            return Err(Failure::new(
                "version",
                format!(
                    "pg_dump {} старіший за сервер PostgreSQL {}. Виберіть новіший комплект.",
                    self.dump_version,
                    formatted_server(server)
                ),
            ));
        }
        Ok(())
    }
}

pub fn formatted_server(server: u32) -> String {
    if server >= 100_000 {
        format!("{}.{}", server / 10_000, server % 10_000)
    } else {
        format!(
            "{}.{}.{}",
            server / 10_000,
            (server / 100) % 100,
            server % 100
        )
    }
}

pub fn unavailable() -> Failure {
    Failure::new("tools", "Потрібні pg_dump.exe, pg_restore.exe та psql.exe з одного комплекту. Перевірте розділ «Утиліти PostgreSQL».")
}

fn auto_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(path) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&path).filter(|path| path.is_absolute()));
    }
    let standard = [
        std::env::var_os("ProgramW6432"),
        std::env::var_os("ProgramFiles"),
        std::env::var_os("ProgramFiles(x86)"),
        Some(r"C:\Program Files".into()),
    ];
    for folder in standard.into_iter().flatten() {
        if let Ok(children) = std::fs::read_dir(Path::new(&folder).join("PostgreSQL")) {
            paths.extend(children.flatten().map(|entry| entry.path().join("bin")));
        }
    }
    paths
}

fn canonical_candidate(directory: &Path) -> Option<PathBuf> {
    let folder = canonical_directory(directory.to_str()?).ok()?;
    NAMES
        .into_iter()
        .all(|name| {
            let file = folder.join(format!("{name}.exe"));
            file.is_file() && dunce::canonicalize(&file).is_ok_and(|resolved| resolved == file)
        })
        .then_some(folder)
}

fn parse_version(tool: &str, line: &[u8]) -> Option<(String, u32)> {
    let version = std::str::from_utf8(line)
        .ok()?
        .trim()
        .strip_prefix(&format!("{tool} (PostgreSQL) "))?
        .split_whitespace()
        .next()?;
    if version.len() > 24
        || !version
            .bytes()
            .all(|byte| byte.is_ascii_digit() || byte == b'.')
    {
        return None;
    }
    let mut parts = version.split('.').map(str::parse::<u32>);
    let first = parts.next()?.ok()?;
    if !(9..=99).contains(&first) {
        return None;
    }
    let second = parts.next().transpose().ok()?.unwrap_or(0);
    for part in parts {
        part.ok()?;
    }
    Some((
        version.to_owned(),
        first * 100 + if first < 10 { second } else { 0 },
    ))
}

pub async fn probe(directory: &Path, cancel: &CancellationToken) -> Result<ToolInfo> {
    let folder = canonical_candidate(directory).ok_or_else(unavailable)?;
    let mut versions = Vec::new();
    for name in NAMES {
        let mut cmd = command(&folder.join(format!("{name}.exe")));
        cmd.arg("--version").stdout(Stdio::piped());
        let output = execute(cmd, cancel, Some(Duration::from_secs(6)), &quiet).await?;
        output.require_success(unavailable())?;
        versions.push(parse_version(name, &output.small_stdout).ok_or_else(unavailable)?);
    }
    let [(dump_version, major), (restore_version, restore), (psql_version, psql)] =
        versions.as_slice()
    else {
        unreachable!()
    };
    if *major != *restore || *major != *psql {
        return Err(Failure::new(
            "toolsMismatch",
            "Виберіть pg_dump, pg_restore та psql однієї major-версії з одного комплекту.",
        ));
    }
    Ok(ToolInfo {
        directory: folder.to_string_lossy().into_owned(),
        dump_version: dump_version.clone(),
        restore_version: restore_version.clone(),
        psql_version: psql_version.clone(),
        major: *major,
    })
}

pub async fn discover(manual: &str, cancel: &CancellationToken) -> ToolScan {
    let paths = tokio::task::spawn_blocking(auto_paths)
        .await
        .unwrap_or_default();
    let mut found = Vec::new();
    let mut seen = HashSet::new();
    for directory in paths {
        if cancel.is_cancelled() {
            break;
        }
        let Some(directory) = canonical_candidate(&directory) else {
            continue;
        };
        if seen.insert(directory.to_string_lossy().to_lowercase()) {
            if let Ok(tool) = probe(&directory, cancel).await {
                found.push(tool);
            }
        }
    }
    found.sort_by_key(|tool| std::cmp::Reverse((tool.major, numeric_version(&tool.dump_version))));
    let selected = if manual.is_empty() {
        found.first().cloned().ok_or_else(unavailable)
    } else {
        probe(Path::new(manual), cancel).await
    };
    match selected {
        Ok(tool) => {
            if !found
                .iter()
                .any(|candidate| candidate.directory.eq_ignore_ascii_case(&tool.directory))
            {
                found.push(tool.clone());
            }
            ToolScan {
                candidates: found,
                selected: Some(tool),
                issue: None,
            }
        }
        Err(error) => ToolScan {
            candidates: found,
            selected: None,
            issue: Some(error.message),
        },
    }
}

fn numeric_version(version: &str) -> Vec<u32> {
    version
        .split('.')
        .map(|number| number.parse().unwrap_or_default())
        .collect()
}

pub async fn resolve(
    manual: &str,
    last_scan: Option<ToolInfo>,
    cancel: &CancellationToken,
) -> Result<ToolInfo> {
    if !manual.is_empty() {
        return probe(Path::new(manual), cancel).await;
    }
    if let Some(tool) = last_scan {
        if let Ok(tool) = probe(Path::new(&tool.directory), cancel).await {
            return Ok(tool);
        }
    }
    discover("", cancel).await.selected.ok_or_else(|| {
        if cancel.is_cancelled() {
            Failure::cancelled()
        } else {
            unavailable()
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_utility_and_server_majors_without_pinning_release() {
        assert_eq!(
            parse_version("pg_dump", b"pg_dump (PostgreSQL) 18.7\r\n")
                .unwrap()
                .1,
            1800
        );
        assert_eq!(
            parse_version("pg_dump", b"pg_dump (PostgreSQL) 9.6.24\n")
                .unwrap()
                .1,
            906
        );
        assert!(parse_version("pg_dump", b"psql (PostgreSQL) 18.7").is_none());
        let info = ToolInfo {
            directory: "sample".into(),
            dump_version: "17.9".into(),
            restore_version: "17.9".into(),
            psql_version: "17.9".into(),
            major: 1700,
        };
        assert!(info.require_compatible(160005).is_ok());
        assert!(info.require_compatible(180007).is_err());
    }
}
