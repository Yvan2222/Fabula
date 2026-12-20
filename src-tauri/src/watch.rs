//! Следит за папкой проекта и сообщает окну, что изменилось на диске.

use crate::paths::{self, SERVICE};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const QUIET: Duration = Duration::from_millis(250);
/// При долгом копировании не ждём тишины бесконечно.
const PATIENCE: Duration = Duration::from_secs(2);

/// Живёт, пока проект открыт. Когда его отпускают, слежение и поток заканчиваются сами.
pub struct Watch {
    _watcher: RecommendedWatcher,
}

fn matters(root: &Path, event: &notify::Event, out: &mut BTreeSet<String>) {
    if matches!(event.kind, EventKind::Access(_)) {
        return;
    }
    for p in &event.paths {
        if let Some(rel) = paths::relative(root, p) {
            let first = rel.split('/').next().unwrap_or("");
            if first != SERVICE && !rel.ends_with(crate::files::TMP) {
                out.insert(rel);
            }
        }
    }
}

pub fn start(root: PathBuf, tell: impl Fn(Vec<String>) + Send + 'static) -> notify::Result<Watch> {
    let (tx, rx) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(move |e| {
        let _ = tx.send(e);
    })?;
    watcher.watch(&root, RecursiveMode::Recursive)?;
    std::thread::spawn(move || {
        while let Ok(first) = rx.recv() {
            let mut seen = BTreeSet::new();
            let start = Instant::now();
            let mut next = Some(first);
            while let Some(event) = next {
                match event {
                    Ok(e) => matters(&root, &e, &mut seen),
                    // Windows потеряла часть событий: пусть окно перечитает всё.
                    Err(_) => {
                        seen.insert(String::new());
                    }
                }
                next = if start.elapsed() < PATIENCE { rx.recv_timeout(QUIET).ok() } else { None };
            }
            if !seen.is_empty() {
                tell(seen.into_iter().collect());
            }
        }
    });
    Ok(Watch { _watcher: watcher })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_about_outside_files_but_not_about_service_ones() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().canonicalize().unwrap();
        std::fs::create_dir(root.join(SERVICE)).unwrap();
        let (tx, rx) = mpsc::channel();
        let w = start(root.clone(), move |v| tx.send(v).unwrap()).unwrap();
        std::fs::write(root.join(SERVICE).join("x"), "1").unwrap();
        std::fs::write(root.join(format!(".a.md{}", crate::files::TMP)), "1").unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(700)).is_err(), "служебное молчит");
        std::fs::write(root.join("меч.png"), "1").unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)).unwrap(), ["меч.png"]);
        drop(w);
        assert!(rx.recv_timeout(Duration::from_secs(5)).is_err(), "поток закончился");
    }
}
