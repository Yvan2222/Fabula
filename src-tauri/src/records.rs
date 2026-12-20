//! Записи схем и карточек: имя папки по названию, чтение и запись `.json`, начало текста.

use crate::error::{AppError, Result};
use crate::files::write_atomic;
use crate::paths;
use serde::Serialize;
use serde_json::{Map, Value};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

/// Длина имени папки. Полное название хранится в `нода.json`, а пути остаются короткими: у Windows на них предел.
pub const FOLDER: usize = 60;

/// Имя папки для названия ноды или карточки. «Кто там?» в Windows папкой быть не может, поэтому лишние знаки убираем.
pub fn folder_for(title: &str) -> String {
    let swapped: String = title
        .chars()
        .filter_map(|c| match c {
            ':' => Some('.'),
            '"' => Some('\''),
            '/' | '\\' | '|' => Some('-'),
            '<' | '>' | '?' | '*' => None,
            c if c.is_control() => Some(' '),
            c => Some(c),
        })
        .collect();
    let short: String = swapped.trim().chars().take(FOLDER).collect();
    let name = short.trim_matches([' ', '.']).to_owned();
    match paths::check_name(&name) {
        Ok(()) => name,
        Err(_) if name.is_empty() => "Без названия".into(),
        Err(_) => format!("{name}_"),
    }
}

/// Папка всё ещё носит имя, которое дала ей программа. Если её переименовали в Проводнике, верим папке.
pub fn keeps_title(folder: &str, title: &str) -> bool {
    let want = folder_for(title);
    let tail = folder.strip_prefix(want.as_str());
    tail.is_some_and(|t| t.is_empty() || t.strip_prefix(" (").and_then(|t| t.strip_suffix(')')).is_some_and(|n| n.parse::<u32>().is_ok()))
}

pub fn load_map(file: &Path) -> Option<Map<String, Value>> {
    let text = fs::read_to_string(file).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

pub fn save_json(file: &Path, value: &impl Serialize) -> Result<()> {
    let body = serde_json::to_vec_pretty(value).map_err(|e| AppError::new("badjson", e.to_string()))?;
    write_atomic(file, &body)
}

pub fn text_of<'a>(map: &'a Map<String, Value>, key: &str) -> &'a str {
    map.get(key).and_then(Value::as_str).unwrap_or("")
}

/// Первые слова текста без знаков разметки. Заголовок берём, только если другого текста нет.
pub fn brief(file: &Path) -> String {
    let mut head = Vec::new();
    if fs::File::open(file).and_then(|f| f.take(4096).read_to_end(&mut head)).is_err() {
        return String::new();
    }
    // Обрезанную посреди буквы запись не показываем.
    let text = String::from_utf8_lossy(&head);
    let mut title = "";
    let mut out = String::new();
    for line in text.trim_start_matches('\u{feff}').lines().map(str::trim) {
        if let Some(h) = line.strip_prefix('#') {
            if title.is_empty() {
                title = h.trim_start_matches('#').trim();
            }
            continue;
        }
        let line = line.trim_start_matches(['>', '-', '*', '+', ' ']).trim_start_matches("[ ]").trim_start_matches("[x]").trim();
        if line.is_empty() {
            if out.is_empty() {
                continue;
            }
            break;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(line);
        if out.chars().count() > 200 {
            break;
        }
    }
    let raw = if out.is_empty() { title } else { &out };
    raw.replace("**", "").replace(['*', '`', '\u{fffd}'], "").chars().take(200).collect()
}

/// Папки внутри `dir` по имени. Ссылки на папки не открываем: они могли бы ходить по кругу.
pub fn folders(dir: &Path) -> Vec<(String, PathBuf)> {
    let Ok(items) = fs::read_dir(dir) else { return Vec::new() };
    let mut out: Vec<_> = items
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| (e.file_name().to_string_lossy().into_owned(), e.path()))
        .filter(|(n, _)| !n.starts_with('.'))
        .collect();
    out.sort();
    out
}

pub fn check_title(title: &str) -> Result<&str> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 || title.chars().any(char::is_control) {
        return Err(AppError::new("badtitle", title));
    }
    Ok(title)
}

/// Запись для правки. Повреждённую не затираем, а откладываем рядом: `нода.json` → `нода.broken.json`.
pub fn own_map(file: &Path) -> Result<Map<String, Value>> {
    if let Some(map) = load_map(file) {
        return Ok(map);
    }
    if file.exists() {
        fs::rename(file, file.with_extension("broken.json"))?;
    }
    Ok(Map::new())
}

/// Новое название: вместе с ним меняется и папка. Возвращает, где она теперь.
pub fn retitle(dir: PathBuf, title: &str) -> Result<PathBuf> {
    let folder = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    if keeps_title(&folder, title) {
        return Ok(dir);
    }
    let want = folder_for(title);
    let plain = dir.with_file_name(&want);
    // Смена регистра букв: в Windows занятым окажется та же самая папка.
    let to = if paths::same_file(&dir, &plain) { plain } else { paths::free_path(dir.parent().unwrap_or(Path::new("")), &want, true) };
    fs::rename(&dir, &to)?;
    Ok(to)
}
