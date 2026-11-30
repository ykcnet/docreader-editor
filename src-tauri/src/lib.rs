// Tauri 外殼：Windows 與 Android 共用同一個進入點。
#[cfg(debug_assertions)]
use tauri::Manager;

use std::path::PathBuf;

/// 開發期診斷用：回報外殼與平台資訊（Android 為 "android"）。
#[tauri::command]
fn shell_info() -> serde_json::Value {
    serde_json::json!({
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "tauri": tauri::VERSION,
    })
}

/// 命令列帶入的檔案路徑（Windows 檔案關聯 / 測試用）。
///
/// 只接受實際存在的檔案，避免把奇怪的參數當成路徑。
pub struct StartupFile(pub Option<PathBuf>);

/// 命令列是否帶 `--annot-selftest`（驗證 sidecar 寫入用）。
pub struct AnnotSelfTest(pub bool);

#[tauri::command]
fn startup_file(state: tauri::State<'_, StartupFile>) -> Option<String> {
    state
        .0
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
fn annot_selftest(state: tauri::State<'_, AnnotSelfTest>) -> bool {
    state.0
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let startup = std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| p.is_file());
    let selftest = std::env::args().any(|a| a == "--annot-selftest");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_saf_document::init())
        .manage(StartupFile(startup))
        .manage(AnnotSelfTest(selftest))
        .invoke_handler(tauri::generate_handler![
            shell_info,
            startup_file,
            annot_selftest
        ])
        .setup(|app| {
            #[cfg(debug_assertions)]
            {
                if let Some(win) = app.get_webview_window("main") {
                    win.open_devtools();
                }
            }
            #[cfg(not(debug_assertions))]
            let _ = app;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("啟動 Tauri 失敗");
}
