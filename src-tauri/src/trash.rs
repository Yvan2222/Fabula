//! Корзина проекта: `.fabula/trash/<номер>/{info.json, item/<имя>}`.

use crate::error::{AppError, Result};
use crate::files::relocate;
use crate::paths::{self, SERVICE};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

const DAY: u64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Trashed {
    #[serde(default)]
    pub id: String,
    pub path: String,
    pub dir: bool,
    pub time: u64,
}

fn home(root: &Path) -> PathBuf {
    root.join(SERVICE).join("trash")
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

pub fn put(root: &Path, rel: &str) -> Result<Trashed> {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let from = paths::resolve(root, rel)?;
    let first = rel.split(['/', '\\']).find(|p| !p.is_empty()).unwrap_or("");
    if from == root || first.eq_ignore_ascii_case(SERVICE) {
        return Err(AppError::new("outside", rel));
    }
    let dir = from.symlink_metadata()?.is_dir();
    let id = format!("{}-{}", now(), NEXT.fetch_add(1, Ordering::Relaxed));
    let slot = home(root).join(&id);
    fs::create_dir_all(slot.join("item"))?;
    let info = Trashed { id, path: rel.to_owned(), dir, time: now() };
    // Сначала записка, потом перенос: без неё файл было бы некуда вернуть.
    fs::write(slot.join("info.json"), serde_json::to_vec(&info).expect("записка собирается"))?;
    if let Err(e) = relocate(&from, &slot.join("item").join(from.file_name().unwrap_or_default())) {
        let _ = fs::remove_dir_all(&slot);
        return Err(e);
    }
    Ok(info)
}

pub fn list(root: &Path) -> Vec<Trashed> {
    let Ok(dirs) = fs::read_dir(home(root)) else { return Vec::new() };
    let mut out: Vec<Trashed> = dirs
        .flatten()
        .filter_map(|d| {
            let mut t: Trashed = serde_json::from_slice(&fs::read(d.path().join("info.json")).ok()?).ok()?;
            t.id = d.file_name().to_string_lossy().into_owned();
            Some(t)
        })
        .collect();
    out.sort_by(|a, b| b.time.cmp(&a.time).then_with(|| b.id.cmp(&a.id)));
    out
}

fn slot(root: &Path, id: &str) -> Result<PathBuf> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit() || c == '-') {
        return Err(AppError::new("outside", id));
    }
    Ok(home(root).join(id))
}

/// Возвращает на прежнее место. Если оно занято, рядом под номером.
pub fn restore(root: &Path, id: &str) -> Result<String> {
    let slot = slot(root, id)?;
    let info: Trashed = serde_json::from_slice(&fs::read(slot.join("info.json"))?).map_err(|e| AppError::new("badcopy", e.to_string()))?;
    let item = fs::read_dir(slot.join("item"))?.next().ok_or_else(|| AppError::new("missing", &info.path))??;
    let want = paths::resolve(root, &info.path)?;
    let dir = want.parent().unwrap_or(root);
    fs::create_dir_all(dir)?;
    let to = paths::free_path(dir, &want.file_name().unwrap_or_default().to_string_lossy(), info.dir);
    relocate(&item.path(), &to)?;
    let _ = fs::remove_dir_all(&slot);
    paths::relative(root, &to).ok_or_else(|| AppError::new("outside", info.path))
}

/// Удаляет навсегда то, что лежит дольше `days` дней. `None` — всё.
pub fn purge(root: &Path, days: Option<u32>) -> Result<usize> {
    let edge = days.map(|d| now().saturating_sub(u64::from(d) * DAY));
    let old: Vec<_> = list(root).into_iter().filter(|t| edge.is_none_or(|e| t.time < e)).collect();
    for t in &old {
        fs::remove_dir_all(slot(root, &t.id)?)?;
    }
    Ok(old.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_and_bring_back() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        fs::create_dir_all(r.join("Мир/Рыцарь")).unwrap();
        fs::write(r.join("Мир/Рыцарь/карточка.md"), "1").unwrap();
        let a = put(r, "Мир/Рыцарь").unwrap();
        assert!(!r.join("Мир/Рыцарь").exists());
        assert_eq!(list(r).len(), 1);
        fs::remove_dir(r.join("Мир")).unwrap();
        assert_eq!(restore(r, &a.id).unwrap(), "Мир/Рыцарь");
        assert_eq!(fs::read_to_string(r.join("Мир/Рыцарь/карточка.md")).unwrap(), "1");
        assert!(list(r).is_empty());
    }

    #[test]
    fn busy_place_gets_a_number() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        fs::write(r.join("a.md"), "старый").unwrap();
        let a = put(r, "a.md").unwrap();
        fs::write(r.join("a.md"), "новый").unwrap();
        assert_eq!(restore(r, &a.id).unwrap(), "a (2).md");
        assert_eq!(fs::read_to_string(r.join("a.md")).unwrap(), "новый");
    }

    #[test]
    fn only_old_things_are_purged() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        for n in ["a", "b"] {
            fs::write(r.join(n), n).unwrap();
        }
        let a = put(r, "a").unwrap();
        put(r, "b").unwrap();
        let info = home(r).join(&a.id).join("info.json");
        fs::write(&info, serde_json::to_vec(&Trashed { time: now() - 31 * DAY, ..a }).unwrap()).unwrap();
        assert_eq!(purge(r, Some(30)).unwrap(), 1);
        assert_eq!(list(r)[0].path, "b");
        assert_eq!(purge(r, None).unwrap(), 1);
    }

    #[test]
    fn service_folder_and_root_are_protected() {
        let t = tempfile::tempdir().unwrap();
        for bad in ["", "/", ".fabula", ".fabula/trash", "../x"] {
            assert_eq!(put(t.path(), bad).unwrap_err().code, "outside", "{bad}");
        }
        assert_eq!(restore(t.path(), "../..").unwrap_err().code, "outside");
    }
}
