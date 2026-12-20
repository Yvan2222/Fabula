//! Работа с файлами проекта: текст, создание, переименование, перенос, добавление извне.

use crate::error::{AppError, Result};
use crate::paths;
use crate::project::millis;
use serde::{Deserialize, Serialize};
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// Хвост временного файла: сначала пишем рядом, потом подменяем. Сбой посреди записи не портит сценарий.
pub const TMP: &str = ".fabula-tmp";
const TEXT_LIMIT: u64 = 16 * 1024 * 1024;

#[derive(Debug, Serialize)]
pub struct TextDoc {
    pub text: String,
    pub hash: String,
    pub encoding: &'static str,
    pub time: u64,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Moved {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Import {
    Copy,
    Move,
}

fn digest(bytes: &[u8]) -> String {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:016x}", h.finish())
}

fn decode(bytes: &[u8]) -> Result<(String, &'static str)> {
    if let Some((enc, skip)) = encoding_rs::Encoding::for_bom(bytes) {
        let (text, bad) = enc.decode_without_bom_handling(&bytes[skip..]);
        return if bad { Err(AppError::new("notext", enc.name())) } else { Ok((text.into_owned(), enc.name())) };
    }
    if bytes.contains(&0) {
        return Err(AppError::new("notext", "NUL"));
    }
    match std::str::from_utf8(bytes) {
        Ok(text) => Ok((text.to_owned(), "UTF-8")),
        // Старые русские тексты из Блокнота.
        Err(_) => Ok((encoding_rs::WINDOWS_1251.decode(bytes).0.into_owned(), "windows-1251")),
    }
}

pub fn read_text(root: &Path, rel: &str) -> Result<TextDoc> {
    let path = paths::resolve(root, rel)?;
    let meta = fs::metadata(&path)?;
    if meta.is_dir() {
        return Err(AppError::new("notext", rel));
    }
    if meta.len() > TEXT_LIMIT {
        return Err(AppError::new("toobig", rel));
    }
    let bytes = fs::read(&path)?;
    let (text, encoding) = decode(&bytes)?;
    // Редактор работает с одним видом перевода строки, при записи вернём как было.
    Ok(TextDoc { text: text.replace("\r\n", "\n"), hash: digest(&bytes), encoding, time: millis(&meta) })
}

pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    let dir = path.parent().ok_or_else(|| AppError::new("outside", path.to_string_lossy()))?;
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let tmp = dir.join(format!(".{name}{TMP}"));
    let done = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        fs::rename(&tmp, path)
    })();
    if done.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    Ok(done?)
}

/// `expected` — отпечаток, с которым файл открывали. Если на диске уже другое, не затираем чужую правку.
/// `None` — записать в любом случае.
pub fn write_text(root: &Path, rel: &str, text: &str, expected: Option<&str>) -> Result<String> {
    let path = paths::resolve(root, rel)?;
    let old = match fs::read(&path) {
        Ok(b) => Some(b),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(e.into()),
    };
    if let Some(want) = expected {
        match &old {
            None => return Err(AppError::new("missing", rel)),
            Some(b) if digest(b) != want => return Err(AppError::new("conflict", rel)),
            _ => {}
        }
    }
    let old = old.unwrap_or_default();
    let mut body = text.replace("\r\n", "\n");
    if old.windows(2).any(|w| w == b"\r\n") {
        body = body.replace('\n', "\r\n");
    }
    let mut bytes = if old.starts_with(b"\xEF\xBB\xBF") { b"\xEF\xBB\xBF".to_vec() } else { Vec::new() };
    bytes.extend_from_slice(body.as_bytes());
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    write_atomic(&path, &bytes)?;
    Ok(digest(&bytes))
}

fn child(root: &Path, dir: &str, name: &str) -> Result<PathBuf> {
    paths::check_name(name)?;
    let dir = paths::resolve(root, dir)?;
    if !dir.is_dir() {
        return Err(AppError::new("missing", dir.to_string_lossy()));
    }
    let path = dir.join(name);
    if path.symlink_metadata().is_ok() {
        return Err(AppError::new("exists", name));
    }
    Ok(path)
}

fn rel_of(root: &Path, path: &Path) -> Result<String> {
    paths::relative(root, path).ok_or_else(|| AppError::new("outside", path.to_string_lossy()))
}

pub fn create(root: &Path, dir: &str, name: &str, is_dir: bool) -> Result<String> {
    let path = child(root, dir, name)?;
    if is_dir {
        fs::create_dir(&path)?;
    } else {
        fs::OpenOptions::new().write(true).create_new(true).open(&path)?;
    }
    rel_of(root, &path)
}

pub fn rename(root: &Path, rel: &str, name: &str) -> Result<String> {
    paths::check_name(name)?;
    let from = paths::resolve(root, rel)?;
    if from == root {
        return Err(AppError::new("outside", rel));
    }
    let to = from.with_file_name(name);
    if from != to {
        // Смена только регистра букв в Windows находит сам файл, это не помеха.
        if to.symlink_metadata().is_ok() && !paths::same_file(&from, &to) {
            return Err(AppError::new("exists", name));
        }
        fs::rename(&from, &to)?;
    }
    rel_of(root, &to)
}

/// Переносит в папку `dir`. Сначала проверяет всё, потом двигает: половина файлов на новом месте хуже отказа.
pub fn move_to(root: &Path, rels: &[String], dir: &str) -> Result<Vec<Moved>> {
    let target = paths::resolve(root, dir)?;
    if !target.is_dir() {
        return Err(AppError::new("missing", dir));
    }
    let mut plan = Vec::new();
    for rel in rels {
        let from = paths::resolve(root, rel)?;
        if from == root || target.starts_with(&from) {
            return Err(AppError::new("intoself", rel));
        }
        from.symlink_metadata()?;
        let to = target.join(from.file_name().unwrap_or_default());
        if from == to {
            continue;
        }
        if to.symlink_metadata().is_ok() || plan.iter().any(|(_, t)| *t == to) {
            return Err(AppError::new("exists", to.file_name().unwrap_or_default().to_string_lossy()));
        }
        plan.push((from, to));
    }
    let mut out = Vec::new();
    for (from, to) in plan {
        fs::rename(&from, &to)?;
        out.push(Moved { from: rel_of(root, &from)?, to: rel_of(root, &to)? });
    }
    Ok(out)
}

pub fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    if !fs::metadata(from)?.is_dir() {
        return fs::copy(from, to).map(|_| ());
    }
    // Список берём до создания новой папки, чтобы копия внутри себя не росла бесконечно.
    let items: Vec<_> = fs::read_dir(from)?.collect::<std::io::Result<_>>()?;
    fs::create_dir_all(to)?;
    for item in items {
        copy_tree(&item.path(), &to.join(item.file_name()))?;
    }
    Ok(())
}

fn remove_any(path: &Path) -> std::io::Result<()> {
    if path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

/// Переносит даже между дисками: там простое переименование не работает.
pub fn relocate(from: &Path, to: &Path) -> Result<()> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if let Err(e) = copy_tree(from, to) {
        let _ = remove_any(to);
        return Err(e.into());
    }
    Ok(remove_any(from)?)
}

pub fn duplicate(root: &Path, rel: &str) -> Result<String> {
    let from = paths::resolve(root, rel)?;
    if from == root {
        return Err(AppError::new("outside", rel));
    }
    let name = from.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let to = paths::free_path(from.parent().unwrap_or(root), &name, from.is_dir());
    if let Err(e) = copy_tree(&from, &to) {
        let _ = remove_any(&to);
        return Err(e.into());
    }
    rel_of(root, &to)
}

/// Файлы из Проводника. Одинаковые имена получают номер, ничего не затирается.
pub fn import(root: &Path, sources: &[PathBuf], dir: &str, mode: Import) -> Result<Vec<String>> {
    let target = paths::resolve(root, dir)?;
    fs::create_dir_all(&target)?;
    let mut out = Vec::new();
    for from in sources {
        let is_dir = fs::metadata(from)?.is_dir();
        if target.starts_with(from) {
            return Err(AppError::new("intoself", from.to_string_lossy()));
        }
        if from.parent().is_some_and(|p| paths::same_file(p, &target)) {
            continue; // файл уже лежит здесь
        }
        let Some(name) = from.file_name() else { return Err(AppError::new("badname", from.to_string_lossy())) };
        let to = paths::free_path(&target, &name.to_string_lossy(), is_dir);
        match mode {
            Import::Move => relocate(from, &to)?,
            Import::Copy => {
                if let Err(e) = copy_tree(from, &to) {
                    let _ = remove_any(&to);
                    return Err(e.into());
                }
            }
        }
        out.push(rel_of(root, &to)?);
    }
    Ok(out)
}

/// Что лежит в папке, которую принесли из Проводника: по файлам программа решает, раскадровка это или звуки.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Source {
    pub path: String,
    pub dir: bool,
    pub files: Vec<String>,
}

pub fn look(sources: &[PathBuf]) -> Result<Vec<Source>> {
    let mut out = Vec::new();
    for path in sources {
        let dir = fs::metadata(path)?.is_dir();
        let mut files = Vec::new();
        if dir {
            let items = fs::read_dir(path)?.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_file()));
            files = items.take(5000).map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| !n.starts_with('.')).collect();
            files.sort();
        }
        out.push(Source { path: path.to_string_lossy().into_owned(), dir, files });
    }
    Ok(out)
}

/// Одинаковое содержимое. Большие файлы сверяем по размеру и трём кускам: начало, середина, конец.
pub fn same_bytes(a: &Path, b: &Path) -> std::io::Result<bool> {
    const PIECE: u64 = 1024 * 1024;
    const WHOLE: u64 = 64 * PIECE;
    let (ma, mb) = (fs::metadata(a)?, fs::metadata(b)?);
    if !ma.is_file() || !mb.is_file() || ma.len() != mb.len() {
        return Ok(false);
    }
    let len = ma.len();
    if len <= WHOLE {
        return Ok(fs::read(a)? == fs::read(b)?);
    }
    let (mut fa, mut fb) = (fs::File::open(a)?, fs::File::open(b)?);
    let (mut x, mut y) = (vec![0; PIECE as usize], vec![0; PIECE as usize]);
    for at in [0, len / 2, len - PIECE] {
        fa.seek(SeekFrom::Start(at))?;
        fb.seek(SeekFrom::Start(at))?;
        fa.read_exact(&mut x)?;
        fb.read_exact(&mut y)?;
        if x != y {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Приносит файл или папку, чтобы закрепить. Что уже лежит в проекте, остаётся на месте,
/// а тот же самый файл второй раз не копируется.
pub fn adopt(root: &Path, from: &Path, dir: &str, mode: Import) -> Result<String> {
    if let (Ok(home), Ok(real)) = (root.canonicalize(), from.canonicalize()) {
        if let Some(rel) = paths::relative(&home, &real).filter(|r| !r.is_empty()) {
            return if rel.split('/').any(|p| p.eq_ignore_ascii_case(paths::SERVICE)) {
                Err(AppError::new("outside", rel))
            } else {
                Ok(rel)
            };
        }
    }
    let name = from.file_name().ok_or_else(|| AppError::new("badname", from.to_string_lossy()))?;
    let same = paths::resolve(root, dir)?.join(name);
    if same_bytes(from, &same).unwrap_or(false) {
        return rel_of(root, &same);
    }
    import(root, &[from.to_path_buf()], dir, mode)?.pop().ok_or_else(|| AppError::new("missing", from.to_string_lossy()))
}

/// Картинка из буфера обмена.
pub fn put(root: &Path, dir: &str, name: &str, bytes: &[u8]) -> Result<String> {
    paths::check_name(name)?;
    let target = paths::resolve(root, dir)?;
    fs::create_dir_all(&target)?;
    let path = paths::free_path(&target, name, false);
    write_atomic(&path, bytes)?;
    rel_of(root, &path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proj(files: &[(&str, &[u8])]) -> tempfile::TempDir {
        let t = tempfile::tempdir().unwrap();
        for (p, b) in files {
            let p = t.path().join(p);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, b).unwrap();
        }
        t
    }
    fn names(dir: &Path) -> Vec<String> {
        let mut v: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }

    #[test]
    fn save_and_read_back() {
        let t = proj(&[("Сценарий/план.md", "Привет".as_bytes())]);
        let d = read_text(t.path(), "Сценарий/план.md").unwrap();
        assert_eq!((d.text.as_str(), d.encoding), ("Привет", "UTF-8"));
        let h = write_text(t.path(), "Сценарий/план.md", "Пока\nконец", Some(&d.hash)).unwrap();
        let d = read_text(t.path(), "Сценарий/план.md").unwrap();
        assert_eq!((d.text.as_str(), d.hash), ("Пока\nконец", h));
        assert_eq!(names(&t.path().join("Сценарий")), ["план.md"], "временный файл убран");
    }

    #[test]
    fn foreign_edit_is_never_overwritten() {
        let t = proj(&[("a.md", b"1")]);
        let d = read_text(t.path(), "a.md").unwrap();
        fs::write(t.path().join("a.md"), "чужое").unwrap();
        assert_eq!(write_text(t.path(), "a.md", "моё", Some(&d.hash)).unwrap_err().code, "conflict");
        assert_eq!(fs::read_to_string(t.path().join("a.md")).unwrap(), "чужое");
        write_text(t.path(), "a.md", "моё", None).unwrap();
        assert_eq!(fs::read_to_string(t.path().join("a.md")).unwrap(), "моё");
        fs::remove_file(t.path().join("a.md")).unwrap();
        assert_eq!(write_text(t.path(), "a.md", "моё", Some(&d.hash)).unwrap_err().code, "missing");
    }

    #[test]
    fn line_ends_and_bom_survive() {
        let t = proj(&[("w.txt", b"\xEF\xBB\xBFa\r\nb\r\n")]);
        let d = read_text(t.path(), "w.txt").unwrap();
        assert_eq!(d.text, "a\nb\n");
        write_text(t.path(), "w.txt", "a\nb\nc\n", Some(&d.hash)).unwrap();
        assert_eq!(fs::read(t.path().join("w.txt")).unwrap(), b"\xEF\xBB\xBFa\r\nb\r\nc\r\n");
    }

    #[test]
    fn old_encodings_open_and_binary_does_not() {
        let cp = encoding_rs::WINDOWS_1251.encode("Старый текст").0.into_owned();
        let utf16: Vec<u8> = [0xFF, 0xFE].into_iter().chain("Да".encode_utf16().flat_map(u16::to_le_bytes)).collect();
        let t = proj(&[("old.txt", &cp), ("u16.txt", &utf16), ("x.txt", b"\x00\x01\x02"), ("пусто.md", b"")]);
        let d = read_text(t.path(), "old.txt").unwrap();
        assert_eq!((d.text.as_str(), d.encoding), ("Старый текст", "windows-1251"));
        assert_eq!(read_text(t.path(), "u16.txt").unwrap().text, "Да");
        assert_eq!(read_text(t.path(), "x.txt").unwrap_err().code, "notext");
        assert_eq!(read_text(t.path(), "пусто.md").unwrap().text, "");
        write_text(t.path(), "old.txt", "Новый", Some(&d.hash)).unwrap();
        assert_eq!(fs::read_to_string(t.path().join("old.txt")).unwrap(), "Новый");
    }

    #[test]
    fn create_rename_keep_neighbours() {
        let t = proj(&[("Мир/б.md", b"b")]);
        assert_eq!(create(t.path(), "Мир", "а.md", false).unwrap(), "Мир/а.md");
        assert_eq!(create(t.path(), "Мир", "а.md", false).unwrap_err().code, "exists");
        assert_eq!(create(t.path(), "Мир", "Магия", true).unwrap(), "Мир/Магия");
        assert_eq!(create(t.path(), "нет", "а.md", false).unwrap_err().code, "missing");
        assert_eq!(rename(t.path(), "Мир/а.md", "б.md").unwrap_err().code, "exists");
        assert_eq!(fs::read(t.path().join("Мир/б.md")).unwrap(), b"b");
        assert_eq!(rename(t.path(), "Мир/а.md", "а.md").unwrap(), "Мир/а.md");
        assert_eq!(rename(t.path(), "Мир/а.md", "А.md").unwrap(), "Мир/А.md");
        assert_eq!(rename(t.path(), "", "x").unwrap_err().code, "outside");
    }

    #[test]
    fn move_is_all_or_nothing() {
        let t = proj(&[("a.md", b"a"), ("b.md", b"b"), ("П/b.md", b"old"), ("П/В/c.md", b"c")]);
        let both = ["a.md".to_string(), "b.md".to_string()];
        assert_eq!(move_to(t.path(), &both, "П").unwrap_err().code, "exists");
        assert_eq!(names(t.path()), ["a.md", "b.md", "П"]);
        assert_eq!(move_to(t.path(), &both[..1], "П").unwrap(), [Moved { from: "a.md".into(), to: "П/a.md".into() }]);
        for into in ["П", "П/В"] {
            assert_eq!(move_to(t.path(), &["П".into()], into).unwrap_err().code, "intoself");
        }
        assert_eq!(move_to(t.path(), &["П/a.md".into()], "П").unwrap(), []);
    }

    #[test]
    fn import_copies_moves_and_numbers() {
        let out = proj(&[("меч.png", b"1"), ("набор/а.png", b"2"), ("набор/б/в.png", b"3")]);
        let t = proj(&[("Референсы/меч.png", b"0")]);
        let src = [out.path().join("меч.png"), out.path().join("набор")];
        assert_eq!(import(t.path(), &src, "Референсы", Import::Copy).unwrap(), ["Референсы/меч (2).png", "Референсы/набор"]);
        assert_eq!(fs::read(t.path().join("Референсы/набор/б/в.png")).unwrap(), b"3");
        assert!(src[0].exists());
        import(t.path(), &src[..1], "Раскадровки", Import::Move).unwrap();
        assert!(!src[0].exists());
        // тот же файл из той же папки не плодит копии, проект в себя не кладётся
        let own = [t.path().join("Референсы/меч.png")];
        assert!(import(t.path(), &own, "Референсы", Import::Copy).unwrap().is_empty());
        assert_eq!(import(t.path(), &[t.path().to_path_buf()], "Референсы", Import::Copy).unwrap_err().code, "intoself");
    }

    #[test]
    fn duplicate_file_and_folder() {
        let t = proj(&[("П/a.md", b"a")]);
        assert_eq!(duplicate(t.path(), "П/a.md").unwrap(), "П/a (2).md");
        assert_eq!(duplicate(t.path(), "П").unwrap(), "П (2)");
        assert_eq!(names(&t.path().join("П (2)")), ["a (2).md", "a.md"]);
    }

    #[test]
    fn pinned_files_are_not_copied_twice() {
        let t = proj(&[("Референсы/замок.png", b"1"), ("Мир/свой.png", b"2")]);
        let out = proj(&[("замок.png", b"1"), ("другой/замок.png", b"9"), ("кадры/001.png", b"a"), ("кадры/002.png", b"b")]);
        let (r, o) = (t.path(), out.path());
        let take = |p: &str| adopt(r, &o.join(p), "Референсы", Import::Copy).unwrap();
        assert_eq!(take("замок.png"), "Референсы/замок.png", "такой файл уже есть");
        assert_eq!(take("другой/замок.png"), "Референсы/замок (2).png", "имя то же, рисунок другой");
        assert_eq!(adopt(r, &r.join("Мир/свой.png"), "Референсы", Import::Move).unwrap(), "Мир/свой.png", "свой файл не двигаем");
        assert_eq!(adopt(r, &o.join("кадры"), "Раскадровки", Import::Copy).unwrap(), "Раскадровки/кадры");
        assert_eq!(names(&r.join("Раскадровки/кадры")), ["001.png", "002.png"]);
        let seen = look(&[o.join("кадры"), o.join("замок.png")]).unwrap();
        assert_eq!((seen[0].dir, seen[0].files.len(), seen[1].dir), (true, 2, false));
        assert_eq!(put(r, "Референсы", "замок.png", b"z").unwrap(), "Референсы/замок (3).png");
        fs::create_dir_all(r.join(".fabula")).unwrap();
        fs::write(r.join(".fabula/x.png"), b"z").unwrap();
        assert_eq!(adopt(r, &r.join(".fabula/x.png"), "Референсы", Import::Copy).unwrap_err().code, "outside");
    }
}
