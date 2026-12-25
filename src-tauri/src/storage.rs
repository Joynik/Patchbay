use serde::{Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    fmt::Write as _,
    fs,
    io::{ErrorKind, Write},
    path::Path,
};

pub mod plan;
pub use plan::read;

pub fn ensure_folder(path: &Path) -> Result<(), String> {
    if plan::staging() {
        return Ok(());
    }
    fs::create_dir_all(path).map_err(|e| e.to_string())
}
pub fn remove(path: &Path) -> Result<(), String> {
    if plan::staging() {
        return plan::write(path, None, false);
    }
    fs::remove_file(path).map_err(|e| e.to_string())
}

fn read_disk(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(content) => Ok(Some(content)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub fn load<T: Default + DeserializeOwned>(path: &Path) -> Result<T, String> {
    match read(path)? {
        Some(data) => serde_json::from_str(&data).map_err(|error| error.to_string()),
        None => Ok(T::default()),
    }
}

pub fn save(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let mut data = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    data.push('\n');
    atomic_write(path, &data)
}

pub fn create_json_if_missing(path: &Path, value: &impl Serialize) -> Result<(), String> {
    if path.try_exists().map_err(|error| error.to_string())? {
        return Ok(());
    }
    let mut data = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    data.push('\n');
    let file = write_temp(path, &data, false)?;
    match file.persist_noclobber(path) {
        Ok(_) => Ok(()),
        Err(error) if error.error.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

pub fn create_new(path: &Path, content: &str) -> Result<(), String> {
    if plan::staging() {
        return plan::write(path, Some(content), true);
    }
    write_temp(path, content, false)?
        .persist_noclobber(path)
        .map_err(|error| error.to_string())?;
    Ok(())
}

pub fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    if plan::staging() {
        return plan::write(path, Some(content), false);
    }
    replace_checked(path, content, || Ok(()))
}

fn replace_checked(
    path: &Path,
    content: &str,
    verify: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let file = write_temp(path, content, true)?;
    verify()?;
    file.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

fn write_temp(
    path: &Path,
    content: &str,
    preserve_permissions: bool,
) -> Result<tempfile::NamedTempFile, String> {
    let parent = path.parent().ok_or("Invalid file path")?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    if preserve_permissions && let Ok(metadata) = fs::metadata(path) {
        file.as_file()
            .set_permissions(metadata.permissions())
            .map_err(|error| error.to_string())?;
    }
    file.write_all(content.as_bytes())
        .and_then(|()| file.as_file().sync_all())
        .map_err(|error| error.to_string())?;
    Ok(file)
}

pub fn fingerprint(value: &serde_json::Value) -> String {
    let digest = Sha256::digest(value.to_string());
    let mut fingerprint = String::with_capacity(digest.len() * 2);
    for byte in digest {
        write!(fingerprint, "{byte:02x}").expect("writing to a String cannot fail");
    }
    fingerprint
}
