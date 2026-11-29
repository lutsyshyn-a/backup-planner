<img align="right" width="72" alt="Backup Planner logo" src="src-tauri/icons/icon.png">

# Backup Planner

![Version 0.1.0](https://img.shields.io/badge/version-0.1.0-7668ff)
![Platform Windows x64](https://img.shields.io/badge/platform-Windows%20x64-2070cb)
![License MIT](https://img.shields.io/badge/license-MIT-green)
[![CI](https://github.com/lutsyshyn-a/backup-planner/actions/workflows/ci.yml/badge.svg)](https://github.com/lutsyshyn-a/backup-planner/actions/workflows/ci.yml)

[Українська](README.uk.md)

Backup Planner is a Windows desktop app for managing local PostgreSQL, Supabase, and Neon backups. Its interface is in Ukrainian and includes light, dark, and system themes.

![Projects in dark mode](docs/screenshots/dashboard-dark.png)

## Install and make a backup

1. Download the Windows x64 NSIS setup file from [GitHub Releases](https://github.com/lutsyshyn-a/backup-planner/releases). The setup requires Windows 10 or 11 x64 and Microsoft Edge WebView2 Runtime.
2. Install PostgreSQL Command Line Tools. In **Налаштування → Утиліти PostgreSQL**, check that the app finds `pg_dump.exe`, `pg_restore.exe` and `psql.exe` from a compatible kit. Use a pg_dump major version at least as new as the server.
3. Add a project and enter its PostgreSQL URL or connection fields. Use a direct or Session pooler connection for Supabase, a direct endpoint for Neon, and a trusted PEM CA where needed. [Connection walkthrough](docs/BACKUPS.md)
4. Test the connection, choose a local backup folder and start the project. Open **Історія → Деталі** to inspect the archive, verification level, duration and logs.

The app creates compressed PostgreSQL custom archives (`.dump`) and verifies the catalog or reads the entire archive before publishing it. It runs one backup at a time and supports cancellation and password prompts. Passwords can be entered per run or saved in Windows Credential Manager. Connections use TLS `verify-full`. Configuration export includes project metadata and preferences. History, database archives and credentials are stored separately.

**Archives are unencrypted.** Use a protected directory or BitLocker. Restore using PostgreSQL tools. Verify data, privileges, extensions and application behavior in the target environment before switching traffic. Cluster roles, object-storage files and provider settings require separate recovery procedures. [Supabase restore](docs/SUPABASE_RESTORE.md) · [Neon restore](docs/NEON_RESTORE.md)

Signed GitHub Releases builds check for stable updates and ask before installing. Upgrading alpha.2 uses the new NSIS installer in place once. Tauri updater signatures protect the update package. Windows SmartScreen evaluates Authenticode separately. [Updates](docs/UPDATER.md)

[More screenshots](docs/screenshots/README.md) · [Security](docs/SECURITY.md) · [Change log](CHANGELOG.md)

## Development

The stack is Tauri 2, Rust, React, TypeScript and Vite. Use Node.js 24 (or 22.13+ on Node 22), MSVC Rust, Microsoft C++ Build Tools, Windows SDK and WebView2. [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)

```powershell
npm.cmd ci
npm.cmd run tauri dev
```

[Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [Release process](docs/RELEASING.md) · [MIT license](LICENSE) · [Inter font license](docs/INTER-LICENSE.txt)
