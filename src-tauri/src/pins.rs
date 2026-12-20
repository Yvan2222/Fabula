//! Закрепления ноды и карточки: ссылки на материалы проекта. Сам файл лежит в своём каталоге один раз,
//! а в `нода.json` или `карточка.json` остаётся его путь. Реплика — это строка в файле персонажа: `Реплики/Чародей.md#^номер`.

use crate::files::Moved;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Board {
    pub path: String,
    /// Кадров в секунду для папки с рисунками.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fps: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Pins {
    pub refs: Vec<String>,
    pub boards: Vec<Board>,
    pub lines: Vec<String>,
    pub sounds: Vec<String>,
    /// Карточки мира, которые участвуют в сцене: путь к папке карточки.
    pub cards: Vec<String>,
    /// Показывать раскадровку в мини-обзоре.
    pub peek: bool,
}

impl Default for Pins {
    fn default() -> Self {
        Self { refs: Vec::new(), boards: Vec::new(), lines: Vec::new(), sounds: Vec::new(), cards: Vec::new(), peek: true }
    }
}

pub fn texts(map: &Map<String, Value>, key: &str) -> Vec<String> {
    let list = map.get(key).and_then(Value::as_array);
    list.into_iter().flatten().filter_map(|v| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned)).collect()
}

/// Файл могли поправить руками, поэтому берём только то, что понимаем.
pub fn read(map: &Map<String, Value>) -> Pins {
    let boards = map.get("boards").and_then(Value::as_array).into_iter().flatten().filter_map(|v| {
        let path = v.as_str().or_else(|| v.get("path")?.as_str()).filter(|p| !p.is_empty())?;
        Some(Board { path: path.to_owned(), fps: v.get("fps").and_then(Value::as_f64).filter(|f| (0.1..=120.0).contains(f)) })
    });
    Pins {
        refs: texts(map, "refs"),
        boards: boards.collect(),
        lines: texts(map, "lines"),
        sounds: texts(map, "sounds"),
        cards: texts(map, "cards"),
        peek: map.get("peek").and_then(Value::as_bool).unwrap_or(true),
    }
}

/// Пустые списки в файл не пишем, чтобы он оставался коротким.
pub fn write(map: &mut Map<String, Value>, pins: &Pins) {
    let boards: Vec<Value> =
        pins.boards.iter().map(|b| b.fps.map_or_else(|| json!(b.path), |fps| json!({ "path": b.path, "fps": fps }))).collect();
    for (key, list) in [
        ("refs", json!(pins.refs)),
        ("boards", json!(boards)),
        ("lines", json!(pins.lines)),
        ("sounds", json!(pins.sounds)),
        ("cards", json!(pins.cards)),
    ] {
        if list.as_array().is_some_and(Vec::is_empty) {
            map.remove(key);
        } else {
            map.insert(key.into(), list);
        }
    }
    if pins.peek {
        map.remove("peek");
    } else {
        map.insert("peek".into(), false.into());
    }
}

/// Новый путь, если файл или папка над ним переехали.
pub fn go(path: &mut String, moved: &[Moved]) -> bool {
    for m in moved {
        let Some(tail) = path.strip_prefix(m.from.as_str()) else { continue };
        if tail.is_empty() || tail.starts_with('/') || tail.starts_with("#^") {
            let to = format!("{}{tail}", m.to);
            let changed = *path != to;
            *path = to;
            return changed;
        }
    }
    false
}

/// Файлы переехали: ссылки идут за ними. `true`, если что-то поменялось.
pub fn follow(pins: &mut Pins, moved: &[Moved]) -> bool {
    let mut changed = false;
    let Pins { refs, boards, lines, sounds, cards, .. } = pins;
    for path in refs.iter_mut().chain(lines).chain(sounds).chain(cards).chain(boards.iter_mut().map(|b| &mut b.path)) {
        changed |= go(path, moved);
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn map(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }
    fn step(from: &str, to: &str) -> Moved {
        Moved { from: from.into(), to: to.into() }
    }

    #[test]
    fn survives_hand_editing() {
        let m = map(
            json!({ "refs": ["а.png", 5, "", null], "boards": ["бой.mp4", { "path": "кадры", "fps": 8 }, { "fps": 3 }, { "path": "x", "fps": -1 }], "sounds": "строка", "peek": "да" }),
        );
        let p = read(&m);
        assert_eq!(p.refs, ["а.png"]);
        assert_eq!(
            p.boards,
            [
                Board { path: "бой.mp4".into(), fps: None },
                Board { path: "кадры".into(), fps: Some(8.0) },
                Board { path: "x".into(), fps: None }
            ]
        );
        assert!(p.sounds.is_empty() && p.lines.is_empty() && p.peek);
    }

    #[test]
    fn writes_back_and_keeps_the_rest() {
        let mut m = map(json!({ "id": "1", "будущее": 5, "refs": ["старое"] }));
        let pins = Pins {
            boards: vec![Board { path: "кадры".into(), fps: Some(12.0) }, Board { path: "б.mp4".into(), fps: None }],
            peek: false,
            ..Pins::default()
        };
        write(&mut m, &pins);
        assert_eq!(
            Value::Object(m.clone()),
            json!({ "id": "1", "будущее": 5, "boards": [{ "path": "кадры", "fps": 12.0 }, "б.mp4"], "peek": false })
        );
        assert_eq!(read(&m), pins);
        write(&mut m, &Pins::default());
        assert_eq!(Value::Object(m), json!({ "id": "1", "будущее": 5 }));
    }

    #[test]
    fn links_follow_files_and_folders() {
        let mut p = read(&map(json!({
            "refs": ["Референсы/замок.png", "Референсы/замок.png.bak"], "boards": [{ "path": "Раскадровки/бой", "fps": 8 }],
            "lines": ["Реплики/Чародей.md#^k1"], "sounds": ["Аудио/Эффекты/удар.wav"], "cards": ["Мир/Персонажи/Рыцарь"]
        })));
        let moved = [
            step("Референсы/замок.png", "Референсы/Башня/замок.png"),
            step("Раскадровки", "Кадры"),
            step("Реплики/Чародей.md", "Реплики/Маг.md"),
            step("Мир/Персонажи/Рыцарь", "Мир/Персонажи/Леонид"),
        ];
        assert!(follow(&mut p, &moved));
        assert_eq!(p.refs, ["Референсы/Башня/замок.png", "Референсы/замок.png.bak"]);
        assert_eq!((p.boards[0].path.as_str(), p.lines[0].as_str()), ("Кадры/бой", "Реплики/Маг.md#^k1"));
        assert_eq!(p.cards, ["Мир/Персонажи/Леонид"]);
        assert!(!follow(&mut p, &[step("Мир/Магия", "Свет")]));
    }
}
