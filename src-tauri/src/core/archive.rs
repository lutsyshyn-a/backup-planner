use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf, Prefix};

use chrono::{DateTime, Local};
use serde::Serialize;
use uuid::Uuid;

use super::model::{Archive, Availability, Failure, FileIdentity, Result, Verification};
use super::windows;

pub fn validate_path(value: &str) -> Result<&Path> {
    let path = Path::new(value);
    let bad = || {
        Failure::new(
            "directory",
            "Виберіть абсолютний шлях до папки або файла на диску Windows.",
        )
    };
    let mut components = path.components();
    let drive = matches!(components.next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)));
    if !drive || !path.is_absolute() || value.encode_utf16().count() > 32_000 {
        return Err(bad());
    }
    for part in components {
        match part {
            Component::RootDir => {}
            Component::Normal(name) => {
                let name = name.to_str().ok_or_else(bad)?;
                if name.ends_with([' ', '.'])
                    || reserved(name)
                    || name.contains(['<', '>', ':', '"', '/', '\\', '|', '?', '*'])
                    || name.chars().any(char::is_control)
                {
                    return Err(bad());
                }
            }
            _ => return Err(bad()),
        }
    }
    Ok(path)
}

fn reserved(name: &str) -> bool {
    let base = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    matches!(
        base.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
    ) || ["COM", "LPT"].iter().any(|prefix| {
        base.strip_prefix(prefix).is_some_and(|suffix| {
            matches!(
                suffix,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    })
}

pub fn safe_name(name: &str) -> String {
    let mut result = String::new();
    for character in name.chars().flat_map(char::to_lowercase) {
        if result.encode_utf16().count() + character.len_utf16() > 72 {
            break;
        }
        if character.is_alphanumeric() || character == '-' {
            result.push(character);
        } else if !result.ends_with('_') && !result.is_empty() {
            result.push('_');
        }
    }
    let result = result.trim_matches(['_', '-']);
    if result.is_empty() {
        "backup".to_owned()
    } else if reserved(result) {
        format!("backup_{result}")
    } else {
        result.to_owned()
    }
}

pub fn suggested_directory(root: &str, name: &str) -> Result<String> {
    Ok(validate_path(root)?
        .join(safe_name(name))
        .to_string_lossy()
        .into_owned())
}

pub fn canonical_directory(path: &str) -> Result<PathBuf> {
    let path = validate_path(path)?;
    let directory = dunce::canonicalize(path).map_err(|error| directory_error(path, &error))?;
    validate_path(directory.to_str().ok_or_else(unavailable)?)?;
    if !directory.is_dir() {
        return Err(unavailable());
    }
    Ok(directory)
}

fn unavailable() -> Failure {
    Failure::new(
        "directoryUnavailable",
        "Папка недоступна. Перевірте шлях, підключення диска та права доступу.",
    )
}

fn directory_error(path: &Path, error: &io::Error) -> Failure {
    let drive = path.ancestors().last();
    if error.kind() == io::ErrorKind::NotFound && drive.is_some_and(Path::is_dir) {
        Failure::new("directoryMissing", "Папку ще не створено.")
    } else {
        unavailable()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryInfo {
    pub free_bytes: u64,
}

pub fn check_directory(value: &str, create: bool) -> Result<DirectoryInfo> {
    let path = validate_path(value)?;
    if create {
        fs::create_dir_all(path).map_err(|error| directory_error(path, &error))?;
    }
    let directory = canonical_directory(value)?;
    directory_info(&directory)
}

pub fn directory_info(directory: &Path) -> Result<DirectoryInfo> {
    let probe = tempfile::Builder::new()
        .prefix(".backup-planner-probe-")
        .tempfile_in(directory)
        .map_err(|error| {
            if error.kind() == io::ErrorKind::StorageFull {
                space_failure()
            } else {
                Failure::new(
                    "directoryWrite",
                    "Немає дозволу на запис у папку резервних копій.",
                )
            }
        })?;
    probe.close().map_err(|_| unavailable())?;
    let free_bytes = windows::free_space(directory).map_err(|_| unavailable())?;
    Ok(DirectoryInfo { free_bytes })
}

pub fn space_failure() -> Failure {
    Failure::new(
        "diskSpace",
        "На диску недостатньо вільного місця для резервної копії.",
    )
}

fn temp_path(directory: &Path, id: Uuid) -> PathBuf {
    directory.join(format!(".backup-planner-{id}.partial"))
}

pub struct PartialArchive {
    path: PathBuf,
    pub identity: FileIdentity,
    file: Option<File>,
}

impl PartialArchive {
    pub fn reserve(directory: &Path, id: Uuid) -> Result<Self> {
        let path = temp_path(directory, id);
        let file = OpenOptions::new()
            .create_new(true)
            .read(true)
            .write(true)
            .open(&path)
            .map_err(|error| {
                if error.kind() == io::ErrorKind::StorageFull {
                    space_failure()
                } else {
                    Failure::new(
                        "archiveCreate",
                        "Не вдалося створити унікальний тимчасовий архів.",
                    )
                }
            })?;
        let identity = windows::identity(&file).map_err(|_| {
            Failure::new(
                "archiveCreate",
                "Не вдалося визначити ідентифікатор тимчасового архіву.",
            )
        })?;
        Ok(Self {
            path,
            identity,
            file: Some(file),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn writer(&self) -> Result<File> {
        self.file
            .as_ref()
            .expect("archive reserved")
            .try_clone()
            .map_err(|_| Failure::new("archiveCreate", "Не вдалося відкрити архів для запису."))
    }

    pub fn check_header(&mut self) -> Result<u64> {
        let check = || {
            Failure::new(
                "archiveHeader",
                "Створений файл порожній або має некоректний заголовок PostgreSQL.",
            )
        };
        let file = self.file.as_mut().expect("archive reserved");
        file.sync_all().map_err(|error| {
            if error.kind() == io::ErrorKind::StorageFull {
                space_failure()
            } else {
                check()
            }
        })?;
        let mut header = [0; 5];
        file.seek(SeekFrom::Start(0))
            .and_then(|_| file.read_exact(&mut header))
            .map_err(|_| check())?;
        if &header != b"PGDMP" {
            return Err(check());
        }
        Ok(file.metadata().map_err(|_| check())?.len())
    }

    pub fn publish(
        mut self,
        project_name: &str,
        time: DateTime<Local>,
        size_bytes: u64,
        verification: Verification,
    ) -> Result<Archive> {
        drop(self.file.take());
        let folder = self.path.parent().expect("archive has a parent");
        let prefix = format!(
            "{}_{}",
            safe_name(project_name),
            time.format("%Y-%m-%d_%H-%M-%S")
        );
        for index in 1..=1000 {
            let name = if index == 1 {
                format!("{prefix}.dump")
            } else {
                format!("{prefix}_{index}.dump")
            };
            let final_path = folder.join(&name);
            match windows::move_new(&self.path, &final_path) {
                Ok(()) => {
                    self.path.clear();
                    return Ok(Archive {
                        name,
                        path: final_path.to_string_lossy().into_owned(),
                        size_bytes,
                        verification,
                    });
                }
                Err(error)
                    if error.kind() == io::ErrorKind::AlreadyExists || final_path.exists() => {}
                Err(_) => break,
            }
        }
        Err(Failure::new(
            "archivePublish",
            "Перевірений архів не вдалося перейменувати у фінальний файл.",
        ))
    }
}

impl Drop for PartialArchive {
    fn drop(&mut self) {
        drop(self.file.take());
        if !self.path.as_os_str().is_empty() {
            let _ = windows::remove_owned(&self.path, self.identity);
        }
    }
}

pub fn recover_partial(directory: &str, id: Uuid, identity: FileIdentity) -> io::Result<()> {
    let directory = validate_path(directory)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "invalid recovery directory"))?;
    windows::remove_owned(&temp_path(directory, id), identity)
}

pub fn availability(archive: &Archive) -> Availability {
    let path = Path::new(&archive.path);
    match fs::metadata(path) {
        Ok(metadata) if metadata.is_file() && metadata.len() == archive.size_bytes => {
            Availability::Available
        }
        Ok(_) => Availability::Missing,
        Err(error)
            if error.kind() == io::ErrorKind::NotFound
                && path.ancestors().last().is_some_and(Path::is_dir) =>
        {
            Availability::Missing
        }
        Err(_) => Availability::Unavailable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn windows_paths_and_names_are_safe() {
        for path in [r"D:\Копії команди\Дані", r"\\?\D:\Копії команди", r"D:\"]
        {
            assert!(validate_path(path).is_ok());
        }
        for path in [
            r"..\temp",
            r"D:backup",
            r"D:\backup\..\outside",
            r"D:\aux\item",
            r"D:\backup:stream",
            r"\\.\PhysicalDrive0",
        ] {
            assert!(validate_path(path).is_err());
        }
        assert_eq!(safe_name("Мій проєкт: #1"), "мій_проєкт_1");
        assert_eq!(safe_name("NUL"), "backup_nul");
        assert_eq!(safe_name(" ... "), "backup");
    }

    #[test]
    fn archives_never_replace_existing_files_and_clean_only_owned_partials() {
        let folder = tempfile::tempdir().unwrap();
        let time = Local::now();
        let final_path = folder
            .path()
            .join(format!("база_{}.dump", time.format("%Y-%m-%d_%H-%M-%S")));
        fs::write(&final_path, b"existing").unwrap();
        let id = Uuid::new_v4();
        let mut partial = PartialArchive::reserve(folder.path(), id).unwrap();
        assert!(PartialArchive::reserve(folder.path(), id).is_err());
        partial.writer().unwrap().write_all(b"PGDMP test").unwrap();
        let size = partial.check_header().unwrap();
        let result = partial
            .publish("База", time, size, Verification::Catalog)
            .unwrap();
        assert!(result.name.ends_with("_2.dump"));
        assert_eq!(fs::read(final_path).unwrap(), b"existing");
        let partial = PartialArchive::reserve(folder.path(), id).unwrap();
        let path = partial.path().to_owned();
        drop(partial);
        assert!(!path.exists());
    }
}
