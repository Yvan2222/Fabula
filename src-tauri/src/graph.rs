//! Схемы сюжета. Схема — папка `Схемы/<Серия>/<Схема>` с файлом `схема.json`.
//! Нода — папка внутри неё: в корне схемы лежат главные моменты, внутри момента его ответвления.
//! Что кому подчинено, решают сами папки, а `схема.json` хранит порядок, места нод и отсылки.

use crate::error::{AppError, Result};
use crate::files::{self, write_atomic, Moved};
use crate::paths::{self, SERVICE};
use crate::pins::{self, Pins};
use crate::trash;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

pub const HOME: &str = "Схемы";
pub const MAP: &str = "схема.json";
pub const NODE: &str = "нода.json";
pub const SCRIPT: &str = "сценарий.md";

/// Длина имени папки. Полное название хранится в `нода.json`, а пути остаются короткими: у Windows на них предел.
const FOLDER: usize = 60;
const DEPTH: usize = 24;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Layout {
    #[serde(default)]
    pub version: u32,
    /// Порядок нод: от него зависят номера.
    #[serde(default)]
    pub order: Vec<String>,
    #[serde(default)]
    pub at: BTreeMap<String, (f64, f64)>,
    /// Отсылки от ноды к ноде.
    #[serde(default)]
    pub links: Vec<(String, String)>,
    /// Что записала более новая версия программы, не теряем.
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Node {
    pub id: String,
    pub path: String,
    pub parent: Option<String>,
    pub name: String,
    /// Подпись, которую написал человек.
    pub note: String,
    /// Начало сценария: показываем, если подписи нет.
    pub brief: String,
    pub pins: Pins,
}

#[derive(Debug, Serialize)]
pub struct Scheme {
    pub path: String,
    pub layout: Layout,
    pub nodes: Vec<Node>,
}

fn new_id() -> String {
    static NEXT: AtomicU32 = AtomicU32::new(0);
    format!("{:x}-{:x}", trash::now(), NEXT.fetch_add(1, Ordering::Relaxed))
}

/// Имя папки для названия ноды. «Кто там?» в Windows папкой быть не может, поэтому лишние знаки убираем.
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
fn keeps_title(folder: &str, title: &str) -> bool {
    let want = folder_for(title);
    let tail = folder.strip_prefix(want.as_str());
    tail.is_some_and(|t| t.is_empty() || t.strip_prefix(" (").and_then(|t| t.strip_suffix(')')).is_some_and(|n| n.parse::<u32>().is_ok()))
}

fn load_map(file: &Path) -> Option<Map<String, Value>> {
    let text = fs::read_to_string(file).ok()?;
    serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()
}

fn save_json(file: &Path, value: &impl Serialize) -> Result<()> {
    let body = serde_json::to_vec_pretty(value).map_err(|e| AppError::new("badjson", e.to_string()))?;
    write_atomic(file, &body)
}

fn text_of<'a>(map: &'a Map<String, Value>, key: &str) -> &'a str {
    map.get(key).and_then(Value::as_str).unwrap_or("")
}

/// Первые слова сценария без знаков разметки. Заголовок берём, только если другого текста нет.
fn brief(file: &Path) -> String {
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

fn is_node(dir: &Path) -> bool {
    dir.join(NODE).is_file() || dir.join(SCRIPT).is_file()
}

/// Папки внутри `dir` по имени. Ссылки на папки не открываем: они могли бы ходить по кругу.
fn folders(dir: &Path) -> Vec<(String, PathBuf)> {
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

fn scan(root: &Path, dir: &Path, parent: Option<&str>, seen: &mut HashSet<String>, out: &mut Vec<Node>, depth: usize) -> Result<()> {
    if depth > DEPTH {
        return Ok(());
    }
    for (folder, path) in folders(dir) {
        if !is_node(&path) {
            continue;
        }
        let file = path.join(NODE);
        let found = load_map(&file);
        // Повреждённую запись не трогаем: в ней могла остаться подпись. Нода временно живёт под номером из своего пути.
        let broken = found.is_none() && file.exists();
        let mut map = found.unwrap_or_default();
        let mut id = text_of(&map, "id").to_owned();
        if broken {
            id = format!("broken:{}", paths::relative(root, &path).unwrap_or_default());
            seen.insert(id.clone());
        } else if id.is_empty() || !seen.insert(id.clone()) {
            // Номера нет у папки, сделанной руками. Повторяется он у копии, сделанной в Проводнике.
            id = new_id();
            seen.insert(id.clone());
            map.insert("id".into(), id.clone().into());
            save_json(&file, &map)?;
        }
        let title = text_of(&map, "title");
        let name = if !title.is_empty() && keeps_title(&folder, title) { title.to_owned() } else { folder };
        let Some(rel) = paths::relative(root, &path) else { continue };
        let note = text_of(&map, "note").to_owned();
        out.push(Node { id: id.clone(), path: rel, parent: parent.map(str::to_owned), name, note, brief: brief(&path.join(SCRIPT)), pins: pins::read(&map) });
        scan(root, &path, Some(&id), seen, out, depth + 1)?;
    }
    Ok(())
}

fn read_layout(dir: &Path) -> Layout {
    fs::read_to_string(dir.join(MAP)).ok().and_then(|t| serde_json::from_str(t.trim_start_matches('\u{feff}')).ok()).unwrap_or_default()
}

fn read(root: &Path, dir: &Path) -> Result<Scheme> {
    let mut nodes = Vec::new();
    scan(root, dir, None, &mut HashSet::new(), &mut nodes, 0)?;
    Ok(Scheme { path: paths::relative(root, dir).unwrap_or_default(), layout: read_layout(dir), nodes })
}

pub fn all(root: &Path) -> Result<Vec<Scheme>> {
    fn find(root: &Path, dir: &Path, depth: usize, out: &mut Vec<Scheme>) -> Result<()> {
        for (_, path) in folders(dir) {
            if path.join(MAP).is_file() {
                out.push(read(root, &path)?);
            } else if depth < 4 {
                find(root, &path, depth + 1, out)?;
            }
        }
        Ok(())
    }
    let mut out = Vec::new();
    find(root, &root.join(HOME), 0, &mut out)?;
    Ok(out)
}

fn scheme_dir(root: &Path, path: &str) -> Result<PathBuf> {
    let dir = paths::resolve(root, path)?;
    if dir.join(MAP).is_file() {
        Ok(dir)
    } else {
        Err(AppError::new("missing", path))
    }
}

pub fn create(root: &Path, series: &str, name: &str) -> Result<String> {
    paths::check_name(series)?;
    paths::check_name(name)?;
    let dir = root.join(HOME).join(series).join(name);
    if dir.exists() {
        return Err(AppError::new("exists", name));
    }
    fs::create_dir_all(&dir)?;
    save_json(&dir.join(MAP), &Layout { version: 1, ..Layout::default() })?;
    paths::relative(root, &dir).ok_or_else(|| AppError::new("outside", name))
}

pub fn save(root: &Path, path: &str, layout: &Layout) -> Result<()> {
    let file = scheme_dir(root, path)?.join(MAP);
    // Повреждённый файл не затираем молча, а откладываем рядом.
    if load_map(&file).is_none() {
        fs::rename(&file, file.with_extension("broken.json"))?;
    }
    save_json(&file, &Layout { version: 1, ..layout.clone() })
}

/// Независимая копия: у нод новые номера, порядок, места и отсылки те же.
pub fn copy(root: &Path, path: &str, name: &str) -> Result<String> {
    paths::check_name(name)?;
    let from = scheme_dir(root, path)?;
    let to = from.with_file_name(name);
    if to.exists() {
        return Err(AppError::new("exists", name));
    }
    let done = (|| {
        files::copy_tree(&from, &to)?;
        let mut ids = HashMap::new();
        fresh_ids(&to, &mut ids, 0)?;
        // Файлы внутри папок нод скопировались вместе со схемой: ссылки копии ведут на копии.
        if let (Some(from), Some(to_rel)) = (paths::relative(root, &from), paths::relative(root, &to)) {
            follow_in(&to, &[Moved { from, to: to_rel }], 0);
        }
        let old = read_layout(&to);
        let swap = |id: &String| ids.get(id).cloned();
        let layout = Layout {
            version: 1,
            order: old.order.iter().filter_map(swap).collect(),
            at: old.at.iter().filter_map(|(id, p)| Some((swap(id)?, *p))).collect(),
            links: old.links.iter().filter_map(|(a, b)| Some((swap(a)?, swap(b)?))).collect(),
            rest: old.rest,
        };
        save_json(&to.join(MAP), &layout)
    })();
    if let Err(e) = done {
        let _ = fs::remove_dir_all(&to);
        return Err(e);
    }
    paths::relative(root, &to).ok_or_else(|| AppError::new("outside", name))
}

fn fresh_ids(dir: &Path, ids: &mut HashMap<String, String>, depth: usize) -> Result<()> {
    for (_, path) in folders(dir) {
        if depth > DEPTH || !is_node(&path) {
            continue;
        }
        let mut map = load_map(&path.join(NODE)).unwrap_or_default();
        let id = new_id();
        ids.insert(text_of(&map, "id").to_owned(), id.clone());
        map.insert("id".into(), id.into());
        save_json(&path.join(NODE), &map)?;
        fresh_ids(&path, ids, depth + 1)?;
    }
    Ok(())
}

fn check_title(title: &str) -> Result<&str> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 160 || title.chars().any(char::is_control) {
        return Err(AppError::new("badtitle", title));
    }
    Ok(title)
}

fn check_inside(path: &str) -> Result<()> {
    let mut parts = path.split('/').filter(|p| !p.is_empty());
    if parts.next() != Some(HOME) || path.split('/').any(|p| p.eq_ignore_ascii_case(SERVICE)) || parts.next().is_none() {
        return Err(AppError::new("outside", path));
    }
    Ok(())
}

fn one(root: &Path, dir: &Path, parent: Option<String>) -> Result<Node> {
    let map = load_map(&dir.join(NODE)).unwrap_or_default();
    let folder = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let title = text_of(&map, "title");
    Ok(Node {
        id: text_of(&map, "id").to_owned(),
        path: paths::relative(root, dir).ok_or_else(|| AppError::new("outside", &folder))?,
        parent,
        name: if !title.is_empty() && keeps_title(&folder, title) { title.to_owned() } else { folder },
        note: text_of(&map, "note").to_owned(),
        brief: brief(&dir.join(SCRIPT)),
        pins: pins::read(&map),
    })
}

/// Новая нода внутри схемы или другой ноды: папка, пустой сценарий и `нода.json`.
pub fn node_create(root: &Path, dir: &str, title: &str) -> Result<Node> {
    check_inside(dir)?;
    let title = check_title(title)?;
    let home = paths::resolve(root, dir)?;
    if !home.is_dir() {
        return Err(AppError::new("missing", dir));
    }
    let path = paths::free_path(&home, &folder_for(title), true);
    fs::create_dir(&path)?;
    let mut map = Map::new();
    map.insert("id".into(), new_id().into());
    map.insert("title".into(), title.into());
    save_json(&path.join(NODE), &map)?;
    fs::write(path.join(SCRIPT), "")?;
    let parent = load_map(&home.join(NODE)).map(|m| text_of(&m, "id").to_owned());
    one(root, &path, parent)
}

/// Запись ноды для правки. Повреждённую не затираем, а откладываем рядом.
fn own_map(dir: &Path) -> Result<Map<String, Value>> {
    let file = dir.join(NODE);
    if let Some(map) = load_map(&file) {
        return Ok(map);
    }
    if file.exists() {
        fs::rename(&file, dir.join("нода.broken.json"))?;
    }
    Ok(Map::new())
}

/// Записывает закрепления ноды.
pub fn node_pins(root: &Path, path: &str, pins: &Pins) -> Result<Node> {
    check_inside(path)?;
    let dir = paths::resolve(root, path)?;
    if !dir.is_dir() {
        return Err(AppError::new("missing", path));
    }
    let mut map = own_map(&dir)?;
    if text_of(&map, "id").is_empty() {
        map.insert("id".into(), new_id().into());
    }
    pins::write(&mut map, pins);
    save_json(&dir.join(NODE), &map)?;
    one(root, &dir, None)
}

/// Файлы проекта переехали: закрепления во всех нодах идут за ними.
/// Ноду, которую не удалось записать, пропускаем: сам перенос уже случился, и отменять его из-за неё нельзя.
pub fn follow(root: &Path, moved: &[Moved]) {
    let moved: Vec<_> = moved.iter().filter(|m| m.from != m.to).map(|m| Moved { from: m.from.clone(), to: m.to.clone() }).collect();
    if !moved.is_empty() {
        follow_in(&root.join(HOME), &moved, 0);
    }
}

fn follow_in(dir: &Path, moved: &[Moved], depth: usize) {
    for (_, path) in folders(dir) {
        let file = path.join(NODE);
        if let Some(mut map) = load_map(&file) {
            let mut pins = pins::read(&map);
            if pins::follow(&mut pins, moved) {
                pins::write(&mut map, &pins);
                let _ = save_json(&file, &map);
            }
        }
        if depth < DEPTH + 4 {
            follow_in(&path, moved, depth + 1);
        }
    }
}

/// Новое название или подпись. Вместе с названием меняется и папка.
pub fn node_edit(root: &Path, path: &str, title: &str, note: &str) -> Result<Node> {
    check_inside(path)?;
    let title = check_title(title)?;
    let mut dir = paths::resolve(root, path)?;
    if !dir.is_dir() {
        return Err(AppError::new("missing", path));
    }
    let folder = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let mut map = own_map(&dir)?;
    if !keeps_title(&folder, title) {
        let want = folder_for(title);
        let plain = dir.with_file_name(&want);
        // Смена регистра букв: в Windows занятым окажется та же самая папка.
        let to = if paths::same_file(&dir, &plain) { plain } else { paths::free_path(dir.parent().unwrap_or(root), &want, true) };
        fs::rename(&dir, &to)?;
        dir = to;
    }
    if text_of(&map, "id").is_empty() {
        map.insert("id".into(), new_id().into());
    }
    map.insert("title".into(), title.into());
    match note.trim() {
        "" => map.remove("note"),
        n => map.insert("note".into(), n.into()),
    };
    save_json(&dir.join(NODE), &map)?;
    one(root, &dir, None)
}

/// Переносит ноду со всем содержимым в схему или в другую ноду. `name` — желаемое имя папки, нужно для отмены.
pub fn node_move(root: &Path, from: &str, dir: &str, name: Option<&str>) -> Result<Moved> {
    check_inside(from)?;
    check_inside(dir)?;
    let src = paths::resolve(root, from)?;
    let home = paths::resolve(root, dir)?;
    if home.starts_with(&src) {
        return Err(AppError::new("intoself", from));
    }
    if !src.is_dir() || !home.is_dir() {
        return Err(AppError::new("missing", from));
    }
    let folder = match name {
        Some(n) => {
            paths::check_name(n)?;
            n.to_owned()
        }
        None => src.file_name().unwrap_or_default().to_string_lossy().into_owned(),
    };
    let to = if home.join(&folder) == src { src.clone() } else { paths::free_path(&home, &folder, true) };
    if to != src {
        fs::rename(&src, &to)?;
    }
    let rel = |p: &Path| paths::relative(root, p).ok_or_else(|| AppError::new("outside", from));
    Ok(Moved { from: rel(&src)?, to: rel(&to)? })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start() -> (tempfile::TempDir, String) {
        let t = tempfile::tempdir().unwrap();
        let p = create(t.path(), "Серия 1", "Основная линия").unwrap();
        (t, p)
    }
    fn names(s: &Scheme) -> Vec<(&str, Option<&str>)> {
        let by: HashMap<_, _> = s.nodes.iter().map(|n| (n.id.as_str(), n.name.as_str())).collect();
        s.nodes.iter().map(|n| (n.name.as_str(), n.parent.as_deref().map(|p| by[p]))).collect()
    }

    #[test]
    fn folders_make_the_story() {
        let (t, p) = start();
        let r = t.path();
        assert_eq!(p, "Схемы/Серия 1/Основная линия");
        assert_eq!(create(r, "Серия 1", "Основная линия").unwrap_err().code, "exists");
        let a = node_create(r, &p, "Спор чародеев").unwrap();
        let b = node_create(r, &a.path, "Перемирие").unwrap();
        assert_eq!((a.parent.as_deref(), b.parent.as_deref()), (None, Some(a.id.as_str())));
        assert!(r.join(&b.path).join(SCRIPT).is_file());
        assert_eq!(b.path, "Схемы/Серия 1/Основная линия/Спор чародеев/Перемирие");
        let all = all(r).unwrap();
        assert_eq!(names(&all[0]), [("Спор чародеев", None), ("Перемирие", Some("Спор чародеев"))]);
        assert_eq!(all[0].nodes[1].id, b.id, "номер ноды постоянный");
    }

    #[test]
    fn any_title_works_even_if_windows_refuses_the_folder() {
        let (t, p) = start();
        let r = t.path();
        let folders: Vec<_> = ["Кто там?", "Кто там?", "Ночь: побег", "???", "con", "Конец...", "А/Б"]
            .iter()
            .map(|n| {
                let x = node_create(r, &p, n).unwrap();
                assert_eq!(x.name, *n);
                x.path.rsplit('/').next().unwrap().to_owned()
            })
            .collect();
        assert_eq!(folders, ["Кто там", "Кто там (2)", "Ночь. побег", "Без названия", "con_", "Конец", "А-Б"]);
        let long = "Очень длинное название ".repeat(6);
        let x = node_create(r, &p, &long).unwrap();
        assert_eq!(x.name, long.trim());
        assert!(x.path.rsplit('/').next().unwrap().chars().count() <= FOLDER);
        for bad in ["", "   ", "a\nb"] {
            assert_eq!(node_create(r, &p, bad).unwrap_err().code, "badtitle");
        }
    }

    #[test]
    fn rename_moves_the_folder_and_keeps_the_content() {
        let (t, p) = start();
        let r = t.path();
        let a = node_create(r, &p, "Спор").unwrap();
        fs::write(r.join(&a.path).join(SCRIPT), "текст").unwrap();
        let mut map = load_map(&r.join(&a.path).join(NODE)).unwrap();
        map.insert("будущее".into(), 5.into());
        save_json(&r.join(&a.path).join(NODE), &map).unwrap();
        let b = node_edit(r, &a.path, "Спор чародеев!", "Свет и тьма").unwrap();
        assert_eq!(
            (b.id.as_str(), b.name.as_str(), b.note.as_str(), b.brief.as_str()),
            (a.id.as_str(), "Спор чародеев!", "Свет и тьма", "текст")
        );
        assert!(!r.join(&a.path).exists());
        assert_eq!(load_map(&r.join(&b.path).join(NODE)).unwrap()["будущее"], 5);
        // Только подпись: папка на месте.
        let c = node_edit(r, &b.path, "Спор чародеев!", "").unwrap();
        assert_eq!((c.path, c.note.as_str()), (b.path, ""));
        // Папку переименовали в Проводнике: верим ей.
        fs::rename(r.join(&p).join("Спор чародеев!"), r.join(&p).join("Ссора")).unwrap();
        assert_eq!(all(r).unwrap()[0].nodes[0].name, "Ссора");
        assert_eq!(all(r).unwrap()[0].nodes[0].id, a.id);
    }

    #[test]
    fn branch_becomes_main_and_back() {
        let (t, p) = start();
        let r = t.path();
        let a = node_create(r, &p, "А").unwrap();
        let b = node_create(r, &a.path, "Б").unwrap();
        node_create(r, &b.path, "В").unwrap();
        node_create(r, &p, "Б").unwrap();
        let up = node_move(r, &b.path, &p, None).unwrap();
        assert_eq!(up.to, format!("{p}/Б (2)"), "имя занято, папка получает номер");
        let s = &all(r).unwrap()[0];
        assert_eq!(names(s), [("А", None), ("Б", None), ("Б", None), ("В", Some("Б"))]);
        let back = node_move(r, &up.to, &a.path, Some("Б")).unwrap();
        assert_eq!(back.to, b.path);
        assert_eq!(node_move(r, &a.path, &b.path, None).unwrap_err().code, "intoself");
        assert_eq!(node_move(r, &a.path, "Мир", None).unwrap_err().code, "outside");
        assert_eq!(node_move(r, &a.path, "Схемы", None).unwrap_err().code, "outside");
        assert_eq!(node_move(r, &b.path, &a.path, None).unwrap().to, b.path, "уже на месте");
    }

    #[test]
    fn copy_is_independent() {
        let (t, p) = start();
        let r = t.path();
        let a = node_create(r, &p, "А").unwrap();
        let b = node_create(r, &a.path, "Б").unwrap();
        let mut layout = Layout {
            order: vec![a.id.clone(), b.id.clone(), "лишний".into()],
            links: vec![(b.id.clone(), a.id.clone())],
            ..Layout::default()
        };
        layout.at.insert(a.id.clone(), (10.5, -4.0));
        layout.rest.insert("будущее".into(), true.into());
        save(r, &p, &layout).unwrap();
        let q = copy(r, &p, "Другой исход").unwrap();
        let schemes = all(r).unwrap();
        let (new, old) = (schemes.iter().find(|s| s.path == q).unwrap(), schemes.iter().find(|s| s.path == p).unwrap());
        assert_eq!(names(new), names(old));
        let (na, nb) = (&new.nodes[0].id, &new.nodes[1].id);
        assert!(na != &a.id && nb != &b.id);
        assert_eq!(new.layout.order, [na.clone(), nb.clone()]);
        assert_eq!(new.layout.at[na], (10.5, -4.0));
        assert_eq!(new.layout.links, [(nb.clone(), na.clone())]);
        assert_eq!(new.layout.rest["будущее"], true);
        node_edit(r, &new.nodes[0].path, "Другое", "").unwrap();
        assert!(r.join(&a.path).exists());
        assert_eq!(copy(r, &p, "Другой исход").unwrap_err().code, "exists");
    }

    #[test]
    fn hand_made_folders_join_in_and_copies_get_their_own_id() {
        let (t, p) = start();
        let r = t.path();
        let a = node_create(r, &p, "А").unwrap();
        files::copy_tree(&r.join(&a.path), &r.join(&p).join("А — копия")).unwrap();
        fs::create_dir_all(r.join(&p).join("Руками")).unwrap();
        fs::write(r.join(&p).join("Руками").join(SCRIPT), "\u{feff}# Заголовок\n\n> **Маг**: стой\nвторая\n\nтретья").unwrap();
        fs::create_dir_all(r.join(&p).join("Просто папка/внутри")).unwrap();
        let s = all(r).unwrap().remove(0);
        assert_eq!(names(&s), [("А", None), ("А — копия", None), ("Руками", None)]);
        assert_eq!(s.nodes[0].id, a.id);
        assert_ne!(s.nodes[1].id, a.id);
        assert_eq!(s.nodes[2].brief, "Маг: стой вторая");
        assert_eq!(all(r).unwrap()[0].nodes, s.nodes, "второе чтение ничего не меняет");
    }

    #[test]
    fn broken_map_still_opens_and_is_not_lost() {
        let (t, p) = start();
        let r = t.path();
        node_create(r, &p, "А").unwrap();
        let map = r.join(&p).join(MAP);
        fs::write(&map, "{\"order\": [").unwrap();
        let s = all(r).unwrap().remove(0);
        assert_eq!((s.nodes.len(), s.layout.order.len()), (1, 0));
        save(r, &p, &Layout::default()).unwrap();
        assert!(load_map(&map).is_some());
        assert_eq!(fs::read_to_string(r.join(&p).join("схема.broken.json")).unwrap(), "{\"order\": [");
        // Повреждённая запись ноды тоже не стирается.
        let a = all(r).unwrap().remove(0).nodes.remove(0);
        let file = r.join(&a.path).join(NODE);
        fs::write(&file, "{\"note\": \"важно").unwrap();
        let b = all(r).unwrap().remove(0).nodes.remove(0);
        assert_eq!((b.name.as_str(), b.id.starts_with("broken:")), ("А", true));
        assert_eq!(fs::read_to_string(&file).unwrap(), "{\"note\": \"важно");
        node_edit(r, &a.path, "А", "заново").unwrap();
        assert_eq!(fs::read_to_string(file.with_file_name("нода.broken.json")).unwrap(), "{\"note\": \"важно");
        assert_eq!(all(r).unwrap()[0].nodes[0].note, "заново");
        assert_eq!(save(r, "Схемы/Серия 1", &Layout::default()).unwrap_err().code, "missing");
    }

    #[test]
    fn pins_live_in_the_node_and_follow_files() {
        let (t, p) = start();
        let r = t.path();
        let a = node_create(r, &p, "А").unwrap();
        let b = node_create(r, &a.path, "Б").unwrap();
        let own = format!("{}/эскиз.png", b.path);
        fs::write(r.join(&own), "x").unwrap();
        let pins = Pins { refs: vec!["Референсы/замок.png".into(), own.clone()], lines: vec!["Реплики/Маг.md#^1".into()], ..Pins::default() };
        assert_eq!(node_pins(r, &b.path, &pins).unwrap().pins, pins);
        assert_eq!(node_pins(r, "Мир", &pins).unwrap_err().code, "outside");
        // Название меняли после закрепления: ссылки на месте.
        assert_eq!(node_edit(r, &b.path, "Б", "подпись").unwrap().pins, pins);
        follow(r, &[Moved { from: "Референсы".into(), to: "Материалы/Референсы".into() }]);
        assert_eq!(all(r).unwrap()[0].nodes[1].pins.refs, ["Материалы/Референсы/замок.png".to_owned(), own.clone()]);
        // Копия схемы ссылается на свои копии файлов, а общий материал остаётся общим.
        let q = copy(r, &p, "Копия").unwrap();
        let new = all(r).unwrap().into_iter().find(|s| s.path == q).unwrap();
        assert_eq!(new.nodes[1].pins.refs, ["Материалы/Референсы/замок.png".to_owned(), own.replace(&p, &q)]);
        assert!(r.join(&new.nodes[1].pins.refs[1]).is_file());
        let old = all(r).unwrap().into_iter().find(|s| s.path == p).unwrap();
        assert_eq!(old.nodes[1].pins.refs[1], own, "исходная схема не изменилась");
    }
}
