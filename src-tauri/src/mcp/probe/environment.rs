use super::LIMIT;
use crate::mcp::valid_env;
use std::{env, process::Stdio, time::Duration};
use tokio::{io::AsyncReadExt, process::Command, time::timeout};

pub(super) async fn resolve(name: &str) -> Option<String> {
    match env::var(name) {
        Ok(value) => Some(value),
        Err(env::VarError::NotPresent) if cfg!(target_os = "macos") => {
            from_shell(Command::new("/bin/zsh"), name).await
        }
        Err(_) => None,
    }
}

async fn from_shell(mut shell: Command, name: &str) -> Option<String> {
    if !valid_env(name) {
        return None;
    }
    timeout(Duration::from_secs(2), async {
        // Mark where startup output ends. Pass the name as data to the fixed script.
        let mut child = shell
            .args([
                "-c",
                r#"printf '\0'; exec /usr/bin/printenv "$1""#,
                "patchbay",
                name,
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .ok()?;
        let mut output = Vec::new();
        child
            .stdout
            .take()?
            .take((LIMIT + 1) as u64)
            .read_to_end(&mut output)
            .await
            .ok()?;
        if output.len() > LIMIT || !child.wait().await.ok()?.success() {
            return None;
        }
        let marker = output.iter().rposition(|byte| *byte == 0)?;
        let value = &output[marker + 1..];
        String::from_utf8(value.strip_suffix(b"\n")?.to_vec()).ok()
    })
    .await
    .ok()
    .flatten()
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn reads_only_the_requested_export_and_ignores_startup_output() {
        let directory = tempfile::tempdir().unwrap();
        std::fs::write(
            directory.path().join(".zshenv"),
            "printf 'startup output without newline'\nexport PATCHBAY_TEST_KEY=' fake key '\n",
        )
        .unwrap();

        let shell = || {
            let mut shell = Command::new("/bin/zsh");
            shell.env_clear().env("ZDOTDIR", directory.path());
            shell
        };
        tauri::async_runtime::block_on(async {
            assert_eq!(
                from_shell(shell(), "PATCHBAY_TEST_KEY").await.as_deref(),
                Some(" fake key ")
            );
            assert_eq!(from_shell(shell(), "PATCHBAY_TEST_MISSING").await, None);
            assert_eq!(from_shell(shell(), "PATCHBAY_TEST_KEY; exit").await, None);
        });
    }
}
