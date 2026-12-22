mod appdata;
mod backup;
mod cards;
mod commands;
mod error;
mod files;
mod graph;
mod links;
mod models;
mod paths;
mod pins;
mod project;
mod records;
mod search;
mod trash;
mod watch;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Второй запуск показывает уже открытое окно: две программы на одной папке мешали бы друг другу.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Обновления: программа сама проверяет Releases на GitHub и ставит новую версию по кнопке.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(commands::Open::default())
        .invoke_handler(tauri::generate_handler![
            commands::project_open,
            commands::project_create,
            commands::project_fill,
            commands::project_close,
            commands::project_list,
            commands::project_watch,
            commands::text_read,
            commands::text_write,
            commands::file_create,
            commands::file_rename,
            commands::file_move,
            commands::file_duplicate,
            commands::file_import,
            commands::source_look,
            commands::file_adopt,
            commands::file_put,
            commands::file_reveal,
            commands::file_launch,
            commands::trash_put,
            commands::trash_list,
            commands::trash_restore,
            commands::trash_purge,
            commands::copy_daily,
            commands::copy_make,
            commands::copy_list,
            commands::copy_changes,
            commands::copy_read,
            commands::copy_restore,
            commands::search_text,
            commands::link_all,
            commands::scheme_all,
            commands::scheme_create,
            commands::scheme_copy,
            commands::scheme_save,
            commands::node_create,
            commands::node_edit,
            commands::node_move,
            commands::node_pins,
            commands::card_all,
            commands::card_create,
            commands::card_make,
            commands::card_save,
            commands::card_rename,
            commands::card_model,
            commands::state_load,
            commands::state_save,
            commands::settings_load,
            commands::settings_save,
            commands::data_list,
            commands::data_add,
            commands::data_add_file,
            commands::data_remove,
            commands::data_reveal,
        ])
        .run(tauri::generate_context!())
        .expect("программа не запустилась");
}
