// A synchronous workspace mutation runs against this overlay. No task may yield
// while it is installed. Only Rust retains the originals and the proposed bytes.
use super::*;
use std::{cell::RefCell, collections::BTreeMap, path::PathBuf};

thread_local! {static ACTIVE: RefCell<Option<Plan>> = const { RefCell::new(None) };}

#[derive(Default, Clone)]
pub struct Plan {
    files: BTreeMap<PathBuf, Entry>,
    pub gateway: bool,
    failure: Option<String>,
}
#[derive(Clone)]
struct Entry {
    original: Option<String>,
    proposed: Option<String>,
    parent: PathBuf,
    existing_root: PathBuf,
}
const STALE: &str = "Configuration changed on disk. Reload and try again.";

fn parent_of(path: &Path) -> Result<(PathBuf, PathBuf), String> {
    let parent = path.parent().ok_or("Invalid path")?;
    for ancestor in parent.ancestors() {
        match ancestor.canonicalize() {
            Ok(base) => return Ok((base.join(parent.strip_prefix(ancestor).unwrap()), base)),
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("Invalid configuration folder".into())
}
pub fn capture(f: impl FnOnce() -> Result<(), String>) -> Result<Plan, String> {
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            ACTIVE.take();
        }
    }
    ACTIVE.with_borrow_mut(|active| {
        assert!(active.is_none());
        *active = Some(Plan::default());
    });
    let _guard = Guard;
    f()?;
    let plan = ACTIVE.take().unwrap();
    if let Some(error) = plan.failure {
        return Err(error);
    }
    Ok(plan)
}
pub fn staging() -> bool {
    ACTIVE.with_borrow(Option::is_some)
}
pub fn fail(message: &str) {
    ACTIVE.with_borrow_mut(|plan| {
        plan.as_mut()
            .unwrap()
            .failure
            .get_or_insert_with(|| message.to_owned());
    });
}
pub fn mark_gateway() {
    ACTIVE.with_borrow_mut(|plan| plan.as_mut().unwrap().gateway = true);
}
pub fn read(path: &Path) -> Result<Option<String>, String> {
    ACTIVE.with_borrow_mut(|active| {
        let Some(plan) = active else {
            return read_disk(path);
        };
        if let Some(file) = plan.files.get(path) {
            return Ok(file.proposed.clone());
        }
        let (parent, existing_root) = parent_of(path)?;
        let original = read_disk(path)?;
        plan.files.insert(
            path.into(),
            Entry {
                original: original.clone(),
                proposed: original.clone(),
                parent,
                existing_root,
            },
        );
        Ok(original)
    })
}
pub(super) fn write(path: &Path, content: Option<&str>, create: bool) -> Result<(), String> {
    if read(path)?.is_some() && create {
        return Err(STALE.into());
    }
    ACTIVE.with_borrow_mut(|active| {
        active
            .as_mut()
            .unwrap()
            .files
            .get_mut(path)
            .unwrap()
            .proposed = content.map(str::to_owned);
    });
    Ok(())
}
impl Entry {
    fn check(&self, path: &Path) -> Result<(), String> {
        if !self.existing_root.is_dir()
            || parent_of(path)?.0 != self.parent
            || fs::symlink_metadata(path).is_ok_and(|m| !m.is_file())
            || read_disk(path)? != self.original
        {
            return Err(STALE.into());
        }
        Ok(())
    }
    fn reverse(&mut self) {
        std::mem::swap(&mut self.original, &mut self.proposed);
    }
    fn apply(&self, path: &Path) -> Result<(), String> {
        self.check(path)?;
        if let Some(content) = &self.proposed {
            if !self.parent.is_dir() {
                fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
                self.check(path)?;
            }
            if self.original.is_none() {
                create_new(path, content)
            } else {
                replace_checked(path, content, || self.check(path))
            }
        } else {
            remove(path)
        }
    }
}
impl Plan {
    pub fn changes(&self) -> impl Iterator<Item = (&Path, Option<&str>, Option<&str>)> {
        self.files
            .iter()
            .filter(|(_, e)| e.original != e.proposed)
            .map(|(path, e)| (path.as_path(), e.original.as_deref(), e.proposed.as_deref()))
    }
    pub fn bytes(&self) -> usize {
        self.changes()
            .map(|(_, a, b)| a.unwrap_or_default().len() + b.unwrap_or_default().len())
            .sum()
    }
    pub fn verify(&self) -> Result<(), String> {
        for (path, entry) in &self.files {
            entry.check(path)?;
        }
        Ok(())
    }
    pub fn commit(mut self) -> Result<Self, String> {
        self.verify()?;
        self.files.retain(|_, e| e.original != e.proposed);
        let mut undo = Self::default();
        for (path, mut entry) in self.files {
            if let Err(error) = entry.apply(&path) {
                let mut failed = false;
                for (file, prior) in undo.files.iter().rev() {
                    failed |= prior.apply(file).is_err();
                }
                return if failed {
                    Err(format!(
                        "{error}. Rollback incomplete. Refresh before continuing."
                    ))
                } else {
                    Err(error)
                };
            }
            entry.reverse();
            entry.existing_root = entry.parent.clone();
            undo.files.insert(path, entry);
        }
        Ok(undo)
    }
}
