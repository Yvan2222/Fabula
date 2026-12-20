//! Копии текстов проекта: `.fabula/copies/2026-12-20_15-30-05.zip`.
//! Картинки, звук и видео в копию не входят, иначе она занимала бы гигабайты.

use crate::error::{AppError, Result};
use crate::files::write_atomic;
use crate::paths::{self, SERVICE};
use crate::project;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Path, PathBuf};
use zip::write::SimpleFileOptions;

const NAME: &str = "%Y-%m-%d_%H-%M-%S";
const FILE_LIMIT: u64 = 4 * 1024 * 1024;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Copy {
    pub id: String,
    pub files: usize,
    pub size: u64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Change {
    pub path: String,
    /// `changed` — текст с тех пор менялся, `deleted` — файла в проекте уже нет.
    pub state: &'static str,
}

fn home(root: &Path) -> PathBuf {
    root.join(SERVICE).join("copies")
}

pub fn is_text(path: &str) -> bool {
    let ext = path.rsplit_once('.').map_or(String::new(), |(_, e)| e.to_lowercase());
    ["md", "txt", "json", "fountain", "csv", "srt"].contains(&ext.as_str())
}

type Texts = BTreeMap<String, Vec<u8>>;

fn current(root: &Path) -> Result<Texts> {
    let list = project::list(root, false, usize::MAX)?;
    let files = list.entries.into_iter().filter(|e| !e.dir && is_text(&e.path) && e.size <= FILE_LIMIT);
    Ok(files.filter_map(|e| Some((e.path.clone(), fs::read(paths::resolve(root, &e.path).ok()?).ok()?))).collect())
}

fn file_of(root: &Path, id: &str) -> Result<PathBuf> {
    chrono::NaiveDateTime::parse_from_str(id, NAME).map_err(|_| AppError::new("badcopy", id))?;
    Ok(home(root).join(format!("{id}.zip")))
}

fn load(root: &Path, id: &str) -> Result<Texts> {
    let mut zip = zip::ZipArchive::new(Cursor::new(fs::read(file_of(root, id)?)?))?;
    let mut out = Texts::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i)?;
        let mut body = Vec::new();
        f.read_to_end(&mut body)?;
        out.insert(f.name().to_owned(), body);
    }
    Ok(out)
}

fn ids(root: &Path) -> Vec<String> {
    let Ok(dir) = fs::read_dir(home(root)) else { return Vec::new() };
    let names = dir.flatten().map(|e| e.file_name().to_string_lossy().into_owned());
    let mut v: Vec<_> = names.filter_map(|n| n.strip_suffix(".zip").map(str::to_owned)).filter(|id| file_of(root, id).is_ok()).collect();
    v.sort_by(|a, b| b.cmp(a));
    v
}

pub fn list(root: &Path) -> Vec<Copy> {
    let one = |id: String| {
        let path = file_of(root, &id).ok()?;
        let zip = zip::ZipArchive::new(fs::File::open(&path).ok()?).ok()?;
        Some(Copy { files: zip.len(), size: fs::metadata(&path).ok()?.len(), id })
    };
    ids(root).into_iter().filter_map(one).collect()
}

/// Новая копия. Если с прошлого раза ничего не изменилось, не создаёт.
pub fn make(root: &Path, keep: usize) -> Result<Option<String>> {
    let now = current(root)?;
    let old = ids(root);
    if now.is_empty() || old.first().is_some_and(|id| load(root, id).is_ok_and(|t| t == now)) {
        return Ok(None);
    }
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, body) in &now {
        zip.start_file(name.as_str(), SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated))?;
        zip.write_all(body)?;
    }
    let body = zip.finish()?.into_inner();
    // Новая копия всегда позже прошлой, даже если они сделаны в одну секунду или часы перевели назад:
    // иначе при чистке старых удалилась бы она.
    let last = old.first().and_then(|id| chrono::NaiveDateTime::parse_from_str(id, NAME).ok());
    let after = last.map(|t| t + chrono::Duration::seconds(1));
    let now_at = chrono::Local::now().naive_local();
    let id = after.map_or(now_at, |t| t.max(now_at)).format(NAME).to_string();
    fs::create_dir_all(home(root))?;
    write_atomic(&file_of(root, &id)?, &body)?;
    for extra in ids(root).iter().skip(keep.max(1)) {
        fs::remove_file(file_of(root, extra)?)?;
    }
    Ok(Some(id))
}

/// Одна копия в день.
pub fn daily(root: &Path, keep: usize) -> Result<Option<String>> {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    if ids(root).first().is_some_and(|id| id.starts_with(&today)) {
        Ok(None)
    } else {
        make(root, keep)
    }
}

pub fn changes(root: &Path, id: &str) -> Result<Vec<Change>> {
    let now = current(root)?;
    Ok(load(root, id)?
        .into_iter()
        .filter_map(|(path, body)| match now.get(&path) {
            Some(b) if *b == body => None,
            Some(_) => Some(Change { path, state: "changed" }),
            None => Some(Change { path, state: "deleted" }),
        })
        .collect())
}

pub fn read(root: &Path, id: &str, path: &str) -> Result<String> {
    let body = load(root, id)?.remove(path).ok_or_else(|| AppError::new("missing", path))?;
    Ok(String::from_utf8_lossy(&body).replace("\r\n", "\n"))
}

/// Возвращает выбранные файлы (или все). Перед этим сохраняет нынешние тексты отдельной копией.
/// Новые файлы, которых в копии нет, остаются на месте.
pub fn restore(root: &Path, id: &str, only: Option<&[String]>, keep: usize) -> Result<Vec<String>> {
    let texts = load(root, id)?;
    make(root, keep.max(ids(root).len() + 1))?;
    let mut out = Vec::new();
    for (path, body) in texts {
        if only.is_some_and(|o| !o.contains(&path)) {
            continue;
        }
        let to = paths::resolve(root, &path)?;
        if fs::read(&to).is_ok_and(|b| b == body) {
            continue;
        }
        if let Some(dir) = to.parent() {
            fs::create_dir_all(dir)?;
        }
        write_atomic(&to, &body)?;
        out.push(path);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(r: &Path, p: &str, s: &str) {
        let p = r.join(p);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, s).unwrap();
    }

    #[test]
    fn copy_holds_texts_only_and_skips_when_nothing_changed() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        assert_eq!(make(r, 5).unwrap(), None, "пустой проект копировать незачем");
        put(r, "Сценарий/план.md", "1");
        put(r, "Референсы/а.png", "картинка");
        let id = make(r, 5).unwrap().unwrap();
        assert_eq!(list(r)[0].files, 1);
        assert_eq!(read(r, &id, "Сценарий/план.md").unwrap(), "1");
        assert_eq!(make(r, 5).unwrap(), None);
        put(r, "Сценарий/план.md", "2");
        assert_eq!(daily(r, 5).unwrap(), None, "сегодня копия уже есть");
        assert!(make(r, 5).unwrap().is_some());
    }

    #[test]
    fn restore_one_file_and_keep_the_present_text() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        put(r, "а.md", "было");
        put(r, "б.md", "было");
        let id = make(r, 1).unwrap().unwrap();
        put(r, "а.md", "стало");
        fs::remove_file(r.join("б.md")).unwrap();
        put(r, "новый.md", "новый");
        assert_eq!(
            changes(r, &id).unwrap(),
            [Change { path: "а.md".into(), state: "changed" }, Change { path: "б.md".into(), state: "deleted" }]
        );
        assert_eq!(restore(r, &id, Some(&["а.md".into()]), 1).unwrap(), ["а.md"]);
        assert_eq!(fs::read_to_string(r.join("а.md")).unwrap(), "было");
        assert!(!r.join("б.md").exists());
        assert_eq!(read(r, &list(r)[0].id, "а.md").unwrap(), "стало", "нынешний текст тоже сохранён");
        assert_eq!(restore(r, &id, None, 1).unwrap(), ["б.md"]);
        assert!(r.join("новый.md").exists());
    }

    #[test]
    fn old_copies_are_dropped_and_foreign_files_ignored() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        for i in 0..5 {
            put(r, "а.md", &i.to_string());
            make(r, 3).unwrap().unwrap();
        }
        put(r, ".fabula/copies/моё.zip", "x");
        assert_eq!(list(r).len(), 3);
        assert_eq!(read(r, &list(r)[0].id, "а.md").unwrap(), "4");
        assert_eq!(read(r, "../../x", "а.md").unwrap_err().code, "badcopy");
    }
}
