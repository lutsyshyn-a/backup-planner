use std::net::IpAddr;

use percent_encoding::percent_decode_str;
use url::{Host, Url};
use uuid::Uuid;

use super::archive::validate_path;
use super::model::{Connection, Failure, Project, ProjectFields, Provider, Result, Secret};

pub fn parse_link(value: Secret) -> Result<(Connection, Option<Secret>)> {
    let failure = || {
        Failure::new(
            "connectionString",
            "Введіть URL PostgreSQL формату postgresql://користувач@сервер/база.",
        )
    };
    if value.expose().len() > 8192 || value.expose().chars().any(char::is_control) {
        return Err(failure());
    }
    let text = value.expose().trim();
    let (scheme, rest) = text.split_once("://").ok_or_else(failure)?;
    if !matches!(
        scheme.to_ascii_lowercase().as_str(),
        "postgres" | "postgresql"
    ) {
        return Err(failure());
    }
    // Remove the userinfo before passing the host section to the URL parser.
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (userinfo, authority) = rest[..end].rsplit_once('@').ok_or_else(failure)?;
    if userinfo.contains('@') || authority.is_empty() || authority.contains('\\') {
        return Err(failure());
    }
    let (user, password) = userinfo.split_once(':').unwrap_or((userinfo, ""));
    let endpoint = Url::parse(&format!("http://{authority}/")).map_err(|_| failure())?;
    let suffix = &rest[end..];
    if suffix.contains('#') || !endpoint.username().is_empty() || endpoint.password().is_some() {
        return Err(failure());
    }
    // Port 80 is normalized by the HTTP parser. Read the written port from the authority.
    let written_port = if authority.starts_with('[') {
        authority
            .split_once(']')
            .map(|(_, suffix)| suffix)
            .filter(|suffix| !suffix.is_empty())
            .and_then(|suffix| suffix.strip_prefix(':'))
    } else {
        authority.split_once(':').map(|(_, port)| port)
    };
    let port = written_port
        .map(|port| port.parse::<u16>().map_err(|_| failure()))
        .transpose()?
        .unwrap_or(5432);
    let db = suffix
        .split('?')
        .next()
        .unwrap_or_default()
        .strip_prefix('/')
        .unwrap_or_default();
    if db.contains('/') {
        return Err(failure());
    }
    let password = if password.is_empty() {
        None
    } else {
        Some(Secret::new(decode(password)?))
    };
    if let Some(password) = &password {
        password.validate()?;
    }
    // The query is never translated into libpq options.
    let username = decode(user)?;
    let connection = Connection {
        host: endpoint.host_str().ok_or_else(failure)?.to_owned(),
        port,
        database: if db.is_empty() {
            username.clone()
        } else {
            decode(db)?
        },
        username,
        ca_file: String::new(),
    };
    Ok((validate_connection(connection)?, password))
}

fn decode(value: &str) -> Result<String> {
    let bytes = value.as_bytes();
    for (index, byte) in bytes.iter().enumerate() {
        if *byte == b'%'
            && !bytes
                .get(index + 1..index + 3)
                .is_some_and(|hex| hex.iter().all(u8::is_ascii_hexdigit))
        {
            return Err(Failure::new(
                "connectionString",
                "Перевірте кодування символів у рядку підключення.",
            ));
        }
    }
    percent_decode_str(value)
        .decode_utf8()
        .map(|text| text.into_owned())
        .map_err(|_| {
            Failure::new(
                "connectionString",
                "Рядок підключення має містити коректний UTF-8.",
            )
        })
}

pub fn validate_connection(mut connection: Connection) -> Result<Connection> {
    let host = connection
        .host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']');
    connection.host = normalize_host(host)?;
    if connection.port == 0 {
        return Err(Failure::new("port", "Вкажіть порт від 1 до 65535."));
    }
    for (value, code, message) in [
        (
            &connection.database,
            "database",
            "Вкажіть назву бази даних.",
        ),
        (
            &connection.username,
            "username",
            "Вкажіть ім’я користувача PostgreSQL.",
        ),
    ] {
        if value.trim().is_empty() || value.len() > 128 || value.chars().any(char::is_control) {
            return Err(Failure::new(code, message));
        }
    }
    connection.ca_file = connection.ca_file.trim().to_owned();
    if !connection.ca_file.is_empty() {
        validate_path(&connection.ca_file)?;
    }
    Ok(connection)
}

fn normalize_host(host: &str) -> Result<String> {
    let error = || Failure::new("host", "Вкажіть одну DNS-адресу або IP-адресу PostgreSQL.");
    if let Ok(ip) = host.parse::<IpAddr>() {
        return Ok(ip.to_string());
    }
    if host.is_empty()
        || host.contains([',', '@', '/', '\\', ':', '%', ' ', '=', '?', '#'])
        || host.chars().any(char::is_control)
    {
        return Err(error());
    }
    let name = match Host::parse(host).map_err(|_| error())? {
        Host::Domain(name) => name,
        Host::Ipv4(address) => return Ok(address.to_string()),
        Host::Ipv6(address) => return Ok(address.to_string()),
    };
    let name = name.trim_end_matches('.');
    if name.len() > 253
        || name.split('.').any(|part| {
            part.is_empty()
                || part.len() > 63
                || part.starts_with('-')
                || part.ends_with('-')
                || !part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
    {
        return Err(error());
    }
    Ok(name.to_ascii_lowercase())
}

pub fn require_direct(provider: Provider, connection: &Connection) -> Result<()> {
    let host = connection.host.as_str();
    let supabase_host = host.ends_with(".supabase.co") || host.ends_with(".pooler.supabase.com");
    if (provider == Provider::Supabase || supabase_host) && connection.port == 6543 {
        return Err(Failure::new("pooler", "Виберіть Direct connection або Session pooler у Supabase. Для цих режимів використовується порт 5432."));
    }
    let neon_host = host.ends_with(".neon.tech") || host.ends_with(".neon.build");
    if (provider == Provider::Neon || neon_host)
        && host.split('.').any(|part| part.ends_with("-pooler"))
    {
        return Err(Failure::new("pooler", "У вікні Connect у Neon вимкніть Connection pooling і скопіюйте новий рядок підключення."));
    }
    Ok(())
}

pub fn validate_project(
    mut fields: ProjectFields,
    id: Option<Uuid>,
    projects: &[Project],
) -> Result<ProjectFields> {
    fields.name = fields.name.trim().to_owned();
    fields.description = fields.description.trim().to_owned();
    fields.backup_directory = fields.backup_directory.trim().to_owned();
    if fields.name.is_empty()
        || fields.name.chars().count() > 60
        || fields.name.chars().any(char::is_control)
    {
        return Err(Failure::new(
            "name",
            "Вкажіть назву проєкту довжиною до 60 символів.",
        ));
    }
    if projects.iter().any(|project| {
        Some(project.id) != id && project.fields.name.to_lowercase() == fields.name.to_lowercase()
    }) {
        return Err(Failure::new("name", "Проєкт із такою назвою вже існує."));
    }
    if fields.description.chars().count() > 300 || fields.description.contains('\0') {
        return Err(Failure::new(
            "description",
            "Використайте до 300 символів для опису.",
        ));
    }
    if !(1..=365).contains(&fields.interval_days) {
        return Err(Failure::new(
            "intervalDays",
            "Вкажіть ціле число від 1 до 365.",
        ));
    }
    validate_path(&fields.backup_directory).map_err(|_| {
        Failure::new(
            "backupDirectory",
            "Вкажіть абсолютний шлях до папки резервних копій на диску Windows.",
        )
    })?;
    fields.connection = validate_connection(fields.connection)?;
    require_direct(fields.provider, &fields.connection)?;
    Ok(fields)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn separates_secrets_from_url_and_discards_query_options() {
        let (connection, pwd) = parse_link(Secret::new("postgresql://qa%2B%3D:%40%3A%2F%27%21%25+%D1%84@[::1]:80/db%3Dname?sslmode=disable&hostaddr=192.0.2.1&sslkey=example".into())).unwrap();
        assert_eq!(pwd.unwrap().expose(), "@:/'!%+ф");
        assert_eq!(connection.host, "::1");
        assert_eq!(connection.username, "qa+=");
        assert_eq!(connection.database, "db=name");
        assert_eq!(connection.port, 80);
        assert!(connection.ca_file.is_empty());
    }

    #[test]
    fn recognizes_poolers_and_rejects_unsafe_or_corrupt_authorities() {
        for link in [
            "postgres://test:fake@aws-0-west.pooler.supabase.com:6543/postgres",
            "postgres://test:fake@ep-name-pooler.region.neon.tech/db",
        ] {
            let (connection, _) = parse_link(Secret::new(link.into())).unwrap();
            assert_eq!(
                require_direct(Provider::Postgresql, &connection)
                    .unwrap_err()
                    .code,
                "pooler"
            );
        }
        for link in [
            "https://test@host/db",
            "postgres://test@host,other/db",
            "postgres://test:%00@host/db",
            "postgres://test:%XZ@host/db",
            "postgres://test@host/db#fragment",
        ] {
            assert!(parse_link(Secret::new(link.into())).is_err());
        }
    }
}
