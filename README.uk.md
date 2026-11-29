# Backup Planner

![Логотип Backup Planner](src-tauri/icons/icon.png)

**0.1.0 · Windows 10/11 x64 · MIT** · [English](README.md)

Локальний менеджер резервних копій PostgreSQL, Supabase і Neon з українським інтерфейсом, світлою й темною темами. Бекапи виконуються послідовно. Історія зберігає розмір, тривалість, журнали та рівень перевірки.

![Головний екран у світлій темі](docs/screenshots/dashboard-light.png)

1. Завантажте NSIS-інсталятор Windows x64 з [GitHub Releases](https://github.com/lutsyshyn-a/backup-planner/releases). Для запуску потрібен Microsoft Edge WebView2 Runtime.
2. Установіть PostgreSQL Command Line Tools. Перевірте `pg_dump`, `pg_restore` і `psql` у **Налаштування → Утиліти PostgreSQL**. Major-версія `pg_dump` має бути не старішою за сервер.
3. Додайте проєкт і перевірте підключення. Для Supabase використайте Direct або Session pooler, для Neon — Direct із вимкненим pooling. [Покрокові інструкції](docs/BACKUPS.md)
4. Виберіть папку, збережіть проєкт і натисніть **Запустити**. Перевірте результат у **Історія → Деталі**.

Паролі вводяться на кожен запуск або зберігаються за згодою у Windows Credential Manager. Підключення використовує TLS `verify-full`. У налаштуваннях можна експортувати й імпортувати окремий JSON із проєктами та параметрами. Історія, паролі й архіви зберігаються окремо.

Файли `.dump` стиснені та **зберігаються без шифрування**. Використовуйте захищену папку або BitLocker. Повне читання архіву перевіряє формат. Для відновлення скористайтеся `pg_restore` і перевірте прикладні дані та права. [Supabase](docs/SUPABASE_RESTORE.md) · [Neon](docs/NEON_RESTORE.md)

Підписані збірки GitHub Releases пропонують стабільні оновлення. Для переходу з alpha.2 один раз установіть новий NSIS поверх попередньої версії. [Оновлення](docs/UPDATER.md)

Стек — Tauri 2, Rust, React, TypeScript і Vite. Потрібні Node.js 24 або Node.js 22.13+, MSVC Rust, Windows SDK, C++ Build Tools і WebView2. [Вимоги Tauri](https://v2.tauri.app/start/prerequisites/)

```powershell
npm.cmd ci
npm.cmd run tauri dev
```

[Скриншоти](docs/screenshots/README.md) · [Безпека](docs/SECURITY.md) · [Журнал змін](CHANGELOG.md) · [Ліцензія](LICENSE)
