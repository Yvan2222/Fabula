//! Поиск по тексту всего проекта. Регистр и «ё» не важны.

use crate::backup::is_text;
use crate::error::Result;
use crate::{files, project};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Hit {
    pub path: String,
    /// С единицы, как в редакторе.
    pub line: usize,
    pub before: String,
    pub hit: String,
    pub after: String,
}

fn fold(c: char) -> char {
    match c.to_lowercase().next().unwrap_or(c) {
        'ё' => 'е',
        c => c,
    }
}

pub fn text(root: &Path, query: &str, limit: usize) -> Result<Vec<Hit>> {
    let want: Vec<char> = query.trim().chars().map(fold).collect();
    // Сначала совпадения с начала слова: по «рев» нужен «Рёв», а не «дерево».
    let (mut starts, mut inside) = (Vec::new(), Vec::new());
    if want.len() < 2 {
        return Ok(starts);
    }
    for e in project::list(root, false, project::LIMIT)?.entries {
        if e.dir || !is_text(&e.path) || e.path.ends_with(".json") {
            continue;
        }
        let Ok(doc) = files::read_text(root, &e.path) else { continue };
        for (i, line) in doc.text.lines().enumerate() {
            let raw: Vec<char> = line.chars().collect();
            let low: Vec<char> = raw.iter().copied().map(fold).collect();
            let found = || low.windows(want.len()).enumerate().filter(|(_, w)| *w == want).map(|(i, _)| i);
            let word = found().find(|&i| i == 0 || !low[i - 1].is_alphanumeric());
            let Some(at) = word.or_else(|| found().next()) else { continue };
            let end = at + want.len();
            let from = at.saturating_sub(40);
            let till = (end + 80).min(raw.len());
            let cut = if from > 0 { "…" } else { "" };
            let list = if word.is_some() { &mut starts } else { &mut inside };
            list.push(Hit {
                path: e.path.clone(),
                line: i + 1,
                before: format!("{cut}{}", raw[from..at].iter().collect::<String>()),
                hit: raw[at..end].iter().collect(),
                after: raw[end..till].iter().collect(),
            });
            if starts.len() >= limit {
                return Ok(starts);
            }
            inside.truncate(limit);
        }
    }
    starts.extend(inside);
    starts.truncate(limit);
    Ok(starts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_any_case_and_yo() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("а.md"), "# План\nРёв над Равниной\nкристалл").unwrap();
        std::fs::write(t.path().join("б.png"), "рев").unwrap();
        let got = text(t.path(), "рев НАД", 10).unwrap();
        assert_eq!(got, [Hit { path: "а.md".into(), line: 2, before: "".into(), hit: "Рёв над".into(), after: " Равниной".into() }]);
        assert!(text(t.path(), "р", 10).unwrap().is_empty());
        assert!(text(t.path(), "нет такого", 10).unwrap().is_empty());
    }

    #[test]
    fn word_starts_come_first() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("а.md"), "дереву\nдерево, рёв").unwrap();
        std::fs::write(t.path().join("б.md"), "Рёв").unwrap();
        let got: Vec<_> = text(t.path(), "рев", 10).unwrap().into_iter().map(|h| (h.path, h.line, h.before)).collect();
        assert_eq!(got, [("а.md".into(), 2, "дерево, ".into()), ("б.md".into(), 1, "".into()), ("а.md".into(), 1, "де".into())]);
        assert_eq!(text(t.path(), "рев", 1).unwrap().len(), 1);
    }

    #[test]
    fn stops_at_the_limit() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("а.md"), "маг\n".repeat(50)).unwrap();
        assert_eq!(text(t.path(), "маг", 7).unwrap().len(), 7);
    }
}
