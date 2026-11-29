use std::collections::HashSet;
use std::ffi::OsString;
use std::path::Path;
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;
use zeroize::{Zeroize, Zeroizing};

use super::model::{Connection, Failure, Level, Result, Secret};
use super::windows::ProcessJob;

pub type Logger<'a> = &'a (dyn Fn(Level, &'static str) + Send + Sync);

pub fn command(executable: &Path) -> Command {
    let mut command = Command::new(executable);
    let bin = executable.parent().expect("absolute PostgreSQL utility");
    command
        .current_dir(bin)
        .env_clear()
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW);
    for name in ["SystemRoot", "WINDIR", "SystemDrive", "TEMP", "TMP"] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    let windows = std::env::var_os("SystemRoot").unwrap_or_else(|| OsString::from(r"C:\Windows"));
    let system = Path::new(&windows).join("System32");
    if let Ok(path) = std::env::join_paths([bin, system.as_path()]) {
        command.env("PATH", path);
    }
    command
        .env("LC_ALL", "C")
        .env("LANG", "C")
        .env("PG_COLOR", "never");
    command
}

pub fn connect(command: &mut Command, connection: &Connection, password: &Secret, ca: &Path) {
    command
        .env("PGHOST", &connection.host)
        .env("PGPORT", connection.port.to_string())
        .env("PGDATABASE", &connection.database)
        .env("PGUSER", &connection.username)
        .env("PGPASSWORD", password.expose())
        .env("PGSSLMODE", "verify-full")
        .env("PGSSLROOTCERT", ca)
        .env("PGGSSENCMODE", "disable")
        .env("PGSSLCERTMODE", "disable")
        .env("PGCONNECT_TIMEOUT", "30")
        .env("PGCLIENTENCODING", "UTF8");
}

#[derive(Clone, Copy, Debug, Hash, PartialEq, Eq)]
enum Message {
    Authentication,
    Dns,
    Network,
    Server,
    Tls,
    Permission,
    Version,
    Space,
    Warning,
    Reading,
    Data,
    Objects,
}

impl Message {
    fn failure(self) -> Option<Failure> {
        let (code, text) = match self {
            Self::Authentication => ("authentication", "PostgreSQL відхилив облікові дані. Перевірте користувача та пароль."),
            Self::Dns => ("dns", "DNS не зміг знайти адресу PostgreSQL. Перевірте адресу сервера та мережу."),
            Self::Network => ("network", "Мережа недоступна. Перевірте підключення до мережі або інтернету."),
            Self::Server => ("server", "Сервер PostgreSQL недоступний. Перевірте адресу, порт і доступність сервера."),
            Self::Tls => ("tls", "Не вдалося перевірити TLS-сертифікат або ім’я сервера. Перевірте адресу та довірений CA."),
            Self::Permission => ("permissions", "Користувачу бракує прав на повний бекап. Перевірте права на схеми, таблиці й послідовності."),
            Self::Version => ("version", "Версія pg_dump несумісна з версією сервера PostgreSQL."),
            Self::Space => ("diskSpace", "На диску недостатньо місця для резервної копії."),
            _ => return None,
        };
        Some(Failure::new(code, text))
    }

    fn log(self, say: Logger<'_>) {
        match self {
            Self::Reading => say(Level::Info, "pg_dump читає каталог і структуру бази."),
            Self::Data => say(Level::Info, "pg_dump записує дані до архіву."),
            Self::Objects => say(Level::Info, "pg_dump обробляє додаткові об’єкти бази."),
            Self::Warning => say(
                Level::Warning,
                "Утиліта PostgreSQL повідомила про попередження. Перевірте деталі запуску.",
            ),
            _ => {}
        }
    }
}

fn classify(line: &[u8]) -> Option<Message> {
    let mut text = Zeroizing::new(line.to_vec());
    text.make_ascii_lowercase();
    let has = |needle: &[u8]| text.windows(needle.len()).any(|bytes| bytes == needle);
    if has(b"password authentication failed")
        || has(b"no password supplied")
        || has(b"authentication failed")
        || has(b"role ") && has(b"does not exist")
    {
        Some(Message::Authentication)
    } else if has(b"could not translate host name") || has(b"name or service not known") {
        Some(Message::Dns)
    } else if has(b"network is unreachable") || has(b"network is down") || has(b"no route to host")
    {
        Some(Message::Network)
    } else if has(b"ssl") || has(b"tls") || has(b"certificate") {
        Some(Message::Tls)
    } else if has(b"permission denied") || has(b"must be owner") || has(b"row-level security") {
        Some(Message::Permission)
    } else if has(b"server version mismatch") || has(b"unsupported server version") {
        Some(Message::Version)
    } else if has(b"no space left") || has(b"disk full") || has(b"not enough space") {
        Some(Message::Space)
    } else if has(b"connection refused")
        || has(b"timeout expired")
        || has(b"could not connect")
        || has(b"server closed the connection")
        || has(b"connection timed out")
    {
        Some(Message::Server)
    } else if has(b": warning:") || text.starts_with(b"warning:") {
        Some(Message::Warning)
    } else if has(b"pg_dump: reading ") {
        Some(Message::Reading)
    } else if has(b"pg_dump: dumping contents") || has(b"pg_dump: dumping data") {
        Some(Message::Data)
    } else if has(b"pg_dump: saving ") || has(b"pg_dump: dumping database") {
        Some(Message::Objects)
    } else {
        None
    }
}

pub struct Output {
    pub status: ExitStatus,
    pub small_stdout: Zeroizing<Vec<u8>>,
    messages: HashSet<Message>,
}

impl Output {
    pub fn warning(&self) -> bool {
        self.messages.contains(&Message::Warning)
    }

    pub fn require_success(&self, fallback: Failure) -> Result<()> {
        if self.status.success() {
            return Ok(());
        }
        let diagnosis = [
            Message::Authentication,
            Message::Dns,
            Message::Network,
            Message::Tls,
            Message::Permission,
            Message::Version,
            Message::Space,
            Message::Server,
        ]
        .into_iter()
        .filter(|kind| self.messages.contains(kind))
        .find_map(Message::failure);
        Err(diagnosis.unwrap_or(fallback).with_exit(self.status.code()))
    }
}

async fn read_small(pipe: Option<impl AsyncRead + Unpin>) -> std::io::Result<Zeroizing<Vec<u8>>> {
    let mut response = Zeroizing::new(Vec::new());
    let Some(mut pipe) = pipe else {
        return Ok(response);
    };
    let mut bytes = Zeroizing::new([0; 4096]);
    loop {
        let count = pipe.read(&mut *bytes).await?;
        if count == 0 {
            break;
        }
        let take = count.min(512usize.saturating_sub(response.len()));
        response.extend_from_slice(&bytes[..take]);
        bytes[..count].zeroize();
    }
    Ok(response)
}

async fn read_messages(
    mut pipe: impl AsyncRead + Unpin,
    say: Logger<'_>,
) -> std::io::Result<HashSet<Message>> {
    let mut messages = HashSet::new();
    let mut buffer = Zeroizing::new([0; 4096]);
    let mut line = Zeroizing::new(Vec::with_capacity(2048));
    fn flush(line: &mut Vec<u8>, messages: &mut HashSet<Message>, say: Logger<'_>) {
        if let Some(message) = classify(line) {
            if messages.insert(message) {
                message.log(say);
            }
        }
        line.as_mut_slice().zeroize();
        line.clear();
    }
    loop {
        let count = pipe.read(&mut *buffer).await?;
        if count == 0 {
            break;
        }
        for byte in &buffer[..count] {
            if *byte == b'\n' {
                flush(&mut line, &mut messages, say);
            } else if line.len() < 2048 {
                line.push(*byte);
            }
        }
        buffer[..count].zeroize();
    }
    if !line.is_empty() {
        flush(&mut line, &mut messages, say);
    }
    Ok(messages)
}

async fn sleep_timeout(timeout: Option<Duration>) {
    match timeout {
        Some(delay) => tokio::time::sleep(delay).await,
        None => std::future::pending().await,
    }
}

pub async fn execute(
    mut command: Command,
    cancel: &CancellationToken,
    timeout: Option<Duration>,
    say: Logger<'_>,
) -> Result<Output> {
    if cancel.is_cancelled() {
        return Err(Failure::cancelled());
    }
    let guarded = || {
        Failure::new(
            "processGuard",
            "Не вдалося ізолювати процес PostgreSQL для безпечного скасування.",
        )
    };
    let job = ProcessJob::new().map_err(|_| guarded())?;
    let mut child = command.spawn().map_err(|_| {
        Failure::new(
            "process",
            "Не вдалося запустити утиліту PostgreSQL. Перевірте її встановлення.",
        )
    })?;
    // Drop the parent command and its private environment as soon as CreateProcess returns.
    drop(command);
    let attached = child
        .raw_handle()
        .is_some_and(|handle| job.attach(handle).is_ok());
    if !attached && !child.try_wait().is_ok_and(|status| status.is_some()) {
        let _ = child.kill().await;
        return Err(guarded());
    }
    let stdout = child.stdout.take();
    let stderr = child.stderr.take().expect("postgres stderr is piped");
    let result = tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(Failure::cancelled()),
        _ = sleep_timeout(timeout) => Err(Failure::new("serverTimeout", "Вичерпано час очікування відповіді PostgreSQL.")),
        result = async { tokio::try_join!(child.wait(), read_small(stdout), read_messages(stderr, say)) } =>
            result.map(|(status, small_stdout, messages)| Output { status, small_stdout, messages })
                .map_err(|_| Failure::new("processIo", "Не вдалося прочитати результат утиліти PostgreSQL.")),
    };
    if result.is_err() {
        drop(job);
        let _ = child.kill().await;
        let _ = child.wait().await;
    }
    result
}

pub fn quiet(_: Level, _: &'static str) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_forwards_native_diagnostics_or_secret_arguments() {
        let fake = b"psql: error: password authentication failed for 'postgres://qa:not-a-real-secret@localhost/test'";
        assert_eq!(classify(fake), Some(Message::Authentication));
        assert_eq!(
            classify(b"arbitrary table data with not-a-real-secret"),
            None
        );
        let failure = Message::Authentication.failure().unwrap();
        assert!(!failure.message.contains("not-a-real-secret"));
        let mut command = command(Path::new(r"C:\Program Files\PostgreSQL\bin\psql.exe"));
        let data = Connection {
            host: "localhost".into(),
            port: 5432,
            database: "weird=database".into(),
            username: "qa+= account".into(),
            ca_file: String::new(),
        };
        connect(
            &mut command,
            &data,
            &Secret::new("!@:%\\' +".into()),
            Path::new(r"D:\Тест CA\root.pem"),
        );
        assert_eq!(command.as_std().get_args().count(), 0);
        let env: std::collections::HashMap<_, _> = command.as_std().get_envs().collect();
        assert_eq!(
            env[std::ffi::OsStr::new("PGDATABASE")],
            Some(std::ffi::OsStr::new("weird=database"))
        );
        assert_eq!(
            env[std::ffi::OsStr::new("PGSSLMODE")],
            Some(std::ffi::OsStr::new("verify-full"))
        );
    }
}
