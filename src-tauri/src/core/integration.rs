use std::fs;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use tempfile::TempDir;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use super::engine;
use super::model::*;
use super::planner::Planner;
use super::process::{command, connect, execute, quiet};
use super::store::Store;
use super::tools::{self, ToolInfo};
use super::windows::{ProcessJob, Vault};

struct Cluster {
    job: ProcessJob,
    process: tokio::process::Child,
    root: TempDir,
    tools: ToolInfo,
    connection: Connection,
    password: Secret,
}

impl Cluster {
    async fn launch() -> Self {
        let bin = std::env::var_os("BACKUP_PLANNER_PG_BIN").map_or_else(
            || PathBuf::from(r"C:\Program Files\PostgreSQL\18\bin"),
            PathBuf::from,
        );
        let openssl = std::env::var_os("BACKUP_PLANNER_TEST_OPENSSL").map_or_else(
            || PathBuf::from(r"C:\Program Files\Git\usr\bin\openssl.exe"),
            PathBuf::from,
        );
        let qa_dir = std::env::var_os("BACKUP_PLANNER_QA_ROOT")
            .map_or_else(std::env::temp_dir, PathBuf::from);
        fs::create_dir_all(&qa_dir).unwrap();
        let root = tempfile::Builder::new()
            .prefix("planner-postgres-")
            .tempdir_in(qa_dir)
            .unwrap();
        let data = root.path().join("cluster");
        let ca_file = root.path().join("server.crt");
        let key = root.path().join("server.key");
        let password = Secret::new(format!("fixture:@+%&'=- {}", Uuid::new_v4()));
        let password_file = root.path().join("initdb.pgpass");
        fs::write(&password_file, password.expose()).unwrap();
        let output = std::process::Command::new(bin.join("initdb.exe"))
            .args(["-D"])
            .arg(&data)
            .args([
                "-U",
                "qa+= user",
                "--auth=scram-sha-256",
                "--encoding=UTF8",
                "--no-sync",
                "--locale=C",
                "--pwfile",
            ])
            .arg(&password_file)
            .output()
            .expect("start installed initdb");
        fs::remove_file(password_file).unwrap();
        assert!(
            output.status.success(),
            "initdb failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let cert = std::process::Command::new(openssl)
            .args([
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-days",
                "2",
                "-subj",
                "/CN=localhost",
                "-addext",
                "subjectAltName=DNS:localhost,IP:127.0.0.1",
                "-addext",
                "basicConstraints=critical,CA:TRUE",
                "-keyout",
            ])
            .arg(&key)
            .arg("-out")
            .arg(&ca_file)
            .output()
            .expect("fixture OpenSSL");
        assert!(
            cert.status.success(),
            "could not generate fixture TLS certificate"
        );
        fs::copy(&ca_file, data.join("server.crt")).unwrap();
        fs::copy(&key, data.join("server.key")).unwrap();
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        fs::write(
            data.join("pg_hba.conf"),
            "hostssl all all 127.0.0.1/32 scram-sha-256\n",
        )
        .unwrap();
        let isolated = format!("listen_addresses = '127.0.0.1'\nport = {port}\nssl = on\nssl_cert_file = 'server.crt'\nssl_key_file = 'server.key'\n");
        fs::write(data.join("postgresql.auto.conf"), isolated).unwrap();
        let connection = Connection {
            host: "127.0.0.1".to_owned(),
            port,
            database: "postgres".into(),
            username: "qa+= user".into(),
            ca_file: ca_file.to_string_lossy().into_owned(),
        };
        let tools = tools::probe(&bin, &CancellationToken::new()).await.unwrap();
        let log = fs::File::create(root.path().join("server.log")).unwrap();
        let mut process = command(&bin.join("postgres.exe"));
        process
            .arg("-D")
            .arg(&data)
            .stdout(Stdio::null())
            .stderr(Stdio::from(log));
        let job = ProcessJob::new().unwrap();
        let process = process.spawn().expect("start isolated PostgreSQL");
        job.attach(process.raw_handle().unwrap()).unwrap();
        let cluster = Self {
            job,
            process,
            root,
            tools,
            connection,
            password,
        };
        cluster.wait_ready().await;
        cluster
    }

    async fn wait_ready(&self) {
        for _ in 0..50 {
            if TcpListener::bind(("127.0.0.1", self.connection.port)).is_err() {
                let checked = self.sql(&self.connection, "SELECT 1").await;
                if checked.is_ok() {
                    return;
                }
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!(
            "isolated PostgreSQL did not start: {}",
            fs::read_to_string(self.root.path().join("server.log")).unwrap_or_default()
        );
    }

    fn psql(&self, connection: &Connection, sql: &str) -> tokio::process::Command {
        let mut psql = command(&self.tools.psql());
        psql.args(["-X", "-w", "-Aqt", "-v", "ON_ERROR_STOP=1", "-c", sql])
            .stdout(Stdio::piped());
        connect(
            &mut psql,
            connection,
            &self.password,
            Path::new(&connection.ca_file),
        );
        psql
    }

    async fn sql(&self, connection: &Connection, sql: &str) -> Result<String> {
        let result = execute(
            self.psql(connection, sql),
            &CancellationToken::new(),
            Some(Duration::from_secs(5)),
            &quiet,
        )
        .await?;
        result.require_success(Failure::new("testSql", "isolated test SQL failed"))?;
        Ok(String::from_utf8_lossy(&result.small_stdout)
            .trim()
            .to_owned())
    }

    async fn stop(mut self) {
        drop(self.job);
        let _ = self.process.wait().await;
    }
}

fn project(
    name: &str,
    connection: Connection,
    folder: &Path,
    remember_password: bool,
) -> ProjectFields {
    ProjectFields {
        name: name.into(),
        description: String::new(),
        provider: Provider::Postgresql,
        color: Color::Violet,
        icon: Icon::Database,
        connection,
        remember_password,
        backup_directory: folder.to_string_lossy().into_owned(),
        interval_days: 7,
    }
}

async fn idle(planner: &Planner) {
    tokio::time::timeout(Duration::from_secs(45), async {
        while planner.busy() {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("queue completes");
}

async fn wait_stage(planner: &Planner, stage: &str) -> Uuid {
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            let view = serde_json::to_value(planner.snapshot()).unwrap();
            let active = &view["activeRun"];
            if active["stage"] == stage {
                return Uuid::parse_str(active["id"].as_str().unwrap()).unwrap();
            }
            assert!(planner.busy(), "run ended before requested stage: {view}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("stage entered")
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "requires installed PostgreSQL and OpenSSL for an isolated loopback TLS fixture"]
async fn real_windows_backup_restore_queue_and_cancellation() {
    let cluster = Cluster::launch().await;
    let source = Connection {
        database: "qa=source".into(),
        ..cluster.connection.clone()
    };
    let destination = Connection {
        database: "qa=restored".into(),
        ..cluster.connection.clone()
    };
    cluster
        .sql(&cluster.connection, r#"CREATE DATABASE "qa=source""#)
        .await
        .unwrap();
    cluster
        .sql(&cluster.connection, r#"CREATE DATABASE "qa=restored""#)
        .await
        .unwrap();
    cluster.sql(&source, r"CREATE SCHEMA notes; CREATE TABLE notes.entries(id serial PRIMARY KEY, note text NOT NULL); INSERT INTO notes.entries(note) VALUES (U&'\0420\0435\0437\0435\0440\0432\043d\0430 \043a\043e\043f\0456\044f \2713'), ('quoted'' value');").await.unwrap();

    let folder = cluster.root.path().join("Копії бази даних");
    let app_data = cluster.root.path().join("workspace");
    fs::create_dir(&folder).unwrap();
    let planner = Arc::new(Planner::open(app_data.clone(), Box::new(|| {})).unwrap());
    planner.allow_tools_directory(cluster.tools.directory.clone());
    planner
        .save_settings(BackupSettings {
            tool_directory: cluster.tools.directory.clone(),
            ..BackupSettings::default()
        })
        .unwrap();
    let scan = planner.scan_tools().await;
    assert_eq!(scan.selected.unwrap().directory, cluster.tools.directory);
    let initial = serde_json::to_value(planner.snapshot()).unwrap();
    assert_eq!(initial["projects"], serde_json::json!([]));
    assert_eq!(initial["history"], serde_json::json!([]));

    let remembered = planner
        .save_project(
            None,
            project("База Даних", source.clone(), &folder, true),
            Some(Secret::new(cluster.password.expose().to_owned())),
        )
        .unwrap();
    struct DeleteCredential(Uuid);
    impl Drop for DeleteCredential {
        fn drop(&mut self) {
            let _ = Vault.delete(self.0);
        }
    }
    let _cleanup = DeleteCredential(remembered.id);
    let binding = source.credential_binding();
    assert_eq!(
        Vault
            .read(remembered.id, &binding)
            .unwrap()
            .unwrap()
            .expose(),
        cluster.password.expose()
    );
    assert!(Vault
        .read(remembered.id, "different binding")
        .unwrap()
        .is_none());
    let mut changed = remembered.fields.clone();
    changed.connection.database = destination.database.clone();
    assert_eq!(
        planner
            .save_project(Some(remembered.id), changed, None)
            .unwrap_err()
            .code,
        "password"
    );
    let prompt = planner
        .save_project(
            None,
            project("Ввід пароля", source.clone(), &folder, false),
            None,
        )
        .unwrap();

    let report = planner
        .check_connection(
            source.clone(),
            Provider::Postgresql,
            Some(remembered.id),
            None,
        )
        .await
        .unwrap();
    assert_eq!(report.server_version, report.dump_version);
    assert_eq!(
        planner
            .check_connection(
                source.clone(),
                Provider::Postgresql,
                None,
                Some(Secret::new("wrong fixture value".into()))
            )
            .await
            .err()
            .unwrap()
            .code,
        "authentication"
    );
    let untrusted = Connection {
        ca_file: String::new(),
        ..source.clone()
    };
    let tls = planner
        .check_connection(
            untrusted,
            Provider::Postgresql,
            None,
            Some(Secret::new(cluster.password.expose().to_owned())),
        )
        .await
        .err()
        .unwrap();
    assert!(matches!(tls.code, "tls" | "tlsCa"));

    planner.enqueue(None).unwrap();
    assert!(planner.enqueue(Some(remembered.id)).is_err());
    let asked = wait_stage(&planner, "waiting-password").await;
    planner.answer(asked, None).unwrap();
    idle(&planner).await;
    let data = Store::new(app_data.clone()).load().unwrap().0;
    let run = data
        .history
        .iter()
        .find(|record| record.project_id == remembered.id)
        .unwrap();
    assert_eq!(run.outcome, Outcome::Success);
    assert_eq!(data.history[0].outcome, Outcome::Skipped);
    let archive = run.archive.as_ref().unwrap();
    assert_eq!(archive.verification, Verification::Full);
    assert!(archive.name.starts_with("база_даних_") && archive.size_bytes > 0);
    assert!(!fs::read_to_string(app_data.join("workspace.json"))
        .unwrap()
        .contains(cluster.password.expose()));
    assert!(!serde_json::to_string(&planner.snapshot())
        .unwrap()
        .contains(cluster.password.expose()));

    let mut restore = command(&cluster.tools.restore());
    // The destination is a fixed, isolated test database. App verification never connects.
    restore
        .args([
            "--no-password",
            "--exit-on-error",
            "--dbname",
            "dbname='qa=restored'",
        ])
        .stdin(Stdio::from(fs::File::open(&archive.path).unwrap()))
        .stdout(Stdio::null());
    connect(
        &mut restore,
        &destination,
        &cluster.password,
        Path::new(&destination.ca_file),
    );
    execute(
        restore,
        &CancellationToken::new(),
        Some(Duration::from_secs(15)),
        &quiet,
    )
    .await
    .unwrap()
    .require_success(Failure::new("testRestore", "restore fixture failed"))
    .unwrap();
    let query = "SELECT id, encode(convert_to(note, 'UTF8'), 'hex') FROM notes.entries ORDER BY id";
    assert_eq!(
        cluster.sql(&source, query).await.unwrap(),
        cluster.sql(&destination, query).await.unwrap()
    );
    assert_eq!(cluster.sql(&destination, "SELECT count(*) FROM pg_constraint WHERE conrelid = 'notes.entries'::regclass AND contype = 'p'").await.unwrap(), "1");

    let corrupt = folder.join("corrupted-fixture.partial");
    let mut contents = fs::read(&archive.path).unwrap();
    contents.truncate(contents.len() - 18);
    fs::write(&corrupt, contents).unwrap();
    assert!(engine::verify(
        &cluster.tools,
        &corrupt,
        Verification::Full,
        &CancellationToken::new(),
        &quiet
    )
    .await
    .is_err());
    fs::remove_file(corrupt).unwrap();

    let holding = CancellationToken::new();
    let hold = holding.clone();
    let locked = cluster.psql(
        &source,
        "BEGIN; LOCK TABLE notes.entries IN ACCESS EXCLUSIVE MODE; SELECT pg_sleep(60);",
    );
    let lock_task = tokio::spawn(async move { execute(locked, &hold, None, &quiet).await });
    for _ in 0..30 {
        if cluster.sql(&source, "SELECT count(*) FROM pg_locks WHERE relation = 'notes.entries'::regclass AND mode = 'AccessExclusiveLock' AND granted").await.unwrap() == "1" { break; }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    planner.enqueue(Some(prompt.id)).unwrap();
    let asked = wait_stage(&planner, "waiting-password").await;
    assert!(planner.flush_for_update().is_err());
    planner
        .answer(
            asked,
            Some(Secret::new(cluster.password.expose().to_owned())),
        )
        .unwrap();
    wait_stage(&planner, "dumping").await;
    planner.cancel_current().unwrap();
    idle(&planner).await;
    planner.flush_for_update().unwrap();
    holding.cancel();
    let _ = lock_task.await.unwrap();
    let records = Store::new(app_data.clone()).load().unwrap().0.history;
    assert_eq!(records[0].outcome, Outcome::Cancelled);
    assert!(fs::read_dir(&folder).unwrap().all(|entry| entry
        .unwrap()
        .path()
        .extension()
        .is_some_and(|ext| ext == "dump")));
    assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);

    let previous_success =
        serde_json::to_value(planner.snapshot()).unwrap()["projects"][0]["lastSuccessAt"].clone();
    planner
        .save_project(
            Some(remembered.id),
            remembered.fields.clone(),
            Some(Secret::new("invalid fixture password".into())),
        )
        .unwrap();
    planner.enqueue(None).unwrap();
    let asked = wait_stage(&planner, "waiting-password").await;
    let failed = serde_json::to_value(planner.snapshot()).unwrap();
    assert_eq!(failed["history"][0]["outcome"], "error");
    assert_eq!(failed["history"][0]["errorCode"], "authentication");
    assert_eq!(failed["projects"][0]["lastSuccessAt"], previous_success);
    planner.answer(asked, None).unwrap();
    idle(&planner).await;
    assert_eq!(fs::read_dir(&folder).unwrap().count(), 1);

    fs::remove_file(&archive.path).unwrap();
    planner.refresh_files().await;
    let view = serde_json::to_value(planner.snapshot()).unwrap();
    assert_eq!(view["projects"][0]["archiveIssue"], "missing");
    assert!(view["projects"][0]["lastSuccessAt"].is_null());
    let mut updated = remembered.fields;
    updated.remember_password = false;
    planner
        .save_project(Some(remembered.id), updated, None)
        .unwrap();
    assert!(Vault.read(remembered.id, &binding).unwrap().is_none());
    planner.delete_project(remembered.id).unwrap();
    drop(planner);
    assert_eq!(Store::open_workspace(app_data).unwrap().2.history.len(), 5);
    cluster.stop().await;
}
