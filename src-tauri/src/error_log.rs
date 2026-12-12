use std::{
    fs::{self, OpenOptions},
    io::{self, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub fn prepare(config: &Path) -> io::Result<()> {
    fs::create_dir_all(config.join("logs"))
}

pub fn record(config: &Path, operation: &'static str) {
    if let Err(error) = append(config, operation) {
        eprintln!("Could not write the Patchbay error log: {error}");
    }
}

pub fn report<T, E>(config: &Path, operation: &'static str, result: Result<T, E>) -> Result<T, E> {
    result.inspect_err(|_| record(config, operation))
}

fn append(config: &Path, operation: &'static str) -> io::Result<()> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    prepare(config)?;
    let mut options = OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(config.join("logs/errors.log"))?;
    file.write_all(format!("{timestamp} ERROR {operation}\n").as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logs_failures_without_raw_error_details() {
        let config = tempfile::tempdir().unwrap();
        let path = config.path().join("logs/errors.log");
        assert_eq!(
            report(config.path(), "MCP update failed", Ok::<_, &str>(1)),
            Ok(1)
        );
        assert!(!path.exists());
        assert_eq!(
            report(
                config.path(),
                "MCP update failed",
                Err::<(), _>("secret contents")
            ),
            Err("secret contents")
        );
        let log = fs::read_to_string(path).unwrap();
        let (timestamp, event) = log.trim_end().split_once(' ').unwrap();
        assert!(timestamp.parse::<u64>().is_ok());
        assert_eq!(event, "ERROR MCP update failed");
    }
}
