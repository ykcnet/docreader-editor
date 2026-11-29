// Tauri 外殼：Windows 與 Android 共用同一個進入點。
#[cfg(debug_assertions)]
use tauri::Manager;

/// 開發期診斷用：回報外殼與平台資訊（Android 為 "android"）。
#[tauri::command]
fn shell_info() -> serde_json::Value {
    serde_json::json!({
        "platform": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "tauri": tauri::VERSION,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_saf_document::init())
        .invoke_handler(tauri::generate_handler![shell_info])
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
