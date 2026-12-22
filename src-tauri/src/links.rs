//! Ссылки в тексте, как в Obsidian: `[[Спор чародеев]]`, `[[Основная линия/Спор чародеев|спор]]`,
//! `![[Удар кристалла.wav]]`, `![[Кадры боя|мини]]`.
//!
//! Цель ссылки — конец пути внутри проекта, регистр не важен. Если подходит несколько путей,
//! берётся самый короткий, при равной длине — первый по алфавиту. То же правило повторяет окно
//! (`src/core/links.ts`): обе стороны должны понимать ссылку одинаково.

use crate::backup::is_text;
use crate::error::Result;
use crate::files::{self, Moved};
use crate::project;
use serde::Serialize;
use std::path::Path;

/// Ссылка, найденная в файле. Строки считаются с единицы, как в редакторе.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Link {
    pub file: String,
    pub line: usize,
    pub target: String,
    pub embed: bool,
}

/// Где в строке стоит цель ссылки (байты строки) и вставка ли это.
#[derive(Debug, PartialEq, Eq)]
pub struct Found {
    pub start: usize,
    pub end: usize,
    pub embed: bool,
}

/// Все ссылки одной строки. Цель не содержит `[`, `]`, `|` и не бывает пустой.
pub fn scan(line: &str) -> Vec<Found> {
    let b = line.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < b.len() {
        if !(b[i] == b'[' && b[i + 1] == b'[') {
            i += 1;
            continue;
        }
        let start = i + 2;
        let mut j = start;
        while j < b.len() && !matches!(b[j], b'[' | b']' | b'|' | b'\n') {
            j += 1;
        }
        let end = j;
        if j < b.len() && b[j] == b'|' {
            j += 1;
            while j < b.len() && !matches!(b[j], b'[' | b']' | b'\n') {
                j += 1;
            }
        }
        if j + 1 < b.len() && b[j] == b']' && b[j + 1] == b']' && !line[start..end].trim().is_empty() {
            out.push(Found { start, end, embed: i > 0 && b[i - 1] == b'!' });
            i = j + 2;
        } else {
            i += 1;
        }
    }
    out
}

/// Цель без лишнего: пробелы по краям, обратные косые, косые в начале и в конце.
pub fn norm(target: &str) -> String {
    target.trim().replace('\\', "/").trim_matches('/').to_owned()
}

/// Все пути проекта, по которым ищутся цели.
pub struct Index {
    items: Vec<(String, String)>,
}

impl Index {
    pub fn new(paths: impl IntoIterator<Item = String>) -> Self {
        Index { items: paths.into_iter().map(|p| (p.to_lowercase(), p)).map(|(low, p)| (p, low)).collect() }
    }

    /// Путь, на который указывает ссылка. Без расширения подходит и заметка `.md`, но точное
    /// имя важнее: `[[Рыцарь]]` ведёт на карточку «Рыцарь», а не на `Реплики/Рыцарь.md`.
    pub fn resolve(&self, target: &str) -> Option<&str> {
        let want = norm(target).to_lowercase();
        if want.is_empty() {
            return None;
        }
        let note = format!("{want}.md");
        let fits =
            |low: &str, w: &str| low == w || (low.len() > w.len() && low.ends_with(w) && low.as_bytes()[low.len() - w.len() - 1] == b'/');
        self.items
            .iter()
            .filter_map(|(p, low)| if fits(low, &want) { Some((0, p)) } else { fits(low, &note).then_some((1, p)) })
            .min_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.chars().count().cmp(&b.1.chars().count())).then_with(|| a.1.cmp(b.1)))
            .map(|(_, p)| p.as_str())
    }
}

fn texts(list: &project::Listing) -> impl Iterator<Item = &project::Entry> {
    list.entries.iter().filter(|e| !e.dir && is_text(&e.path) && !e.path.ends_with(".json"))
}

/// Все ссылки во всех текстах проекта.
pub fn all(root: &Path) -> Result<Vec<Link>> {
    let list = project::list(root, false, project::LIMIT)?;
    let mut out = Vec::new();
    for e in texts(&list) {
        let Ok(doc) = files::read_text(root, &e.path) else { continue };
        if !doc.text.contains("[[") {
            continue;
        }
        for (i, line) in doc.text.lines().enumerate() {
            for f in scan(line) {
                out.push(Link { file: e.path.clone(), line: i + 1, target: norm(&line[f.start..f.end]), embed: f.embed });
            }
        }
    }
    Ok(out)
}

/// Остаток пути внутри `base`: `""` для самого `base`, `"/…"` для того, что внутри.
fn under<'a>(path: &'a str, base: &str) -> Option<&'a str> {
    let rest = path.strip_prefix(base)?;
    (rest.is_empty() || rest.starts_with('/')).then_some(rest)
}

/// Новая цель для переехавшего пути: столько же частей пути, сколько было, а если так
/// ссылка попадёт не туда — больше.
fn retarget(old: &str, path: &str, now: &Index) -> String {
    let old = norm(old);
    let bare = !old.to_lowercase().ends_with(".md") && path.to_lowercase().ends_with(".md");
    let path_shown = if bare { &path[..path.len() - 3] } else { path };
    let parts: Vec<&str> = path_shown.split('/').collect();
    let first = old.split('/').count().min(parts.len());
    for k in first..=parts.len() {
        let target = parts[parts.len() - k..].join("/");
        if now.resolve(&target) == Some(path) {
            return target;
        }
    }
    path_shown.to_owned()
}

/// Переписывает цели ссылок в одной строке текста.
fn rewrite(text: &str, mut change: impl FnMut(&str) -> Option<String>) -> String {
    let mut out = String::with_capacity(text.len());
    for (i, line) in text.split('\n').enumerate() {
        if i > 0 {
            out.push('\n');
        }
        let mut at = 0;
        for f in scan(line) {
            if let Some(new) = change(&line[f.start..f.end]) {
                out.push_str(&line[at..f.start]);
                out.push_str(&new);
                at = f.end;
            }
        }
        out.push_str(&line[at..]);
    }
    out
}

/// Файлы и папки переехали: ссылки на них и на всё, что внутри, должны вести на новое место.
pub fn follow(root: &Path, moved: &[Moved]) {
    let moved: Vec<&Moved> = moved.iter().filter(|m| m.from != m.to).collect();
    if moved.is_empty() {
        return;
    }
    let Ok(list) = project::list(root, false, project::LIMIT) else { return };
    let back = |p: &str| moved.iter().find_map(|m| under(p, &m.to).map(|rest| format!("{}{rest}", m.from))).unwrap_or_else(|| p.to_owned());
    let before = Index::new(list.entries.iter().map(|e| back(&e.path)));
    let now = Index::new(list.entries.iter().map(|e| e.path.clone()));
    for e in texts(&list) {
        let Ok(doc) = files::read_text(root, &e.path) else { continue };
        if !doc.text.contains("[[") {
            continue;
        }
        let text = rewrite(&doc.text, |target| {
            let old = before.resolve(target)?;
            let path = moved.iter().find_map(|m| under(old, &m.from).map(|rest| format!("{}{rest}", m.to)))?;
            let new = retarget(target, &path, &now);
            // Пробелы вокруг цели в исходном тексте оставляем как были.
            (norm(target) != new).then(|| {
                let lead = &target[..target.len() - target.trim_start().len()];
                let tail = &target[target.trim_end().len()..];
                format!("{lead}{new}{tail}")
            })
        });
        if text != doc.text {
            // Отпечаток не даст затереть файл, если его как раз сейчас меняют.
            let _ = files::write_text(root, &e.path, &text, Some(&doc.hash));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn index(list: &[&str]) -> Index {
        Index::new(list.iter().map(|s| (*s).to_owned()))
    }

    #[test]
    fn finds_links_and_embeds() {
        let line = "Начало [[Спор чародеев]], потом ![[Удар.wav]] и [[Схемы/Перемирие|мир]] [[ ]] [[нет";
        let got: Vec<_> = scan(line).into_iter().map(|f| (line[f.start..f.end].to_owned(), f.embed)).collect();
        assert_eq!(got, [("Спор чародеев".into(), false), ("Удар.wav".into(), true), ("Схемы/Перемирие".into(), false)]);
        assert!(scan("[[a]b]] [x] [[|y]]").is_empty());
        // Лишняя скобка в начале не мешает: так же читает ссылку и окно.
        let line = "[[[Рыцарь]]";
        assert_eq!(scan(line).iter().map(|f| &line[f.start..f.end]).collect::<Vec<_>>(), ["Рыцарь"]);
    }

    #[test]
    fn resolves_by_end_of_path() {
        let all = index(&[
            "Схемы/Серия 1/Основная линия/Спор чародеев",
            "Схемы/Серия 1/Основная линия (копия)/Спор чародеев",
            "Аудио/Эффекты/Удар кристалла.wav",
            "Сценарий/Серия 1, план.md",
            "Мир/Персонажи/Рыцарь",
            "Реплики/Рыцарь.md",
        ]);
        assert_eq!(all.resolve("спор чародеев"), Some("Схемы/Серия 1/Основная линия/Спор чародеев"));
        assert_eq!(all.resolve("Основная линия (копия)/Спор чародеев"), Some("Схемы/Серия 1/Основная линия (копия)/Спор чародеев"));
        assert_eq!(all.resolve("Удар кристалла.wav"), Some("Аудио/Эффекты/Удар кристалла.wav"));
        assert_eq!(all.resolve("Серия 1, план"), Some("Сценарий/Серия 1, план.md"));
        assert_eq!(all.resolve(" /Рыцарь/ "), Some("Мир/Персонажи/Рыцарь"));
        assert_eq!(all.resolve("Реплики/Рыцарь"), Some("Реплики/Рыцарь.md"));
        assert_eq!(all.resolve("Рыцарь.md"), Some("Реплики/Рыцарь.md"));
        // Часть имени — не конец пути.
        assert_eq!(all.resolve("царь"), None);
        assert_eq!(all.resolve(""), None);
    }

    #[test]
    fn renamed_targets_are_followed() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path();
        let node = root.join("Схемы/Серия 1/Основная линия/Спор чародеев");
        fs::create_dir_all(&node).unwrap();
        fs::create_dir_all(root.join("Сценарий")).unwrap();
        fs::create_dir_all(root.join("Аудио")).unwrap();
        fs::write(root.join("Аудио/Удар.wav"), b"x").unwrap();
        let plan = root.join("Сценарий/план.md");
        fs::write(&plan, "Сначала [[Спор чародеев|спор]],\r\nзвук ![[Удар.wav]] и [[Основная линия/Спор чародеев]] [[Чужое]]\r\n").unwrap();

        // Переименовали ноду.
        fs::rename(&node, root.join("Схемы/Серия 1/Основная линия/Ссора")).unwrap();
        follow(
            root,
            &[Moved {
                from: "Схемы/Серия 1/Основная линия/Спор чародеев".into(), to: "Схемы/Серия 1/Основная линия/Ссора".into()
            }],
        );
        let text = fs::read_to_string(&plan).unwrap();
        assert_eq!(text, "Сначала [[Ссора|спор]],\r\nзвук ![[Удар.wav]] и [[Основная линия/Ссора]] [[Чужое]]\r\n");

        // Переименовали схему: короткая ссылка остаётся короткой, длинная меняет середину.
        fs::rename(root.join("Схемы/Серия 1/Основная линия"), root.join("Схемы/Серия 1/Главная")).unwrap();
        follow(
            root,
            &[Moved {
                from: "Схемы/Серия 1/Основная линия".into(), to: "Схемы/Серия 1/Главная".into()
            }],
        );
        let text = fs::read_to_string(&plan).unwrap();
        assert!(text.contains("[[Ссора|спор]]") && text.contains("[[Главная/Ссора]]"), "{text}");

        // Звук переехал глубже, а рядом есть другой «Удар.wav» с путём короче: ссылка удлиняется.
        fs::create_dir_all(root.join("Аудио/Эффекты")).unwrap();
        fs::create_dir_all(root.join("Аудио/Музыка")).unwrap();
        fs::write(root.join("Аудио/Музыка/Удар.wav"), b"y").unwrap();
        fs::rename(root.join("Аудио/Удар.wav"), root.join("Аудио/Эффекты/Удар.wav")).unwrap();
        follow(root, &[Moved { from: "Аудио/Удар.wav".into(), to: "Аудио/Эффекты/Удар.wav".into() }]);
        let text = fs::read_to_string(&plan).unwrap();
        assert!(text.contains("![[Эффекты/Удар.wav]]"), "{text}");
    }

    #[test]
    fn notes_without_extension_keep_it_off() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path();
        fs::create_dir_all(root.join("Сценарий")).unwrap();
        fs::write(root.join("Сценарий/Серия 1, план.md"), "").unwrap();
        fs::write(root.join("Сценарий/заметки.md"), "См. [[Серия 1, план]]").unwrap();
        fs::rename(root.join("Сценарий/Серия 1, план.md"), root.join("Сценарий/Пилот.md")).unwrap();
        follow(root, &[Moved { from: "Сценарий/Серия 1, план.md".into(), to: "Сценарий/Пилот.md".into() }]);
        assert_eq!(fs::read_to_string(root.join("Сценарий/заметки.md")).unwrap(), "См. [[Пилот]]");
        assert_eq!(all(root).unwrap(), [Link { file: "Сценарий/заметки.md".into(), line: 1, target: "Пилот".into(), embed: false }]);
    }
}
