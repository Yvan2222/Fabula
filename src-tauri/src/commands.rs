//! Всё, что окно может попросить у ядра. Команды помечены `async`, чтобы долгое
//! копирование не останавливало окно.

use crate::error::{AppError, Result};
use crate::files::{Import, Moved, TextDoc};
use crate::{appdata, backup, cards, files, graph, links, models, paths, pins, project, search, trash, watch};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Default)]
pub struct Open {
    root: Mutex<Option<PathBuf>>,
    watch: Mutex<Option<watch::Watch>>,
}

impl Open {
    fn root(&self) -> Result<PathBuf> {
        self.root.lock().unwrap().clone().ok_or_else(|| AppError::new("noproject", ""))
    }
}

#[derive(Serialize)]
pub struct Project {
    path: String,
    name: String,
}

fn start(app: &AppHandle, open: &Open, root: PathBuf) -> Result<Project> {
    if !root.is_dir() {
        return Err(AppError::new("missing", root.to_string_lossy()));
    }
    // Окну разрешено показывать картинки, звук и видео только из папки открытого проекта.
    app.asset_protocol_scope().allow_directory(&root, true).map_err(|e| AppError::new("io", e.to_string()))?;
    *open.watch.lock().unwrap() = None;
    let name = root.file_name().map_or_else(|| root.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned());
    let out = Project { path: root.to_string_lossy().into_owned(), name };
    *open.root.lock().unwrap() = Some(root);
    Ok(out)
}

#[tauri::command(async)]
pub fn project_open(app: AppHandle, open: State<'_, Open>, path: String) -> Result<Project> {
    start(&app, &open, PathBuf::from(path))
}

#[tauri::command(async)]
pub fn project_create(app: AppHandle, open: State<'_, Open>, parent: String, name: String) -> Result<Project> {
    start(&app, &open, project::create(Path::new(&parent), &name)?)
}

#[tauri::command(async)]
pub fn project_fill(open: State<'_, Open>) -> Result<()> {
    project::fill(&open.root()?)
}

#[tauri::command(async)]
pub fn project_close(open: State<'_, Open>) {
    *open.watch.lock().unwrap() = None;
    *open.root.lock().unwrap() = None;
}

#[tauri::command(async)]
pub fn project_list(open: State<'_, Open>, hidden: bool) -> Result<project::Listing> {
    project::list(&open.root()?, hidden, project::LIMIT)
}

#[tauri::command(async)]
pub fn project_watch(app: AppHandle, open: State<'_, Open>, on: bool) -> Result<()> {
    let root = open.root()?;
    let fresh = if on {
        let tell = move |paths: Vec<String>| {
            let _ = app.emit("disk", paths);
        };
        Some(watch::start(root, tell).map_err(|e| AppError::new("nowatch", e.to_string()))?)
    } else {
        None
    };
    *open.watch.lock().unwrap() = fresh;
    Ok(())
}

#[tauri::command(async)]
pub fn text_read(open: State<'_, Open>, path: String) -> Result<TextDoc> {
    files::read_text(&open.root()?, &path)
}

#[tauri::command(async)]
pub fn text_write(open: State<'_, Open>, path: String, text: String, expected: Option<String>) -> Result<String> {
    files::write_text(&open.root()?, &path, &text, expected.as_deref())
}

#[tauri::command(async)]
pub fn file_create(open: State<'_, Open>, dir: String, name: String, folder: bool) -> Result<String> {
    files::create(&open.root()?, &dir, &name, folder)
}

/// Файлы переехали: закрепления нод и карточек идут за ними.
fn follow(root: &Path, moved: &[Moved]) {
    graph::follow(root, moved);
    if moved.iter().any(|m| m.from != m.to) {
        cards::follow(root, moved);
        links::follow(root, moved);
    }
}

#[tauri::command(async)]
pub fn file_rename(open: State<'_, Open>, path: String, name: String) -> Result<String> {
    let root = open.root()?;
    let to = files::rename(&root, &path, &name)?;
    follow(&root, &[Moved { from: path, to: to.clone() }]);
    Ok(to)
}

#[tauri::command(async)]
pub fn file_move(open: State<'_, Open>, paths: Vec<String>, dir: String) -> Result<Vec<Moved>> {
    let root = open.root()?;
    let moved = files::move_to(&root, &paths, &dir)?;
    follow(&root, &moved);
    Ok(moved)
}

#[tauri::command(async)]
pub fn file_duplicate(open: State<'_, Open>, path: String) -> Result<String> {
    let root = open.root()?;
    let to = files::duplicate(&root, &path)?;
    cards::settle_copy(&root, &path, &to);
    Ok(to)
}

#[tauri::command(async)]
pub fn file_import(open: State<'_, Open>, sources: Vec<PathBuf>, dir: String, mode: Import) -> Result<Vec<String>> {
    files::import(&open.root()?, &sources, &dir, mode)
}

#[tauri::command(async)]
pub fn source_look(sources: Vec<PathBuf>) -> Result<Vec<files::Source>> {
    files::look(&sources)
}

#[tauri::command(async)]
pub fn file_adopt(open: State<'_, Open>, source: PathBuf, dir: String, mode: Import) -> Result<String> {
    files::adopt(&open.root()?, &source, &dir, mode)
}

/// Картинка приходит сырыми байтами, а папка и имя — в заголовках: русские буквы там закодированы процентами.
#[tauri::command(async)]
pub fn file_put(open: State<'_, Open>, request: tauri::ipc::Request<'_>) -> Result<String> {
    let text =
        |key: &str| request.headers().get(key).and_then(|v| v.to_str().ok()).map(unescape).ok_or_else(|| AppError::new("badname", key));
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err(AppError::new("notext", "")) };
    files::put(&open.root()?, &text("x-dir")?, &text("x-name")?, bytes)
}

pub fn unescape(s: &str) -> String {
    let raw = s.as_bytes();
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        let code = (raw[i] == b'%')
            .then(|| raw.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| std::str::from_utf8(h).ok())
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        out.push(code.unwrap_or(raw[i]));
        i += if code.is_some() { 3 } else { 1 };
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn shell(r: std::result::Result<(), tauri_plugin_opener::Error>) -> Result<()> {
    r.map_err(|e| AppError::new("shell", e.to_string()))
}

/// Показать файл в Проводнике.
#[tauri::command(async)]
pub fn file_reveal(app: AppHandle, open: State<'_, Open>, path: String) -> Result<()> {
    shell(app.opener().reveal_item_in_dir(paths::resolve(&open.root()?, &path)?))
}

/// Открыть в программе, которая назначена в системе.
#[tauri::command(async)]
pub fn file_launch(app: AppHandle, open: State<'_, Open>, path: String) -> Result<()> {
    shell(app.opener().open_path(paths::resolve(&open.root()?, &path)?.to_string_lossy(), None::<&str>))
}

#[tauri::command(async)]
pub fn trash_put(open: State<'_, Open>, paths: Vec<String>) -> Result<Vec<trash::Trashed>> {
    let root = open.root()?;
    paths.iter().map(|p| trash::put(&root, p)).collect()
}

#[tauri::command(async)]
pub fn trash_list(open: State<'_, Open>) -> Result<Vec<trash::Trashed>> {
    Ok(trash::list(&open.root()?))
}

#[tauri::command(async)]
pub fn trash_restore(open: State<'_, Open>, ids: Vec<String>) -> Result<Vec<String>> {
    let root = open.root()?;
    ids.iter().map(|id| trash::restore(&root, id)).collect()
}

#[tauri::command(async)]
pub fn trash_purge(open: State<'_, Open>, days: Option<u32>) -> Result<usize> {
    trash::purge(&open.root()?, days)
}

#[tauri::command(async)]
pub fn copy_daily(open: State<'_, Open>, keep: usize) -> Result<Option<String>> {
    backup::daily(&open.root()?, keep)
}

#[tauri::command(async)]
pub fn copy_make(open: State<'_, Open>, keep: usize) -> Result<Option<String>> {
    backup::make(&open.root()?, keep)
}

#[tauri::command(async)]
pub fn copy_list(open: State<'_, Open>) -> Result<Vec<backup::Copy>> {
    Ok(backup::list(&open.root()?))
}

#[tauri::command(async)]
pub fn copy_changes(open: State<'_, Open>, id: String) -> Result<Vec<backup::Change>> {
    backup::changes(&open.root()?, &id)
}

#[tauri::command(async)]
pub fn copy_read(open: State<'_, Open>, id: String, path: String) -> Result<String> {
    backup::read(&open.root()?, &id, &path)
}

#[tauri::command(async)]
pub fn copy_restore(open: State<'_, Open>, id: String, only: Option<Vec<String>>, keep: usize) -> Result<Vec<String>> {
    backup::restore(&open.root()?, &id, only.as_deref(), keep)
}

#[tauri::command(async)]
pub fn search_text(open: State<'_, Open>, query: String) -> Result<Vec<search::Hit>> {
    search::text(&open.root()?, &query, 60)
}

/// Все ссылки `[[…]]` в текстах проекта: из них окно узнаёт, где упомянуты ноды и карточки.
#[tauri::command(async)]
pub fn link_all(open: State<'_, Open>) -> Result<Vec<links::Link>> {
    links::all(&open.root()?)
}

#[tauri::command(async)]
pub fn scheme_all(open: State<'_, Open>) -> Result<Vec<graph::Scheme>> {
    graph::all(&open.root()?)
}

#[tauri::command(async)]
pub fn scheme_create(open: State<'_, Open>, series: String, name: String) -> Result<String> {
    graph::create(&open.root()?, &series, &name)
}

#[tauri::command(async)]
pub fn scheme_copy(open: State<'_, Open>, path: String, name: String) -> Result<String> {
    graph::copy(&open.root()?, &path, &name)
}

#[tauri::command(async)]
pub fn scheme_save(open: State<'_, Open>, path: String, layout: graph::Layout) -> Result<()> {
    graph::save(&open.root()?, &path, &layout)
}

#[tauri::command(async)]
pub fn node_create(open: State<'_, Open>, dir: String, title: String) -> Result<graph::Node> {
    graph::node_create(&open.root()?, &dir, &title)
}

#[tauri::command(async)]
pub fn node_edit(open: State<'_, Open>, path: String, title: String, note: String) -> Result<graph::Node> {
    let root = open.root()?;
    let node = graph::node_edit(&root, &path, &title, &note)?;
    follow(&root, &[Moved { from: path, to: node.path.clone() }]);
    Ok(node)
}

#[tauri::command(async)]
pub fn node_move(open: State<'_, Open>, from: String, dir: String, name: Option<String>) -> Result<Moved> {
    let root = open.root()?;
    let moved = graph::node_move(&root, &from, &dir, name.as_deref())?;
    follow(&root, std::slice::from_ref(&moved));
    Ok(moved)
}

#[tauri::command(async)]
pub fn node_pins(open: State<'_, Open>, path: String, pins: pins::Pins) -> Result<graph::Node> {
    graph::node_pins(&open.root()?, &path, &pins)
}

#[tauri::command(async)]
pub fn card_all(open: State<'_, Open>) -> Result<Vec<cards::Card>> {
    cards::all(&open.root()?)
}

#[tauri::command(async)]
pub fn card_create(open: State<'_, Open>, section: String, title: String, view: String) -> Result<cards::Card> {
    cards::create(&open.root()?, &section, &title, &view)
}

#[tauri::command(async)]
pub fn card_make(open: State<'_, Open>, path: String, view: String) -> Result<cards::Card> {
    cards::make(&open.root()?, &path, &view)
}

#[tauri::command(async)]
pub fn card_save(open: State<'_, Open>, path: String, data: cards::Data) -> Result<cards::Card> {
    cards::save(&open.root()?, &path, &data)
}

#[tauri::command(async)]
pub fn card_rename(open: State<'_, Open>, path: String, title: String) -> Result<cards::Card> {
    let root = open.root()?;
    let card = cards::rename(&root, &path, &title)?;
    follow(&root, &[Moved { from: path, to: card.path.clone() }]);
    // Ссылки внутри самой карточки только что поменялись.
    cards::read(&root, &card.path)
}

#[tauri::command(async)]
pub fn card_model(open: State<'_, Open>, card: String, source: PathBuf, mode: Import, replace: bool) -> Result<String> {
    models::bring(&open.root()?, &card, &source, mode, replace)
}

/// Открытые вкладки и раскрытые папки: лежат в самом проекте и переезжают вместе с ним.
fn state_file(open: &Open) -> Result<PathBuf> {
    Ok(open.root()?.join(paths::SERVICE).join("state.json"))
}

#[tauri::command(async)]
pub fn state_load(open: State<'_, Open>) -> Result<Option<String>> {
    Ok(appdata::load_settings(&state_file(&open)?))
}

#[tauri::command(async)]
pub fn state_save(open: State<'_, Open>, text: String) -> Result<()> {
    appdata::save_settings(&state_file(&open)?, &text)
}

fn settings_file(app: &AppHandle) -> Result<PathBuf> {
    let dir = app.path().app_config_dir().map_err(|e| AppError::new("io", e.to_string()))?;
    Ok(dir.join("settings.json"))
}

#[tauri::command(async)]
pub fn settings_load(app: AppHandle) -> Result<Option<String>> {
    Ok(appdata::load_settings(&settings_file(&app)?))
}

#[tauri::command(async)]
pub fn settings_save(app: AppHandle, text: String) -> Result<()> {
    appdata::save_settings(&settings_file(&app)?, &text)
}

/// `langs` → «Языки», `themes` → «Темы».
fn data_dir(app: &AppHandle, kind: &str) -> Result<PathBuf> {
    let name = match kind {
        "langs" => "Языки",
        "themes" => "Темы",
        _ => return Err(AppError::new("outside", kind)),
    };
    let own = app.path().app_data_dir().map_err(|e| AppError::new("io", e.to_string()))?;
    let near = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf));
    Ok(appdata::base(near, own).join(name))
}

#[tauri::command(async)]
pub fn data_list(app: AppHandle, kind: String) -> Result<Vec<appdata::DataFile>> {
    Ok(appdata::read_all(&data_dir(&app, &kind)?))
}

#[tauri::command(async)]
pub fn data_add(app: AppHandle, kind: String, name: String, text: String) -> Result<String> {
    appdata::add(&data_dir(&app, &kind)?, &name, &text)
}

#[tauri::command(async)]
pub fn data_add_file(app: AppHandle, kind: String, from: PathBuf) -> Result<String> {
    appdata::add_file(&data_dir(&app, &kind)?, &from)
}

#[tauri::command(async)]
pub fn data_remove(app: AppHandle, kind: String, name: String) -> Result<()> {
    appdata::remove(&data_dir(&app, &kind)?, &name)
}

#[tauri::command(async)]
pub fn data_reveal(app: AppHandle, kind: String) -> Result<()> {
    let dir = data_dir(&app, &kind)?;
    std::fs::create_dir_all(&dir)?;
    shell(app.opener().open_path(dir.to_string_lossy(), None::<&str>))
}

#[cfg(test)]
mod tests {
    #[test]
    fn russian_names_in_headers() {
        assert_eq!(super::unescape("%D0%A0%D0%B5%D1%84/a%20b.png"), "Реф/a b.png");
        assert_eq!(super::unescape("100%"), "100%");
    }
}
