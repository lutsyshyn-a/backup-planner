# Backup Planner

**0.1.0-alpha.2** · Windows 10/11 x64

Локальний менеджер резервних копій PostgreSQL, Supabase та Neon. Створює стиснені архіви `.dump` інструментами PostgreSQL, перевіряє їх перед збереженням та веде історію запусків.

## Запуск із коду

Потрібні Node.js 22 від версії 22.13 або Node.js 24+, Rust із ціллю `x86_64-pc-windows-msvc`, Microsoft C++ Build Tools, Windows SDK та Microsoft Edge WebView2 Runtime. [Вимоги Tauri](https://v2.tauri.app/start/prerequisites/)

```powershell
npm.cmd ci
npm.cmd run tauri dev
```

Для бекапів потрібні `pg_dump.exe`, `pg_restore.exe` та `psql.exe` з одного комплекту PostgreSQL Command Line Tools. У **Налаштування → Утиліти PostgreSQL** перевірте версії або виберіть папку `bin`. Major-версія `pg_dump` має відповідати серверу або бути новішою. [Довідка pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html)

## Перший бекап

1. У налаштуваннях перевірте утиліти й за бажанням збережіть основну папку бекапів.
2. Додайте проєкт. Вставте URL PostgreSQL або заповніть сервер, порт, базу та користувача. За потреби виберіть CA у форматі PEM.
3. Введіть пароль і натисніть **Перевірити підключення**. Для збереження пароля після проби введіть його знову та увімкніть відповідну галочку. За замовчуванням застосунок запитує його перед кожним запуском.
4. Виберіть папку проєкту. Дія **Перевірити папку** покаже доступність, права запису й вільне місце. Для відсутньої папки скористайтеся **Створити папку**.
5. Збережіть проєкт і натисніть кнопку запуску. Дочекайтеся повідомлення про створення архіву, відкрийте **Історія → Деталі** та перевірте розмір, рівень перевірки й шлях до `.dump`.

Підключати Supabase і Neon допоможе [інструкція з резервного копіювання](docs/BACKUPS.md). Файли `.dump` стиснені й зберігаються без шифрування. Використовуйте захищену папку або диск із BitLocker. [Рішення з безпеки](docs/SECURITY.md)

## Перевірки й збірка

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:ui
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --locked --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm.cmd run tauri build -- --target x86_64-pc-windows-msvc
```

Тести Playwright використовують Google Chrome і тестовий транспорт IPC. Справжня інтеграційна перевірка PostgreSQL використовує окремий кластер на `127.0.0.1` і запускається командою `cargo test --locked --manifest-path src-tauri/Cargo.toml real_windows_backup_restore_queue_and_cancellation -- --ignored`. Потрібні `initdb.exe`, `postgres.exe`, клієнтські утиліти й OpenSSL. Змінні `BACKUP_PLANNER_PG_BIN` і `BACKUP_PLANNER_TEST_OPENSSL` задають їхні шляхи для тесту.

Перший запуск alpha.2 містить порожній робочий простір. За наявності alpha.1 переносяться лише параметри інтерфейсу. Початковий код попередньої версії позначено локальним тегом `v0.1.0-alpha.1`.

- [Архітектура](docs/ARCHITECTURE.md)
- [Дизайн-система](docs/DESIGN-SYSTEM.md)
- [План розвитку](docs/ROADMAP.md)
- [Журнал змін](CHANGELOG.md)
