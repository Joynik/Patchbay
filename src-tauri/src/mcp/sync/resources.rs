pub mod hooks;
pub mod rules;

use super::*;

fn file(path: &Path) -> Result<Option<String>, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if !metadata.is_file() => Err("Expected a regular configuration file".into()),
        Ok(_) => storage::read(path),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => storage::read(path),
        Err(error) => Err(error.to_string()),
    }
}

pub(super) fn replace(path: &Path, expected: &Option<String>, content: &str) -> Result<(), String> {
    if &file(path)? != expected {
        return Err("Configuration changed on disk. Reload and try again.".into());
    }
    if expected.is_none() {
        storage::create_new(path, content)
    } else {
        storage::atomic_write(path, content)
    }
}
