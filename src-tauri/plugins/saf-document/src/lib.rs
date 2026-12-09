//! Android 專用的文件選擇器。
//!
//! 為什麼不用 `tauri-plugin-dialog` 的 `open()`：
//! 它用 `Intent.ACTION_GET_CONTENT` 且沒有帶任何 `FLAG_GRANT_*`，
//! 回傳的 `content://` URI 只有臨時讀取授權，寫回原檔必定失敗
//! （實測 `Permission Denial ... requires MANAGE_DOCUMENTS`）。
//!
//! 本 plugin 改用 `ACTION_OPEN_DOCUMENT` 並加上讀、寫、persistable 三種授權，
//! 再以 `takePersistableUriPermission` 保留授權，同時用
//! `OpenableColumns.DISPLAY_NAME` 取得真實檔名。

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;
use tauri::Runtime;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedDocument {
    /// content:// URI，後續交給 tauri-plugin-fs 讀寫
    pub uri: String,
    /// 真實檔名（DISPLAY_NAME）
    pub name: String,
    /// 位元組大小，未知時為 0
    pub size: u64,
}

#[cfg(target_os = "android")]
pub struct SafDocumentHandle<R: Runtime>(pub PluginHandle<R>);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateRequest {
    name: String,
    mime: String,
}

/// 新增 Android 文件（ACTION_CREATE_DOCUMENT），回傳可讀寫的 URI 與檔名。
#[tauri::command]
async fn create_document<R: Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    mime: String,
) -> Result<Option<PickedDocument>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let handle = app.state::<SafDocumentHandle<R>>();
        handle
            .0
            .run_mobile_plugin::<Option<PickedDocument>>("createDocument", CreateRequest { name, mime })
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, name, mime);
        Err("create_document 僅在 Android 提供；桌面請用 tauri-plugin-dialog".into())
    }
}

/// 直接在 Android「下載」建立檔案（MediaStore，不開對話框）。
#[tauri::command]
async fn create_in_downloads<R: Runtime>(
    app: tauri::AppHandle<R>,
    name: String,
    mime: String,
) -> Result<Option<PickedDocument>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let handle = app.state::<SafDocumentHandle<R>>();
        handle
            .0
            .run_mobile_plugin::<Option<PickedDocument>>(
                "createInDownloads",
                CreateRequest { name, mime },
            )
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, name, mime);
        Err("create_in_downloads 僅在 Android 提供".into())
    }
}

/// 取出由其他 App 以 VIEW／SEND 帶入的檔案。
#[tauri::command]
async fn take_launch_document<R: Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<PickedDocument>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let handle = app.state::<SafDocumentHandle<R>>();
        handle
            .0
            .run_mobile_plugin::<Option<PickedDocument>>("takeLaunchDocument", ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(None)
    }
}

/// 取出「上次建立但可能因行程重建而沒接到的檔案」。
#[tauri::command]
async fn take_pending_create<R: Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<PickedDocument>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let handle = app.state::<SafDocumentHandle<R>>();
        handle
            .0
            .run_mobile_plugin::<Option<PickedDocument>>("takePendingCreate", ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(None)
    }
}

/// 開啟 Android 文件選擇器，回傳可讀寫的 URI 與檔名。
///
/// 使用者取消時回傳 `Err("cancelled")`。
#[tauri::command]
async fn open_document<R: Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Option<PickedDocument>, String> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let handle = app.state::<SafDocumentHandle<R>>();
        handle
            .0
            .run_mobile_plugin::<Option<PickedDocument>>("openDocument", ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Err("open_document 僅在 Android 提供；桌面請用 tauri-plugin-dialog".into())
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("saf-document")
        .invoke_handler(tauri::generate_handler![
            open_document,
            create_document,
            create_in_downloads,
            take_launch_document,
            take_pending_create
        ])
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            {
                use tauri::Manager;
                let handle = api.register_android_plugin("tw.ykc.docreader.saf", "SafDocumentPlugin")?;
                app.manage(SafDocumentHandle(handle));
            }
            let _ = (app, api);
            Ok(())
        })
        .build()
}
