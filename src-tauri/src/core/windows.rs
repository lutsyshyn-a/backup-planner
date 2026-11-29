use std::ffi::{c_void, OsStr};
use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::mem::{size_of, zeroed};
use std::os::windows::ffi::OsStrExt;
use std::os::windows::fs::OpenOptionsExt;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle};
use std::path::Path;
use std::ptr::{null, null_mut};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use sha2::{Digest, Sha256};
use tempfile::NamedTempFile;
use uuid::Uuid;
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_FOUND, FILETIME, GENERIC_READ},
    Security::{
        Credentials::{
            CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
            CRED_TYPE_GENERIC,
        },
        Cryptography::{
            CertCloseStore, CertEnumCertificatesInStore, CertOpenSystemStoreW, CERT_CONTEXT,
        },
    },
    Storage::FileSystem::{
        FileDispositionInfo, GetDiskFreeSpaceExW, GetFileInformationByHandle, MoveFileExW,
        SetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, DELETE,
        FILE_ATTRIBUTE_REPARSE_POINT, FILE_DISPOSITION_INFO, FILE_FLAG_OPEN_REPARSE_POINT,
        MOVEFILE_WRITE_THROUGH,
    },
    System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    },
};
use zeroize::Zeroize;

use super::model::{Failure, FileIdentity, Result, Secret};

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value
        .as_ref()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn success(value: i32) -> io::Result<()> {
    if value == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

pub struct ProcessJob(OwnedHandle);

impl ProcessJob {
    pub fn new() -> io::Result<Self> {
        // SAFETY: null parameters create a noninheritable, unnamed Job Object.
        let raw = unsafe { CreateJobObjectW(null(), null()) };
        if raw.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: ownership of the non-null handle is transferred once.
        let handle = unsafe { OwnedHandle::from_raw_handle(raw) };
        // SAFETY: zero is valid for unused limits in this Windows POD struct.
        let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { zeroed() };
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: the handle and sized limit buffer are valid for this call.
        success(unsafe {
            SetInformationJobObject(
                raw,
                JobObjectExtendedLimitInformation,
                (&limits as *const _ as *const c_void).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            )
        })?;
        Ok(Self(handle))
    }

    pub fn attach(&self, child: RawHandle) -> io::Result<()> {
        // SAFETY: both handles stay open while assigning the child.
        success(unsafe { AssignProcessToJobObject(self.0.as_raw_handle(), child) })
    }
}

pub fn lock_instance(directory: &Path) -> io::Result<File> {
    OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .share_mode(0)
        .open(directory.join("workspace.lock"))
}

pub fn free_space(path: &Path) -> io::Result<u64> {
    let path = wide(path);
    let mut available = 0;
    // SAFETY: path is terminated and available is writable. Other outputs are optional.
    success(unsafe { GetDiskFreeSpaceExW(path.as_ptr(), &mut available, null_mut(), null_mut()) })?;
    Ok(available)
}

pub fn move_new(from: &Path, to: &Path) -> io::Result<()> {
    let from = wide(from);
    let to = wide(to);
    // SAFETY: both buffers contain terminated absolute paths. No replacement flag is set.
    success(unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_WRITE_THROUGH) })
}

pub fn identity(file: &File) -> io::Result<FileIdentity> {
    let info = file_information(file)?;
    Ok(FileIdentity {
        volume: info.dwVolumeSerialNumber,
        index: high_low(info.nFileIndexHigh, info.nFileIndexLow),
        created: file_time(info.ftCreationTime),
    })
}

fn high_low(high: u32, low: u32) -> u64 {
    (u64::from(high) << 32) | u64::from(low)
}
fn file_time(time: FILETIME) -> u64 {
    high_low(time.dwHighDateTime, time.dwLowDateTime)
}

fn file_information(file: &File) -> io::Result<BY_HANDLE_FILE_INFORMATION> {
    // SAFETY: zero initialization is valid for the output POD struct.
    let mut info = unsafe { zeroed() };
    // SAFETY: the file handle and output buffer are valid.
    success(unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) })?;
    Ok(info)
}

pub fn remove_owned(path: &Path, expected: FileIdentity) -> io::Result<()> {
    let file = match OpenOptions::new()
        .access_mode(GENERIC_READ | DELETE)
        .share_mode(0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
    {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if file_information(&file)?.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
        || identity(&file)? != expected
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "backup identity changed",
        ));
    }
    let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
    // SAFETY: delete by the verified, exclusive handle and never by a second path lookup.
    success(unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            (&disposition as *const FILE_DISPOSITION_INFO).cast(),
            size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    })
}

pub struct Vault;

fn vault_failure() -> Failure {
    Failure::new(
        "credentialStore",
        "Сховище облікових даних Windows недоступне. Можна вводити пароль під час запуску.",
    )
}

fn credential_target(id: Uuid) -> Vec<u16> {
    wide(format!("ua.backupplanner.desktop/postgresql/{id}"))
}

impl Vault {
    pub fn write(&self, id: Uuid, binding: &str, password: &Secret) -> Result<()> {
        password.validate()?;
        let mut target = credential_target(id);
        let mut owner = wide(binding);
        // SAFETY: zero is valid for unused CREDENTIALW fields.
        let mut record: CREDENTIALW = unsafe { zeroed() };
        record.Type = CRED_TYPE_GENERIC;
        record.TargetName = target.as_mut_ptr();
        record.UserName = owner.as_mut_ptr();
        record.Persist = CRED_PERSIST_LOCAL_MACHINE;
        record.CredentialBlobSize = password.expose().len() as u32;
        record.CredentialBlob = password.expose().as_ptr().cast_mut();
        // SAFETY: CredWriteW reads the record and blob only for the duration of the call.
        success(unsafe { CredWriteW(&record, 0) }).map_err(|_| vault_failure())
    }

    pub fn read(&self, id: Uuid, binding: &str) -> Result<Option<Secret>> {
        let target = credential_target(id);
        let mut record = null_mut();
        // SAFETY: target is terminated and CredReadW initializes the output on success.
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut record) } == 0 {
            return missing_credential(io::Error::last_os_error());
        }
        // SAFETY: the buffers are owned by the CredReadW allocation until CredFree.
        let password = unsafe {
            let size = (*record).CredentialBlobSize as usize;
            let mut expected = wide(binding);
            let name = (*record).UserName;
            let matches = !name.is_null()
                && expected
                    .iter_mut()
                    .enumerate()
                    .all(|(index, unit)| *name.add(index) == *unit);
            let password = if size == 0 || size > 2560 || (*record).CredentialBlob.is_null() {
                None
            } else {
                let bytes = std::slice::from_raw_parts_mut((*record).CredentialBlob, size);
                let password = if matches {
                    std::str::from_utf8(bytes)
                        .ok()
                        .map(|text| Secret::new(text.to_owned()))
                } else {
                    None
                };
                bytes.zeroize();
                password
            };
            CredFree(record.cast());
            password
        };
        if let Some(value) = &password {
            value.validate()?;
        }
        Ok(password)
    }

    pub fn delete(&self, id: Uuid) -> Result<()> {
        let target = credential_target(id);
        // SAFETY: the target identifies an app-scoped credential with a UUID.
        if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } != 0 {
            return Ok(());
        }
        missing_credential::<()>(io::Error::last_os_error()).map(|_| ())
    }
}

fn missing_credential<T>(error: io::Error) -> Result<Option<T>> {
    if error.raw_os_error() == Some(ERROR_NOT_FOUND as i32) {
        Ok(None)
    } else {
        Err(vault_failure())
    }
}

fn read_certificates(name: &str) -> io::Result<Vec<Vec<u8>>> {
    let name = wide(name);
    // SAFETY: name is terminated. The returned store is only used in this function.
    let store = unsafe { CertOpenSystemStoreW(0, name.as_ptr()) };
    if store.is_null() {
        return Err(io::Error::last_os_error());
    }
    let mut certs = Vec::new();
    let mut previous: *const CERT_CONTEXT = null();
    loop {
        // SAFETY: each call frees the previous context. Certificate bytes are copied while valid.
        previous = unsafe { CertEnumCertificatesInStore(store, previous) };
        if previous.is_null() {
            break;
        }
        let bytes = unsafe {
            std::slice::from_raw_parts(
                (*previous).pbCertEncoded,
                (*previous).cbCertEncoded as usize,
            )
        };
        certs.push(bytes.to_vec());
    }
    // SAFETY: enumeration released the last context, and the store remains open.
    unsafe { CertCloseStore(store, 0) };
    Ok(certs)
}

pub fn trust_bundle(directory: &Path) -> Result<NamedTempFile> {
    let unavailable = || {
        Failure::new("tlsCa", "Не вдалося отримати довірені сертифікати Windows. Виберіть файл CA-сертифіката у проєкті.")
    };
    let roots = read_certificates("ROOT").map_err(|_| unavailable())?;
    let disallowed: std::collections::HashSet<_> = read_certificates("Disallowed")
        .map_err(|_| unavailable())?
        .iter()
        .map(Sha256::digest)
        .collect();
    let mut bundle = tempfile::Builder::new()
        .prefix("roots-")
        .suffix(".pem")
        .tempfile_in(directory)
        .map_err(|_| unavailable())?;
    let mut count = 0;
    for der in roots {
        if disallowed.contains(&Sha256::digest(&der)) {
            continue;
        }
        let encoded = STANDARD.encode(der);
        writeln!(bundle, "-----BEGIN CERTIFICATE-----").map_err(|_| unavailable())?;
        for line in encoded.as_bytes().chunks(64) {
            bundle
                .write_all(line)
                .and_then(|_| bundle.write_all(b"\n"))
                .map_err(|_| unavailable())?;
        }
        writeln!(bundle, "-----END CERTIFICATE-----").map_err(|_| unavailable())?;
        count += 1;
    }
    if count == 0 {
        return Err(unavailable());
    }
    bundle.as_file().sync_all().map_err(|_| unavailable())?;
    Ok(bundle)
}
