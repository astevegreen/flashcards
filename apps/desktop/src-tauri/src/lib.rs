//! Tauri v2 desktop shell (§10.1, §15 Phase 8).
//!
//! Wraps the identical `apps/web/dist` bundle. All app logic lives in TypeScript
//! (`@flash/platform-tauri/native`); this crate only registers the plugins it calls:
//! SQLite storage, filesystem + watcher, dialogs, `flashcards://` deep links, the system
//! browser opener, Rust-side HTTP (OAuth token exchange) and the loopback OAuth server.
//! The only app-defined commands are the OS keychain accessors in `secure_store`, the
//! iCloud Drive file I/O in `icloud` (macOS; elsewhere it reports iCloud as unavailable), and the
//! one-transaction SQL batch in `sql_batch` (over tauri-plugin-sql's pool), and
//! `updater_enabled` (whether this build was given an updater key, `updater`).

mod icloud;
mod secure_store;
mod sql_batch;
mod sqlite_hardening;
mod updater;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Must be registered first: forwards `flashcards://picker-callback` launches from a second
    // process to the running instance, where tauri-plugin-deep-link emits them to `onOpenUrl`.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
        // Relaunch after an update installs (macOS/Linux; the Windows installer restarts the app).
        builder = builder.plugin(tauri_plugin_process::init());
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_persisted_scope::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        // Study reminders (desktop notifications, shown while the app runs).
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_oauth::init())
        .invoke_handler(tauri::generate_handler![
            secure_store::secure_store_available,
            secure_store::secure_store_get,
            secure_store::secure_store_set,
            secure_store::secure_store_delete,
            icloud::icloud_supported,
            icloud::icloud_available,
            icloud::icloud_list_files,
            icloud::icloud_read_file,
            icloud::icloud_read_chunk,
            icloud::icloud_write_file,
            sql_batch::sql_execute_batch,
            updater::updater_enabled,
        ])
        .setup(|app| {
            // Only a release build given an updater key registers the updater (`updater.rs`).
            #[cfg(desktop)]
            if updater::configured(app.config().plugins.0.get("updater")) {
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            // Installers register the scheme on Windows/Linux; dev and portable runs need it at runtime.
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(err) = app.deep_link().register_all() {
                    eprintln!("deep-link registration failed: {err}");
                }
            }
            if !sqlite_hardening::secure_delete_by_default() {
                eprintln!("SQLite was built without SQLITE_SECURE_DELETE; deleted rows stay on disk");
            }
            if !sqlite_hardening::attach_disabled() {
                eprintln!("SQLite was built without SQLITE_MAX_ATTACHED=0; ATTACH is allowed");
            }
            let _ = app;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Flashcards desktop shell");
}
