//! Карточки мира: персонажи, предметы, магия, локации и свои разделы.
//! Карточка — папка `Мир/<Раздел>/<Карточка>`: описание лежит в `карточка.md`, остальное в `карточка.json`,
//! а модели с текстурами — в папке `Модели` рядом.

use crate::error::{AppError, Result};
use crate::files::Moved;
use crate::paths::{self, SERVICE};
use crate::pins::{self, Pins};
use crate::records::{brief, check_title, folder_for, folders, keeps_title, load_map, own_map, retitle, save_json, text_of};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::fs;
use std::path::{Path, PathBuf};

pub const HOME: &str = "Мир";
pub const CARD: &str = "карточка.json";
pub const TEXT: &str = "карточка.md";
const DEPTH: usize = 8;

/// Облик: модель и название. У рыцаря их два: «Сосуд» и «Берсерк».
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Form {
    pub path: String,
    #[serde(default)]
    pub name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Data {
    /// Вид: `portrait`, `tooltip`, `circle`, `panorama`. Пусто — обычный для раздела.
    pub view: String,
    pub aspect: String,
    /// Свой цвет рамки, если он не от аспекта.
    pub color: String,
    pub tags: Vec<String>,
    pub facts: Vec<(String, String)>,
    pub forms: Vec<Form>,
    /// Формат модели только для этой карточки.
    pub format: String,
    /// Части карточки, которые человек спрятал.
    pub hide: Vec<String>,
    pub pins: Pins,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Card {
    pub path: String,
    pub name: String,
    pub data: Data,
    /// Начало описания.
    pub brief: String,
    /// Картинки из папки карточки, которые на самом деле текстуры модели.
    pub skins: Vec<String>,
}

pub fn read_data(map: &Map<String, Value>) -> Data {
    let pair = |v: &Value| {
        let v = v.as_array()?;
        let text = |i: usize| v.get(i).and_then(Value::as_str).unwrap_or("").to_owned();
        Some((text(0), text(1))).filter(|(k, x)| !k.is_empty() || !x.is_empty())
    };
    let form = |v: &Value| {
        let path = v.as_str().or_else(|| v.get("path")?.as_str()).filter(|p| !p.is_empty())?;
        Some(Form { path: path.to_owned(), name: v.get("name").and_then(Value::as_str).unwrap_or("").to_owned() })
    };
    let list = |key: &str| map.get(key).and_then(Value::as_array).into_iter().flatten();
    Data {
        view: text_of(map, "view").to_owned(),
        aspect: text_of(map, "aspect").to_owned(),
        color: text_of(map, "color").to_owned(),
        tags: pins::texts(map, "tags"),
        facts: list("facts").filter_map(pair).collect(),
        forms: list("forms").filter_map(form).collect(),
        format: text_of(map, "format").to_owned(),
        hide: pins::texts(map, "hide"),
        pins: pins::read(map),
    }
}

/// Пустое в файл не пишем. Чего программа не знает, остаётся как было.
fn write_data(map: &mut Map<String, Value>, d: &Data) {
    for (key, text) in [("view", &d.view), ("aspect", &d.aspect), ("color", &d.color), ("format", &d.format)] {
        if text.is_empty() {
            map.remove(key);
        } else {
            map.insert(key.into(), text.as_str().into());
        }
    }
    for (key, list) in [("tags", json!(d.tags)), ("facts", json!(d.facts)), ("forms", json!(d.forms)), ("hide", json!(d.hide))] {
        if list.as_array().is_some_and(Vec::is_empty) {
            map.remove(key);
        } else {
            map.insert(key.into(), list);
        }
    }
    pins::write(map, &d.pins);
}

pub fn is_card(dir: &Path) -> bool {
    dir.join(CARD).is_file() || dir.join(TEXT).is_file()
}

fn one(root: &Path, dir: &Path) -> Result<Card> {
    let map = load_map(&dir.join(CARD)).unwrap_or_default();
    let folder = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let title = text_of(&map, "title");
    Ok(Card {
        path: paths::relative(root, dir).ok_or_else(|| AppError::new("outside", &folder))?,
        name: if !title.is_empty() && keeps_title(&folder, title) { title.to_owned() } else { folder },
        data: read_data(&map),
        brief: brief(&dir.join(TEXT)),
        skins: crate::models::skins(dir),
    })
}

pub fn all(root: &Path) -> Result<Vec<Card>> {
    fn find(root: &Path, dir: &Path, depth: usize, out: &mut Vec<Card>) -> Result<()> {
        for (_, path) in folders(dir) {
            // Раздел сам карточкой не бывает, даже если в нём лежит `карточка.md`.
            if depth > 0 && is_card(&path) {
                out.push(one(root, &path)?);
            } else if depth < DEPTH {
                find(root, &path, depth + 1, out)?;
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    find(root, &root.join(HOME), 0, &mut out)?;
    Ok(out)
}

/// Карточке нужен раздел: `Мир/Персонажи` и глубже.
fn check_section(path: &str) -> Result<()> {
    let parts: Vec<_> = path.split('/').filter(|p| !p.is_empty()).collect();
    if parts.first() != Some(&HOME) || parts.len() < 2 || parts.iter().any(|p| p.eq_ignore_ascii_case(SERVICE)) {
        return Err(AppError::new("outside", path));
    }
    Ok(())
}

pub fn dir_of(root: &Path, path: &str) -> Result<PathBuf> {
    check_section(path)?;
    let dir = paths::resolve(root, path)?;
    if dir.is_dir() && is_card(&dir) {
        Ok(dir)
    } else {
        Err(AppError::new("missing", path))
    }
}

pub fn read(root: &Path, path: &str) -> Result<Card> {
    one(root, &dir_of(root, path)?)
}

pub fn create(root: &Path, section: &str, title: &str, view: &str) -> Result<Card> {
    check_section(section)?;
    let title = check_title(title)?;
    let home = paths::resolve(root, section)?;
    if is_card(&home) {
        return Err(AppError::new("outside", section));
    }
    fs::create_dir_all(&home)?;
    let dir = paths::free_path(&home, &folder_for(title), true);
    fs::create_dir(&dir)?;
    start(root, &dir, title, view)
}

/// Превращает готовую папку в карточку: файлы внутри остаются на местах.
pub fn make(root: &Path, path: &str, view: &str) -> Result<Card> {
    let parent = path.rsplit_once('/').map_or("", |(p, _)| p);
    check_section(parent)?;
    let dir = paths::resolve(root, path)?;
    if !dir.is_dir() {
        return Err(AppError::new("missing", path));
    }
    let name = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    start(root, &dir, &name, view)
}

fn start(root: &Path, dir: &Path, title: &str, view: &str) -> Result<Card> {
    let file = dir.join(CARD);
    let mut map = own_map(&file)?;
    map.insert("title".into(), title.into());
    if !view.is_empty() {
        map.insert("view".into(), view.into());
    }
    save_json(&file, &map)?;
    if !dir.join(TEXT).exists() {
        fs::write(dir.join(TEXT), "")?;
    }
    one(root, dir)
}

pub fn save(root: &Path, path: &str, data: &Data) -> Result<Card> {
    let dir = dir_of(root, path)?;
    let mut map = own_map(&dir.join(CARD))?;
    write_data(&mut map, data);
    save_json(&dir.join(CARD), &map)?;
    one(root, &dir)
}

/// Новое название. Вместе с ним меняется папка, а ссылки внутри карточки идут за ней.
pub fn rename(root: &Path, path: &str, title: &str) -> Result<Card> {
    let title = check_title(title)?;
    let dir = retitle(dir_of(root, path)?, title)?;
    let mut map = own_map(&dir.join(CARD))?;
    map.insert("title".into(), title.into());
    save_json(&dir.join(CARD), &map)?;
    one(root, &dir)
}

fn follow_data(d: &mut Data, moved: &[Moved]) -> bool {
    let mut changed = pins::follow(&mut d.pins, moved);
    for f in &mut d.forms {
        changed |= pins::go(&mut f.path, moved);
    }
    changed
}

/// Файлы проекта переехали: закрепления и модели карточек идут за ними.
pub fn follow(root: &Path, moved: &[Moved]) {
    let Ok(list) = all(root) else { return };
    for card in list {
        follow_one(&root.join(&card.path), moved);
    }
}

fn follow_one(dir: &Path, moved: &[Moved]) {
    let file = dir.join(CARD);
    let Some(mut map) = load_map(&file) else { return };
    let mut data = read_data(&map);
    if follow_data(&mut data, moved) {
        write_data(&mut map, &data);
        let _ = save_json(&file, &map);
    }
}

/// Карточку скопировали: копия зовётся по своей папке и показывает свои файлы, а не файлы исходной.
pub fn settle_copy(root: &Path, from: &str, to: &str) {
    let Ok(dir) = dir_of(root, to) else { return };
    let file = dir.join(CARD);
    if let Some(mut map) = load_map(&file) {
        map.remove("title");
        let _ = save_json(&file, &map);
    }
    follow_one(&dir, &[Moved { from: from.into(), to: to.into() }]);
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROOM: &str = "Мир/Персонажи";

    #[test]
    fn card_is_a_folder_with_text_and_record() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        let a = create(r, ROOM, "Рыцарь: берсерк?", "portrait").unwrap();
        assert_eq!(
            (a.path.as_str(), a.name.as_str(), a.data.view.as_str()),
            ("Мир/Персонажи/Рыцарь. берсерк", "Рыцарь: берсерк?", "portrait")
        );
        assert!(r.join(&a.path).join(TEXT).is_file());
        assert_eq!(create(r, ROOM, "Рыцарь: берсерк?", "").unwrap().path, "Мир/Персонажи/Рыцарь. берсерк (2)");
        for bad in ["Мир", "Референсы/x", "Мир/../x", "Мир/.fabula", a.path.as_str()] {
            assert_eq!(create(r, bad, "А", "").unwrap_err().code, "outside", "{bad}");
        }
        // Свой раздел появляется вместе с первой карточкой, вложенные папки тоже подходят.
        create(r, "Мир/Фракции/Север", "Орден", "").unwrap();
        fs::write(r.join(&a.path).join(TEXT), "# Леонид\n\nМолчаливый **рыцарь**.\n").unwrap();
        let got: Vec<_> = all(r).unwrap().into_iter().map(|c| (c.name, c.brief)).collect();
        assert_eq!(got.len(), 3);
        assert!(got.contains(&("Рыцарь: берсерк?".into(), "Молчаливый рыцарь.".into())));
    }

    #[test]
    fn data_is_saved_and_unknown_fields_stay() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        let a = create(r, ROOM, "Рыцарь", "").unwrap();
        let file = r.join(&a.path).join(CARD);
        let mut map = load_map(&file).unwrap();
        map.insert("будущее".into(), 5.into());
        save_json(&file, &map).unwrap();
        let data = Data {
            aspect: "Тьма".into(),
            tags: vec!["Персонаж".into()],
            facts: vec![("Меч".into(), "Двуручный".into())],
            forms: vec![Form { path: format!("{}/Модели/сосуд/сосуд.obj", a.path), name: "Сосуд".into() }],
            hide: vec!["video".into()],
            pins: Pins { refs: vec!["Референсы/а.png".into()], ..Pins::default() },
            ..Data::default()
        };
        assert_eq!(save(r, &a.path, &data).unwrap().data, data);
        assert_eq!(load_map(&file).unwrap()["будущее"], 5);
        // Переименовали карточку: её собственные файлы по новым путям, чужие на месте.
        let b = rename(r, &a.path, "Леонид").unwrap();
        follow(r, &[Moved { from: a.path.clone(), to: b.path.clone() }]);
        let now = all(r).unwrap().remove(0);
        assert_eq!((now.name.as_str(), now.path.as_str()), ("Леонид", "Мир/Персонажи/Леонид"));
        assert_eq!(now.data.forms[0].path, "Мир/Персонажи/Леонид/Модели/сосуд/сосуд.obj");
        assert_eq!(now.data.pins.refs, ["Референсы/а.png"]);
        assert_eq!(save(r, "Референсы/а", &data).unwrap_err().code, "outside");
        assert_eq!(save(r, &a.path, &data).unwrap_err().code, "missing");
        assert_eq!(save(r, &b.path, &Data::default()).unwrap().data, Data::default());
    }

    #[test]
    fn hand_made_and_broken_cards_open() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        let dir = r.join("Мир/Магия/Пламя");
        fs::create_dir_all(&dir).unwrap();
        assert!(all(r).unwrap().is_empty(), "просто папка — ещё не карточка");
        let c = make(r, "Мир/Магия/Пламя", "circle").unwrap();
        assert_eq!((c.name.as_str(), c.data.view.as_str()), ("Пламя", "circle"));
        assert_eq!(make(r, "Мир/Магия", "").unwrap_err().code, "outside", "раздел карточкой не станет");
        fs::write(
            dir.join(CARD),
            r#"{"tags": "строка", "facts": [["Урон"], 5, ["", ""]], "forms": ["а.glb", {"name": "без пути"}], "aspect": 7}"#,
        )
        .unwrap();
        let d = all(r).unwrap().remove(0).data;
        assert_eq!((d.tags.len(), d.aspect.as_str()), (0, ""));
        assert_eq!(d.facts, [("Урон".to_owned(), String::new())]);
        assert_eq!(d.forms, [Form { path: "а.glb".into(), name: String::new() }]);
        fs::write(dir.join(CARD), "{\"aspect\": \"Ог").unwrap();
        assert_eq!(all(r).unwrap()[0].name, "Пламя");
        save(r, "Мир/Магия/Пламя", &Data { aspect: "Огонь".into(), ..Data::default() }).unwrap();
        assert_eq!(fs::read_to_string(dir.join("карточка.broken.json")).unwrap(), "{\"aspect\": \"Ог");
    }

    #[test]
    fn copy_lives_its_own_life() {
        let t = tempfile::tempdir().unwrap();
        let r = t.path();
        let a = create(r, ROOM, "Рыцарь", "").unwrap();
        let own = format!("{}/меч.glb", a.path);
        fs::write(r.join(&own), "x").unwrap();
        save(r, &a.path, &Data { forms: vec![Form { path: own.clone(), name: "Меч".into() }], ..Data::default() }).unwrap();
        let to = crate::files::duplicate(r, &a.path).unwrap();
        settle_copy(r, &a.path, &to);
        let list = all(r).unwrap();
        let new = list.iter().find(|c| c.path == to).unwrap();
        assert_eq!((new.name.as_str(), new.data.forms[0].path.clone()), ("Рыцарь (2)", format!("{to}/меч.glb")));
        assert_eq!(list.iter().find(|c| c.path == a.path).unwrap().data.forms[0].path, own);
    }
}
