use std::fs::File;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use chrono::Local;
use serde::Serialize;
use tempfile::NamedTempFile;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::archive::{
    canonical_directory, directory_info, space_failure, validate_path, PartialArchive,
};
use super::connection::{require_direct, validate_connection};
use super::model::{
    Archive, BackupSettings, Connection, Failure, FileIdentity, Level, Project, Provider, Result,
    Secret, Stage, Verification,
};
use super::process::{command, connect, execute, Logger};
use super::tools::{self, ToolInfo};
use super::windows;

pub struct Prepared {
    pub directory: PathBuf,
    pub tools: ToolInfo,
}

pub async fn prepare(
    project: &Project,
    settings: &BackupSettings,
    last_tools: Option<ToolInfo>,
    cancel: &CancellationToken,
) -> Result<Prepared> {
    let tools = tools::resolve(&settings.tool_directory, last_tools, cancel).await?;
    let directory = project.fields.backup_directory.clone();
    let directory = tokio::task::spawn_blocking(move || {
        let folder = canonical_directory(&directory)?;
        let info = directory_info(&folder)?;
        if info.free_bytes == 0 {
            return Err(space_failure());
        }
        Ok(folder)
    })
    .await
    .map_err(|_| {
        Failure::new(
            "directoryUnavailable",
            "Не вдалося перевірити папку резервних копій.",
        )
    })??;
    if cancel.is_cancelled() {
        return Err(Failure::cancelled());
    }
    Ok(Prepared { directory, tools })
}

enum Trust {
    File(PathBuf),
    System(NamedTempFile),
}

impl Trust {
    fn path(&self) -> &Path {
        match self {
            Self::File(path) => path,
            Self::System(bundle) => bundle.path(),
        }
    }
}

async fn trust(connection: &Connection, directory: &Path) -> Result<Trust> {
    let configured = connection.ca_file.clone();
    let work = directory.to_owned();
    tokio::task::spawn_blocking(move || {
        if configured.is_empty() {
            return windows::trust_bundle(&work).map(Trust::System);
        }
        let ca = || {
            Failure::new(
                "tlsCa",
                "Файл CA-сертифіката недоступний. Виберіть довірений CA у форматі PEM.",
            )
        };
        let canonical = dunce::canonicalize(validate_path(&configured)?).map_err(|_| ca())?;
        validate_path(canonical.to_str().ok_or_else(ca)?)?;
        if !canonical.is_file() {
            return Err(ca());
        }
        Ok(Trust::File(canonical))
    })
    .await
    .map_err(|_| Failure::new("tlsCa", "Не вдалося підготувати CA для перевірки TLS."))?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionReport {
    pub server_version: String,
    pub dump_version: String,
}

pub struct DatabaseTarget<'a> {
    pub connection: &'a Connection,
    pub provider: Provider,
    pub directory: &'a Path,
    pub tools: &'a ToolInfo,
}

impl DatabaseTarget<'_> {
    async fn server_version(
        &self,
        trust: &Trust,
        password: &Secret,
        cancel: &CancellationToken,
        say: Logger<'_>,
    ) -> Result<u32> {
        require_direct(self.provider, self.connection)?;
        password.validate()?;
        for attempt in 0..2 {
            let mut cmd = command(&self.tools.psql());
            cmd.args([
                "--no-password",
                "--no-psqlrc",
                "--quiet",
                "--tuples-only",
                "--no-align",
                "--set=ON_ERROR_STOP=1",
                "--command=SHOW server_version_num",
            ])
            .stdout(Stdio::piped());
            connect(&mut cmd, self.connection, password, trust.path());
            let result = execute(cmd, cancel, Some(Duration::from_secs(38)), say).await.and_then(|output| {
                output.require_success(Failure::new("connection", "Не вдалося підключитися до PostgreSQL. Перевірте параметри та доступ до бази."))?;
                std::str::from_utf8(&output.small_stdout).ok().and_then(|line| line.trim().parse::<u32>().ok())
                    .filter(|version| (90_200..1_000_000).contains(version))
                    .ok_or_else(|| Failure::new("serverVersion", "Не вдалося прочитати версію сервера PostgreSQL."))
            });
            match result {
                Err(error)
                    if attempt == 0
                        && self.provider == Provider::Neon
                        && matches!(error.code, "server" | "serverTimeout") =>
                {
                    say(
                        Level::Info,
                        "Очікуємо пробудження Neon і повторюємо підключення.",
                    );
                    tokio::select! {
                        _ = cancel.cancelled() => return Err(Failure::cancelled()),
                        _ = tokio::time::sleep(Duration::from_secs(2)) => {}
                    }
                }
                result => {
                    let server = result?;
                    self.tools.require_compatible(server)?;
                    return Ok(server);
                }
            }
        }
        unreachable!("a connection probe returns after two attempts");
    }

    pub async fn check(
        &self,
        password: &Secret,
        cancel: &CancellationToken,
    ) -> Result<ConnectionReport> {
        let validated = validate_connection(self.connection.clone())?;
        let ca = trust(&validated, self.directory).await?;
        let server = self
            .server_version(&ca, password, cancel, &super::process::quiet)
            .await?;
        Ok(ConnectionReport {
            server_version: tools::formatted_server(server),
            dump_version: self.tools.dump_version.clone(),
        })
    }
}

pub enum Progress<'a> {
    Stage(Stage),
    DumpVersion(&'a str),
    ServerVersion(&'a str),
    Partial(&'a Path, FileIdentity),
    Log(Level, &'static str),
}

pub struct Backup<'a> {
    pub id: Uuid,
    pub project: &'a Project,
    pub prepared: &'a Prepared,
    pub settings: &'a BackupSettings,
    pub state_directory: &'a Path,
}

pub struct Complete {
    pub archive: Archive,
    pub warning: bool,
}

impl Backup<'_> {
    pub async fn run(
        &self,
        password: Secret,
        cancel: &CancellationToken,
        progress: &(dyn Fn(Progress<'_>) -> Result<()> + Send + Sync),
    ) -> Result<Complete> {
        let say = |level, text| {
            let _ = progress(Progress::Log(level, text));
        };
        progress(Progress::DumpVersion(&self.prepared.tools.dump_version))?;
        progress(Progress::Stage(Stage::Connecting))?;
        let target = DatabaseTarget {
            connection: &self.project.fields.connection,
            provider: self.project.fields.provider,
            directory: self.state_directory,
            tools: &self.prepared.tools,
        };
        let trust = trust(target.connection, target.directory).await?;
        let server = target
            .server_version(&trust, &password, cancel, &say)
            .await?;
        progress(Progress::ServerVersion(&tools::formatted_server(server)))?;
        if cancel.is_cancelled() {
            return Err(Failure::cancelled());
        }

        let mut partial = PartialArchive::reserve(&self.prepared.directory, self.id)?;
        progress(Progress::Partial(
            &self.prepared.directory,
            partial.identity,
        ))?;
        progress(Progress::Stage(Stage::Dumping))?;
        let mut cmd = command(&target.tools.dump());
        cmd.args([
            "--format=custom",
            "--compress=6",
            "--verbose",
            "--no-password",
            "--lock-wait-timeout=30s",
        ])
        .stdout(Stdio::from(partial.writer()?));
        connect(&mut cmd, target.connection, &password, trust.path());
        drop(password);
        let dump = execute(cmd, cancel, None, &say).await?;
        dump.require_success(Failure::new(
            "dump",
            "Не вдалося створити повну резервну копію PostgreSQL.",
        ))?;
        drop(trust);

        progress(Progress::Stage(Stage::Verifying))?;
        let size = partial.check_header()?;
        let verification = if self.settings.full_verification {
            Verification::Full
        } else {
            Verification::Catalog
        };
        verify(
            &self.prepared.tools,
            partial.path(),
            verification,
            cancel,
            &say,
        )
        .await?;
        progress(Progress::Stage(Stage::Finalizing))?;
        let archive =
            partial.publish(&self.project.fields.name, Local::now(), size, verification)?;
        Ok(Complete {
            archive,
            warning: dump.warning(),
        })
    }
}

pub async fn verify(
    tool: &ToolInfo,
    path: &Path,
    level: Verification,
    cancel: &CancellationToken,
    say: Logger<'_>,
) -> Result<()> {
    let invalid = || {
        Failure::new(
            "verification",
            "pg_restore не зміг прочитати створений архів.",
        )
    };
    for args in [
        Some(&["--list"][..]),
        (level == Verification::Full).then_some(&["--file=-", "--exit-on-error"][..]),
    ]
    .into_iter()
    .flatten()
    {
        let input = File::open(path).map_err(|_| invalid())?;
        let mut cmd = command(&tool.restore());
        // The custom archive is read from stdin. SQL/catalog output goes to Windows NUL.
        // No connection, file-path argument or credentials reach pg_restore.
        cmd.args(args)
            .stdin(Stdio::from(input))
            .stdout(Stdio::null());
        let result = execute(cmd, cancel, None, say).await?;
        if !result.status.success() {
            return Err(invalid().with_exit(result.status.code()));
        }
    }
    Ok(())
}
