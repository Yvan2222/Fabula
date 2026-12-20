//! Модели карточек. Модель редко бывает одним файлом: OBJ ведёт за собой MTL и текстуры, FBX и GLTF — текстуры рядом.
//! Программа приносит их вместе, иначе в карточке вместо рыцаря окажется серая заготовка.

use crate::cards;
use crate::error::{AppError, Result};
use crate::files::{same_bytes, Import};
use crate::{files, paths, trash};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const FOLDER: &str = "Модели";
const PICTURES: [&str; 11] = ["png", "jpg", "jpeg", "webp", "gif", "bmp", "avif", "tga", "dds", "tif", "tiff"];
const MAPS: [&str; 5] = ["bump", "disp", "decal", "refl", "norm"];

fn ext(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

fn text(path: &Path, limit: u64) -> String {
    let mut out = Vec::new();
    let _ = fs::File::open(path).and_then(|f| f.take(limit).read_to_end(&mut out));
    String::from_utf8_lossy(&out).into_owned()
}

/// Что записано в MTL как текстуры: строки `map_Kd -s 1 1 1 tex\рыцарь тело.png`, вместе с настройками перед именем.
fn maps(mtl: &str) -> Vec<&str> {
    let line = |l: &'_ str| {
        let key = l.split_whitespace().next()?.to_lowercase();
        (key.starts_with("map_") || MAPS.contains(&key.as_str()))
            .then(|| l.len() - l.trim_start_matches(|c: char| !c.is_whitespace()).len())
    };
    mtl.lines().map(str::trim).filter_map(|l| line(l).map(|at| l[at..].trim())).filter(|v| !v.is_empty()).collect()
}

/// Последняя часть пути: «C:\модели\tex.png» → «tex.png». Настройки перед именем без пробела отрезать нельзя, поэтому вариантов несколько.
fn names(value: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = value;
    loop {
        let name = rest.rsplit(['/', '\\']).next().unwrap_or(rest).trim();
        if !name.is_empty() && !out.iter().any(|x| x == name) {
            out.push(name.to_owned());
        }
        match rest.split_once(char::is_whitespace) {
            Some((_, tail)) if !tail.trim().is_empty() => rest = tail.trim_start(),
            _ => return out,
        }
    }
}

/// Папка модели и соседние: текстуры обычно лежат рядом или в «textures».
fn around(dir: &Path) -> HashMap<String, PathBuf> {
    let mut out = HashMap::new();
    let mut dirs = vec![(dir.to_path_buf(), 0)];
    let mut seen = 0;
    while let Some((dir, depth)) = dirs.pop() {
        let Ok(items) = fs::read_dir(&dir) else { continue };
        for e in items.flatten() {
            seen += 1;
            if seen > 20_000 {
                return out;
            }
            let Ok(kind) = e.file_type() else { continue };
            if kind.is_dir() && depth < 2 && !e.file_name().to_string_lossy().starts_with('.') {
                dirs.push((e.path(), depth + 1));
            } else if kind.is_file() && PICTURES.contains(&ext(&e.path()).as_str()) {
                let name = e.file_name().to_string_lossy().to_lowercase();
                if depth == 0 {
                    out.insert(name, e.path());
                } else {
                    out.entry(name).or_insert_with(|| e.path());
                }
            }
        }
    }
    out
}

/// Всё, без чего модель не покажется целиком.
fn companions(model: &Path) -> Result<Vec<PathBuf>> {
    let dir = model.parent().unwrap_or(Path::new(""));
    let mut out: Vec<PathBuf> = Vec::new();
    let add = |p: PathBuf, out: &mut Vec<PathBuf>| {
        if p.is_file() && p != model && !out.contains(&p) {
            out.push(p);
        }
    };
    match ext(model).as_str() {
        "obj" => {
            // Имена MTL стоят в самом начале, весь файл читать незачем.
            let head = text(model, 256 * 1024);
            let libs: Vec<_> = head.lines().filter_map(|l| l.trim().strip_prefix("mtllib ")).flat_map(names).collect();
            for lib in libs {
                add(dir.join(lib), &mut out);
            }
            if out.is_empty() {
                add(model.with_extension("mtl"), &mut out);
            }
            let near = around(dir);
            for mtl in out.clone() {
                let body = text(&mtl, 8 * 1024 * 1024);
                for value in maps(&body) {
                    let mut tail = Some(value);
                    let mut found = None;
                    // Сначала полный путь, какой записал Blender, потом файл с таким же именем рядом с моделью.
                    while let Some(v) = tail.filter(|_| found.is_none()) {
                        let full = dir.join(v.replace('\\', "/"));
                        found = full.is_file().then_some(full);
                        tail = v.split_once(char::is_whitespace).map(|(_, t)| t.trim_start()).filter(|t| !t.is_empty());
                    }
                    let found = found.or_else(|| names(value).iter().find_map(|n| near.get(&n.to_lowercase()).cloned()));
                    if let Some(p) = found {
                        add(p, &mut out);
                    }
                }
            }
        }
        "gltf" => {
            let body: serde_json::Value = serde_json::from_str(&text(model, 256 * 1024 * 1024)).unwrap_or_default();
            for key in ["buffers", "images"] {
                for uri in body[key].as_array().into_iter().flatten().filter_map(|x| x["uri"].as_str()).filter(|u| !u.starts_with("data:"))
                {
                    add(dir.join(crate::commands::unescape(uri)), &mut out);
                }
            }
        }
        "fbx" => {
            // Имена текстур записаны внутри FBX обычным текстом: берём картинки, которые там упомянуты.
            let body = fs::read(model)?.to_ascii_lowercase();
            for (name, path) in around(dir) {
                let name = name.to_ascii_lowercase();
                if memmem(&body, name.as_bytes()) || path.file_name().is_some_and(|n| memmem(&body, n.to_string_lossy().as_bytes())) {
                    add(path, &mut out);
                }
            }
        }
        _ => {}
    }
    Ok(out)
}

fn memmem(hay: &[u8], needle: &[u8]) -> bool {
    let Some(&first) = needle.first() else { return false };
    let mut at = 0;
    while let Some(i) = hay[at..].iter().position(|b| *b == first) {
        if hay[at + i..].starts_with(needle) {
            return true;
        }
        at += i + 1;
    }
    false
}

/// Приносит модель в карточку вместе с текстурами. Если там уже лежит другой файл с тем же именем, отвечает `exists`,
/// а с `replace` прежний уходит в корзину программы.
pub fn bring(root: &Path, card: &str, source: &Path, mode: Import, replace: bool) -> Result<String> {
    let home = cards::dir_of(root, card)?;
    if let (Ok(base), Ok(real)) = (root.canonicalize(), source.canonicalize()) {
        if let Some(rel) = paths::relative(&base, &real).filter(|r| !r.is_empty()) {
            return if rel.split('/').any(|p| p.eq_ignore_ascii_case(paths::SERVICE)) {
                Err(AppError::new("outside", rel))
            } else {
                Ok(rel)
            };
        }
    }
    let name = source.file_name().ok_or_else(|| AppError::new("badname", source.to_string_lossy()))?.to_string_lossy().into_owned();
    let stem = source.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    paths::check_name(&name)?;
    let mates = companions(source)?;
    let dir = home.join(FOLDER).join(crate::records::folder_for(&stem));
    let to = dir.join(&name);
    if to.exists() && !replace && !same_bytes(source, &to).unwrap_or(false) {
        return Err(AppError::new("exists", name));
    }
    fs::create_dir_all(&dir)?;
    for (from, to) in mates.iter().map(|m| (m.as_path(), dir.join(m.file_name().unwrap_or_default()))).chain([(source, to.clone())]) {
        if to.exists() {
            if same_bytes(from, &to).unwrap_or(false) {
                continue;
            }
            trash::put(root, &paths::relative(root, &to).unwrap_or_default())?;
        }
        // Текстуры всегда копируем: на них могут ссылаться и другие модели человека.
        if mode == Import::Move && from == source {
            files::relocate(from, &to)?;
        } else {
            fs::copy(from, &to)?;
        }
    }
    paths::relative(root, &to).ok_or_else(|| AppError::new("outside", name))
}

/// Картинки прямо в папке карточки, которые нужны её моделям. В референсах им не место.
pub fn skins(dir: &Path) -> Vec<String> {
    let Ok(items) = fs::read_dir(dir) else { return Vec::new() };
    let files: Vec<_> = items.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_file())).map(|e| e.path()).collect();
    let used: HashSet<String> = files
        .iter()
        .filter(|p| ext(p) == "mtl")
        .flat_map(|p| maps(&text(p, 2 * 1024 * 1024)).iter().flat_map(|v| names(v)).map(|n| n.to_lowercase()).collect::<Vec<_>>())
        .collect();
    let mut out: Vec<_> = files
        .iter()
        .filter_map(|p| Some(p.file_name()?.to_string_lossy().into_owned()))
        .filter(|n| used.contains(&n.to_lowercase()))
        .collect();
    out.sort();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(dir: &Path, name: &str, body: &str) {
        fs::create_dir_all(dir.join(name).parent().unwrap()).unwrap();
        fs::write(dir.join(name), body).unwrap();
    }
    fn inside(dir: &Path) -> Vec<String> {
        let mut v: Vec<_> = fs::read_dir(dir).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        v.sort();
        v
    }
    fn start() -> (tempfile::TempDir, tempfile::TempDir, String) {
        let (project, outside) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let card = cards::create(project.path(), "Мир/Персонажи", "Рыцарь", "").unwrap().path;
        (project, outside, card)
    }

    #[test]
    fn obj_brings_materials_and_textures() {
        let (p, o, card) = start();
        let (r, o) = (p.path(), o.path());
        put(o, "рыцарь.obj", "# Blender 5.3\nmtllib рыцарь.mtl\no Cube\nv 0 0 0\n");
        put(o, "рыцарь.mtl", "newmtl Тело\nKd 1 1 1\nmap_Kd textures\\тело рыцаря.png\nmap_Bump -bm 1.000000 Z:\\нет такого\\рельеф.png\nnewmtl Меч\nmap_Kd меч.png\n");
        put(o, "textures/тело рыцаря.png", "1");
        put(o, "textures/рельеф.png", "2");
        put(o, "меч.png", "3");
        put(o, "посторонняя.png", "4");
        let got = bring(r, &card, &o.join("рыцарь.obj"), Import::Copy, false).unwrap();
        assert_eq!(got, "Мир/Персонажи/Рыцарь/Модели/рыцарь/рыцарь.obj");
        let dir = r.join(&got).parent().unwrap().to_path_buf();
        assert_eq!(inside(&dir), ["меч.png", "рельеф.png", "рыцарь.mtl", "рыцарь.obj", "тело рыцаря.png"]);
        // Тот же файл ещё раз: ничего не меняется. Из папки проекта: остаётся на месте.
        assert_eq!(bring(r, &card, &o.join("рыцарь.obj"), Import::Copy, false).unwrap(), got);
        assert_eq!(bring(r, &card, &r.join(&got), Import::Copy, false).unwrap(), got);
        // Новая версия из Blender: сначала вопрос, потом прежняя в корзине.
        put(o, "рыцарь.obj", "mtllib рыцарь.mtl\nv 1 1 1\n");
        put(o, "меч.png", "33");
        assert_eq!(bring(r, &card, &o.join("рыцарь.obj"), Import::Copy, false).unwrap_err().code, "exists");
        assert_eq!(fs::read_to_string(dir.join("меч.png")).unwrap(), "3", "без ответа ничего не тронуто");
        bring(r, &card, &o.join("рыцарь.obj"), Import::Copy, true).unwrap();
        assert_eq!(fs::read_to_string(dir.join("меч.png")).unwrap(), "33");
        assert_eq!(trash::list(r).len(), 2);
        assert_eq!(bring(r, "Мир/Персонажи", &o.join("рыцарь.obj"), Import::Copy, false).unwrap_err().code, "missing");
    }

    #[test]
    fn other_formats_bring_what_they_mention() {
        let (p, o, card) = start();
        let (r, o) = (p.path(), o.path());
        put(o, "маг.fbx", "Kaydara FBX Binary ... RelativeFilename maps\\Body.PNG ...");
        put(o, "маг.fbm/body.png", "1");
        put(o, "лишняя.png", "2");
        put(
            o,
            "посох.gltf",
            r#"{"buffers": [{"uri": "%D0%BF%D0%BE%D1%81%D0%BE%D1%85.bin"}], "images": [{"uri": "data:image/png;base64,AA"}]}"#,
        );
        put(o, "посох.bin", "3");
        put(o, "дракон.bbmodel", "{}");
        let dir = |f: &str| r.join(bring(r, &card, &o.join(f), Import::Copy, false).unwrap()).parent().unwrap().to_path_buf();
        assert_eq!(inside(&dir("маг.fbx")), ["body.png", "маг.fbx"]);
        assert_eq!(inside(&dir("посох.gltf")), ["посох.bin", "посох.gltf"]);
        assert_eq!(inside(&dir("дракон.bbmodel")), ["дракон.bbmodel"]);
        bring(r, &card, &o.join("маг.fbx"), Import::Move, false).unwrap();
        assert!(o.join("маг.fbx").exists(), "такая модель уже есть, исходная не тронута");
        put(o, "щит.glb", "5");
        bring(r, &card, &o.join("щит.glb"), Import::Move, false).unwrap();
        assert!(!o.join("щит.glb").exists());
    }

    #[test]
    fn textures_lying_in_the_card_are_not_references() {
        let (p, _o, card) = start();
        let dir = p.path().join(&card);
        put(&dir, "рыцарь.mtl", "map_Kd -s 1 1 1 C:\\Users\\я\\Тело 1.png\n");
        put(&dir, "тело 1.png", "1");
        put(&dir, "эскиз.png", "2");
        assert_eq!(skins(&dir), ["тело 1.png"]);
        assert_eq!(cards::all(p.path()).unwrap()[0].skins, ["тело 1.png"]);
    }
}
