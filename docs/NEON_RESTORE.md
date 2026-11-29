# Відновлення в Neon

1. Підготуйте нову тестову гілку або базу й роль із потрібними правами. Звірте версії PostgreSQL та розширення.
2. У **Connect** вимкніть **Connection pooling**. Використовуйте клієнт з підтримкою `sslrootcert=system` або явно задайте довірений PEM CA. Введіть пароль у запиті утиліти.

```powershell
$dump = 'D:\Backups\example_2026-11-29_12-00-00.dump'
$conn = 'host=ep-example.us-east-2.aws.neon.tech port=5432 dbname=neondb user=example_role sslmode=verify-full sslrootcert=system'
pg_restore.exe --list $dump
if ($LASTEXITCODE -ne 0) { throw 'Invalid archive.' }
pg_restore.exe --dbname=$conn --password --no-owner --no-privileges --single-transaction --exit-on-error $dump
if ($LASTEXITCODE -ne 0) { throw 'Restore failed.' }
```

3. Відтворіть права й перевірте структуру, дані, послідовності, індекси, RLS та роботу застосунку. При затримці холодного compute дочекайтеся пробудження й повторіть підключення.
4. Залиште джерело й попереднє підключення доступними до завершення тесту. Глобальні ролі, налаштування Neon і зовнішні сховища потребують окремого плану.

[Посібник Neon](https://neon.com/docs/import/migrate-from-postgres) · [libpq TLS](https://www.postgresql.org/docs/18/libpq-ssl.html)
