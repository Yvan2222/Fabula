//! Папка проекта: создание, чтение списка файлов.

use crate::error::{AppError, Result};
use crate::paths::{self, SERVICE};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use walkdir::WalkDir;

/// Каталоги нового проекта, порядок такой же, как в дереве.
pub const CATALOGS: [&str; 15] = [
    "Референсы",
    "Сценарий",
    "Реплики",
    "Аудио",
    "Аудио/Музыка",
    "Аудио/Озвучка",
    "Аудио/Эффекты",
    "Аудио/Заметки",
    "Раскадровки",
    "Мир",
    "Мир/Персонажи",
    "Мир/Предметы",
    "Мир/Магия",
    "Мир/Локации",
    "Схемы",
];

/// Больше этого числа файлов за раз не читаем: иначе случайно открытый диск подвесит окно.
pub const LIMIT: usize = 20_000;

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub dir: bool,
    pub size: u64,
    pub time: u64,
}

#[derive(Debug, Serialize)]
pub struct Listing {
    pub entries: Vec<Entry>,
    pub truncated: bool,
}

pub fn millis(meta: &fs::Metadata) -> u64 {
    meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)
}

fn visible(name: &str, hidden: bool) -> bool {
    const NEVER: [&str; 6] = [SERVICE, ".git", "$RECYCLE.BIN", "System Volume Information", "desktop.ini", "Thumbs.db"];
    !NEVER.iter().any(|n| n.eq_ignore_ascii_case(name))
        && !name.ends_with(crate::files::TMP)
        && (hidden || !(name.starts_with('.') || name.starts_with("~$")))
}

pub fn list(root: &Path, hidden: bool, limit: usize) -> Result<Listing> {
    if !root.is_dir() {
        return Err(AppError::new("missing", root.to_string_lossy()));
    }
    let mut out = Listing { entries: Vec::new(), truncated: false };
    let walk = WalkDir::new(root).min_depth(1).sort_by_file_name().into_iter();
    // Недоступные папки молча пропускаем: остальной проект должен открыться.
    for item in walk.filter_entry(|e| visible(&e.file_name().to_string_lossy(), hidden)).flatten() {
        if out.entries.len() >= limit {
            out.truncated = true;
            break;
        }
        let (Some(path), Ok(meta)) = (paths::relative(root, item.path()), item.metadata()) else { continue };
        out.entries.push(Entry { path, dir: meta.is_dir(), size: if meta.is_dir() { 0 } else { meta.len() }, time: millis(&meta) });
    }
    Ok(out)
}

/// Дополняет папку каталогами проекта. Что уже есть, не трогает.
pub fn fill(root: &Path) -> Result<()> {
    for dir in CATALOGS {
        fs::create_dir_all(paths::resolve(root, dir)?)?;
    }
    Ok(())
}

pub fn create(parent: &Path, name: &str) -> Result<PathBuf> {
    paths::check_name(name)?;
    let root = parent.join(name);
    // Пустая папка с таким именем подходит: её часто создают заранее в Проводнике.
    if root.exists() && fs::read_dir(&root)?.next().is_some() {
        return Err(AppError::new("exists", name));
    }
    fs::create_dir_all(&root)?;
    fill(&root)?;
    Ok(root)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_project_has_every_catalog() {
        let t = tempfile::tempdir().unwrap();
        let root = create(t.path(), "Мой сериал").unwrap();
        let got: Vec<_> = list(&root, false, LIMIT).unwrap().entries.into_iter().map(|e| e.path).collect();
        assert_eq!(got.len(), CATALOGS.len());
        assert!(CATALOGS.iter().all(|c| got.iter().any(|g| g == c)));
    }

    #[test]
    fn create_refuses_a_folder_with_files_but_takes_an_empty_one() {
        let t = tempfile::tempdir().unwrap();
        fs::create_dir(t.path().join("Пусто")).unwrap();
        assert!(create(t.path(), "Пусто").is_ok());
        assert_eq!(create(t.path(), "Пусто").unwrap_err().code, "exists");
        assert_eq!(create(t.path(), "a/b").unwrap_err().code, "badname");
    }

    #[test]
    fn service_and_hidden_files_are_left_out() {
        let t = tempfile::tempdir().unwrap();
        for d in [".fabula/trash", ".git", "Мир"] {
            fs::create_dir_all(t.path().join(d)).unwrap();
        }
        for f in [".скрытый", "Thumbs.db", "план.md", ".fabula/x.md"] {
            fs::write(t.path().join(f), "x").unwrap();
        }
        let names = |hidden| list(t.path(), hidden, LIMIT).unwrap().entries.into_iter().map(|e| e.path).collect::<Vec<_>>();
        assert_eq!(names(false), ["Мир", "план.md"]);
        assert_eq!(names(true), [".скрытый", "Мир", "план.md"]);
    }

    #[test]
    fn huge_folder_is_cut_and_says_so() {
        let t = tempfile::tempdir().unwrap();
        for i in 0..12 {
            fs::write(t.path().join(format!("{i}.md")), "").unwrap();
        }
        let got = list(t.path(), false, 10).unwrap();
        assert_eq!((got.entries.len(), got.truncated), (10, true));
        assert_eq!(list(&t.path().join("нет"), false, 10).unwrap_err().code, "missing");
    }
}
