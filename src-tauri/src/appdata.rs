//! Настройки программы и папки «Языки» и «Темы».

use crate::error::{AppError, Result};
use crate::files::write_atomic;
use crate::paths;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize)]
pub struct DataFile {
    /// Имя без `.json`.
    pub name: String,
    pub text: String,
}

/// Папки лежат рядом с программой. Если туда нельзя писать (установка для всех
/// пользователей), берём папку данных программы.
pub fn base(near: Option<PathBuf>, fallback: PathBuf) -> PathBuf {
    let writable = |dir: &PathBuf| {
        let probe = dir.join(".fabula-probe");
        let ok = fs::write(&probe, "").is_ok();
        let _ = fs::remove_file(probe);
        ok
    };
    near.filter(writable).unwrap_or(fallback)
}

pub fn read_all(dir: &Path) -> Vec<DataFile> {
    let Ok(items) = fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<_> = items
        .flatten()
        .filter_map(|e| {
            let file = e.file_name().to_string_lossy().into_owned();
            let name = file.strip_suffix(".json").or_else(|| file.strip_suffix(".JSON"))?.to_owned();
            let text = fs::read_to_string(e.path()).ok()?;
            Some(DataFile { name, text: text.trim_start_matches('\u{feff}').to_owned() })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn check_json(text: &str) -> Result<()> {
    match serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')) {
        Ok(serde_json::Value::Object(_)) => Ok(()),
        Ok(_) => Err(AppError::new("badjson", "{}")),
        Err(e) => Err(AppError::new("badjson", format!("{}:{}", e.line(), e.column()))),
    }
}

/// Кладёт файл под свободным именем и возвращает это имя.
pub fn add(dir: &Path, name: &str, text: &str) -> Result<String> {
    check_json(text)?;
    let file = format!("{name}.json");
    paths::check_name(&file)?;
    fs::create_dir_all(dir)?;
    let to = paths::free_path(dir, &file, false);
    write_atomic(&to, text.as_bytes())?;
    Ok(to.file_stem().unwrap_or_default().to_string_lossy().into_owned())
}

pub fn add_file(dir: &Path, from: &Path) -> Result<String> {
    let text = fs::read_to_string(from).map_err(|e| match e.kind() {
        std::io::ErrorKind::InvalidData => AppError::new("badjson", "UTF-8"),
        _ => e.into(),
    })?;
    add(dir, &from.file_stem().unwrap_or_default().to_string_lossy(), &text)
}

pub fn remove(dir: &Path, name: &str) -> Result<()> {
    let file = format!("{name}.json");
    paths::check_name(&file)?;
    Ok(fs::remove_file(dir.join(file))?)
}

/// Испорченный файл настроек откладывает в сторону, программа запускается с обычными.
pub fn load_settings(path: &Path) -> Option<String> {
    let text = fs::read_to_string(path).ok()?;
    if check_json(&text).is_ok() {
        return Some(text);
    }
    let _ = fs::rename(path, path.with_extension("broken.json"));
    None
}

pub fn save_settings(path: &Path, text: &str) -> Result<()> {
    check_json(text)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    write_atomic(path, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn languages_are_added_listed_removed() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("Языки");
        assert!(read_all(&dir).is_empty());
        assert_eq!(add(&dir, "Мой перевод", "{\"a\":\"b\"}").unwrap(), "Мой перевод");
        assert_eq!(add(&dir, "Мой перевод", "{}").unwrap(), "Мой перевод (2)");
        assert_eq!(add(&dir, "x", "{\"a\":").unwrap_err().code, "badjson");
        assert_eq!(add(&dir, "x", "[]").unwrap_err().code, "badjson");
        assert_eq!(add(&dir, "../x", "{}").unwrap_err().code, "badname");
        fs::write(dir.join("заметка.txt"), "").unwrap();
        fs::write(dir.join("блокнот.json"), "\u{feff}{}").unwrap();
        let all = read_all(&dir);
        assert_eq!(all.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["Мой перевод", "Мой перевод (2)", "блокнот"]);
        assert_eq!(all[2].text, "{}");
        remove(&dir, "Мой перевод (2)").unwrap();
        assert_eq!(read_all(&dir).len(), 2);
    }

    #[test]
    fn broken_settings_do_not_stop_the_program() {
        let t = tempfile::tempdir().unwrap();
        let p = t.path().join("a/settings.json");
        assert!(load_settings(&p).is_none());
        save_settings(&p, "{\"x\":1}").unwrap();
        assert_eq!(load_settings(&p).unwrap(), "{\"x\":1}");
        fs::write(&p, "{\"x\":").unwrap();
        assert!(load_settings(&p).is_none());
        assert!(t.path().join("a/settings.broken.json").exists());
    }

    #[test]
    fn falls_back_when_program_folder_is_closed() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(base(Some(t.path().into()), "/x".into()), t.path());
        assert_eq!(base(Some(t.path().join("нет")), "/x".into()), Path::new("/x"));
        assert_eq!(base(None, "/x".into()), Path::new("/x"));
    }
}
