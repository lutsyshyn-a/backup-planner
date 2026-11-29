# Відновлення прикладної схеми Supabase

Відновлюйте `public` у **новому тестовому проєкті**. Для Auth, Storage, Vault, додаткових схем і налаштувань платформи потрібен окремий план. Файли Storage зберігаються поза PostgreSQL.

1. Установіть сумісні PostgreSQL Command Line Tools. Перевірте залежності на інші схеми, розширення та ролі.
2. Виведіть каталог через `--file`. Перенаправлення `>` у Windows PowerShell 5.1 може записати UTF-16, непридатний для повторного читання `pg_restore`.

```powershell
$dump = 'D:\Backups\example_2026-11-29_12-00-00.dump'
$toc = Join-Path (Get-Location).Path 'restore-list.txt'
pg_restore.exe --list --file=$toc $dump
if ($LASTEXITCODE -ne 0) { throw 'Could not read the archive catalog.' }
```

3. Закоментуйте зайві записи каталогу, додавши `;` на початку рядка. Залиште прикладні таблиці, дані, послідовності, функції, індекси, тригери та RLS-політики. Вилучіть запис створення вже наявної `public` і службові об’єкти, які цільовий проєкт створює сам. Перевірте всі прикладні залежності.
4. У **Connect** нового проєкту виберіть **Session pooler** на порту **5432**. Підготуйте довірений CA для цільового підключення. Використовуйте справжні параметри нового проєкту замість вигаданих значень і введіть пароль у запиті утиліти.

```powershell
$conn = 'host=aws-0-example.pooler.supabase.com port=5432 dbname=postgres user=postgres.example-ref sslmode=verify-full sslrootcert=C:/certs/supabase-ca.pem'
pg_restore.exe --dbname=$conn --password --use-list=$toc --schema=public `
  --no-owner --no-privileges --single-transaction --exit-on-error $dump
if ($LASTEXITCODE -ne 0) { throw 'Restore failed. Check the first pg_restore error.' }
```

5. Перевірте структуру, кількість рядків і вибіркові дані, послідовності, індекси та функції. Застосуйте потрібні GRANT із контрольованого джерела. Перевірте RLS і поведінку застосунку під його ролями. Код 0 означає успішне виконання вибраних команд. Перемикайте застосунок лише після прикладної перевірки.

При проблемі DNS звірте host і виконайте `Resolve-DnsName`. За відсутності з’єднання перевірте мережу й порт через `Test-NetConnection -Port 5432`. При проблемі автентифікації звірте суфікс користувача pooler, пароль бази та проєкт. При TLS-помилці перевірте host і CA. Передавайте `$conn`, `$toc` і `$dump` окремими аргументами PowerShell.

`--single-transaction` відкочує невдалу операцію. Для успішного, але непридатного результату збережіть журнал, залиште застосунок на джерелі та повторіть відновлення в новому тестовому проєкті. Збережіть попередню конфігурацію підключення для відкату після перемикання.

[PostgreSQL pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html) · [Підключення Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres)
