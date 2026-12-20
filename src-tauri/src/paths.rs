//! Пути внутри проекта. Окно передаёт только путь относительно папки проекта
//! через «/», выйти за её пределы нельзя.

use crate::error::{AppError, Result};
use std::path::{Component, Path, PathBuf};

/// Служебная папка программы внутри проекта.
pub const SERVICE: &str = ".fabula";

pub fn resolve(root: &Path, rel: &str) -> Result<PathBuf> {
    let mut out = root.to_path_buf();
    for part in rel.split(['/', '\\']).filter(|p| !p.is_empty()) {
        let mut inner = Path::new(part).components();
        match (inner.next(), inner.next()) {
            (Some(Component::Normal(name)), None) => out.push(name),
            _ => return Err(AppError::new("outside", rel)),
        }
    }
    Ok(out)
}

pub fn relative(root: &Path, path: &Path) -> Option<String> {
    let rest = path.strip_prefix(root).ok()?;
    let parts: Vec<_> = rest.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
    Some(parts.join("/"))
}

/// Имя, которое примет Windows. Проверяем везде одинаково, чтобы проект можно было перенести.
pub fn check_name(name: &str) -> Result<()> {
    const DEVICES: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];
    let bad = name.is_empty()
        || name.chars().count() > 200
        || name.ends_with(['.', ' '])
        || name.starts_with(' ')
        || name.chars().any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c));
    if bad {
        return Err(AppError::new("badname", name));
    }
    let stem = name.split('.').next().unwrap_or("").trim_end().to_uppercase();
    let numbered = stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.as_bytes()[3].is_ascii_digit();
    if DEVICES.contains(&stem.as_str()) || numbered || stem_is_service(name) {
        return Err(AppError::new("badname", name));
    }
    Ok(())
}

fn stem_is_service(name: &str) -> bool {
    name.eq_ignore_ascii_case(SERVICE)
}

/// Свободное имя в папке: «файл.png», «файл (2).png», «файл (3).png».
pub fn free_path(dir: &Path, name: &str, is_dir: bool) -> PathBuf {
    let first = dir.join(name);
    if first.symlink_metadata().is_err() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 && !is_dir => name.split_at(i),
        _ => (name, ""),
    };
    (2..).map(|n| dir.join(format!("{stem} ({n}){ext}"))).find(|p| p.symlink_metadata().is_err()).expect("свободное имя найдётся всегда")
}

/// Один и тот же файл под двумя написаниями имени: «рыцарь» и «Рыцарь» в Windows.
pub fn same_file(a: &Path, b: &Path) -> bool {
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_stays_inside_project() {
        let root = Path::new("/p");
        assert_eq!(resolve(root, "Мир/Рыцарь").unwrap(), Path::new("/p/Мир/Рыцарь"));
        assert_eq!(resolve(root, "").unwrap(), Path::new("/p"));
        for bad in ["../x", "a/../../x", "a/./b", "..\\x"] {
            assert_eq!(resolve(root, bad).unwrap_err().code, "outside", "{bad}");
        }
    }

    #[test]
    fn names_windows_refuses() {
        for bad in ["", "a?", "a/b", "a\\b", "конец.", "конец ", " a", "CON", "con.txt", "Lpt1.md", "a:b", ".fabula", "a\tb"] {
            assert!(check_name(bad).is_err(), "{bad:?}");
        }
        for ok in ["Серия 1, план.md", "Спор чародеев", "console.md", "COM.md", "…", "a.b.c", "Что дальше!"]
        {
            assert!(check_name(ok).is_ok(), "{ok:?}");
        }
    }

    #[test]
    fn free_names_count_up() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(free_path(t.path(), "а.png", false), t.path().join("а.png"));
        std::fs::write(t.path().join("а.png"), "").unwrap();
        assert_eq!(free_path(t.path(), "а.png", false), t.path().join("а (2).png"));
        std::fs::write(t.path().join("а (2).png"), "").unwrap();
        assert_eq!(free_path(t.path(), "а.png", false), t.path().join("а (3).png"));
        std::fs::create_dir(t.path().join("т.1")).unwrap();
        assert_eq!(free_path(t.path(), "т.1", true), t.path().join("т.1 (2)"));
    }
}
