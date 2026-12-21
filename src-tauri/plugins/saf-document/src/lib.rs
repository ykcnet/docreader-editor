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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterInfo {
    pub name: String,
    pub is_default: bool,
    /// 額外說明（例如「網路印表機」），沒有就空字串
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrintHtmlRequest {
    html: String,
    job_name: String,
    printer: String,
}

#[derive(Debug, Deserialize)]
struct PrinterListResponse {
    printers: Vec<PrinterInfo>,
}

/// 自動偵測可用印表機。
#[tauri::command]
async fn print_list_printers<R: Runtime>(
    app: tauri::AppHandle<R>,
) -> Result<Vec<PrinterInfo>, String> {
    #[cfg(windows)]
    {
        let _ = app;
        Ok(windows_print::list_printers())
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let handle = app.state::<SafDocumentHandle<R>>();
        let resp = handle
            .0
            .run_mobile_plugin::<PrinterListResponse>("listPrinters", ())
            .map_err(|e| e.to_string())?;
        Ok(resp.printers)
    }
    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = app;
        Ok(Vec::new())
    }
}

/// 列印目前畫面內容。
///
/// Windows：`printer` 非空時用 WebView2 直接送到該印表機；空白則開系統列印對話框。
/// Android：把自包含的 `html` 交給系統列印服務（PrintManager）。
#[tauri::command]
async fn print_html<R: Runtime>(
    app: tauri::AppHandle<R>,
    html: String,
    job_name: String,
    printer: String,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let _ = (html, job_name);
        let window = {
            use tauri::Manager;
            app.get_webview_window("main")
                .ok_or_else(|| "找不到主視窗".to_string())?
        };
        if printer.trim().is_empty() {
            window
                .eval("window.print()")
                .map_err(|e| format!("開啟列印對話框失敗：{e}"))
        } else {
            windows_print::print_to_printer(&window, &printer)
        }
    }
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let handle = app.state::<SafDocumentHandle<R>>();
        let _: serde_json::Value = handle
            .0
            .run_mobile_plugin(
                "printHtml",
                PrintHtmlRequest {
                    html,
                    job_name,
                    printer,
                },
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "android")))]
    {
        let _ = (app, html, job_name, printer);
        Err("此平台尚未支援列印".into())
    }
}

#[cfg(windows)]
mod windows_print {
    use super::PrinterInfo;
    use std::sync::mpsc;
    use std::sync::Mutex;
    use std::time::Duration;
    use tauri::{Runtime, WebviewWindow};
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Environment6, ICoreWebView2PrintCompletedHandler,
        ICoreWebView2PrintCompletedHandler_Impl, ICoreWebView2PrintSettings2, ICoreWebView2_16,
        COREWEBVIEW2_PRINT_STATUS, COREWEBVIEW2_PRINT_STATUS_SUCCEEDED,
    };
    use windows::core::{implement, HRESULT, Interface, PCWSTR};
    use windows::Win32::Graphics::Printing::{
        EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL,
        PRINTER_INFO_4W,
    };

    fn default_printer() -> Option<String> {
        let mut len: u32 = 0;
        unsafe {
            let _ = GetDefaultPrinterW(None, &mut len);
        }
        if len == 0 {
            return None;
        }
        let mut buf = vec![0u16; len as usize];
        let ok = unsafe { GetDefaultPrinterW(Some(windows::core::PWSTR(buf.as_mut_ptr())), &mut len) };
        if !ok.as_bool() {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..end]))
    }

    pub fn list_printers() -> Vec<PrinterInfo> {
        let default = default_printer();
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed: u32 = 0;
        let mut returned: u32 = 0;
        unsafe {
            let _ = EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut returned);
        }
        if needed == 0 {
            return Vec::new();
        }
        // PRINTER_INFO_4W 內含指標，緩衝區需對齊 usize
        let words = (needed as usize).div_ceil(std::mem::size_of::<usize>());
        let mut raw = vec![0usize; words];
        let bytes = unsafe {
            std::slice::from_raw_parts_mut(raw.as_mut_ptr() as *mut u8, needed as usize)
        };
        let ok = unsafe {
            EnumPrintersW(flags, PCWSTR::null(), 4, Some(bytes), &mut needed, &mut returned)
        };
        if ok.is_err() || returned == 0 {
            return Vec::new();
        }
        let infos = unsafe {
            std::slice::from_raw_parts(raw.as_ptr() as *const PRINTER_INFO_4W, returned as usize)
        };
        let mut out = Vec::with_capacity(infos.len());
        for info in infos {
            if info.pPrinterName.is_null() {
                continue;
            }
            let name = unsafe { info.pPrinterName.to_string() }.unwrap_or_default();
            if name.is_empty() {
                continue;
            }
            let is_default = default.as_deref() == Some(name.as_str());
            let detail = if info.Attributes & windows::Win32::Graphics::Printing::PRINTER_ATTRIBUTE_NETWORK != 0 {
                "網路印表機".to_string()
            } else if is_default {
                "預設".to_string()
            } else {
                String::new()
            };
            out.push(PrinterInfo { name, is_default, detail });
        }
        out.sort_by(|a, b| b.is_default.cmp(&a.is_default).then(a.name.cmp(&b.name)));
        out
    }

    #[implement(ICoreWebView2PrintCompletedHandler)]
    struct PrintDone(Mutex<Option<mpsc::Sender<Result<(), String>>>>);

    impl ICoreWebView2PrintCompletedHandler_Impl for PrintDone_Impl {
        fn Invoke(
            &self,
            errorcode: HRESULT,
            result: COREWEBVIEW2_PRINT_STATUS,
        ) -> windows::core::Result<()> {
            let outcome = if errorcode.is_ok() && result == COREWEBVIEW2_PRINT_STATUS_SUCCEEDED {
                Ok(())
            } else if result == webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE {
                Err("印表機無法使用（可能已離線或被移除）".to_string())
            } else {
                Err(format!("列印失敗（{errorcode:?}）"))
            };
            if let Ok(mut guard) = self.0.lock() {
                if let Some(tx) = guard.take() {
                    let _ = tx.send(outcome);
                }
            }
            Ok(())
        }
    }

    pub fn print_to_printer<R: Runtime>(
        window: &WebviewWindow<R>,
        printer: &str,
    ) -> Result<(), String> {
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let name = printer.to_string();
        let start_err: std::sync::Arc<Mutex<Option<String>>> = std::sync::Arc::new(Mutex::new(None));
        let start_slot = start_err.clone();
        window
            .with_webview(move |wv| {
                let result = (|| -> windows::core::Result<()> {
                    let controller = wv.controller();
                    let env = wv.environment();
                    let settings = unsafe {
                        env.cast::<ICoreWebView2Environment6>()?
                            .CreatePrintSettings()?
                    };
                    let wide: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
                    unsafe {
                        settings
                            .cast::<ICoreWebView2PrintSettings2>()?
                            .SetPrinterName(PCWSTR(wide.as_ptr()))?;
                    }
                    let webview = unsafe { controller.CoreWebView2()? };
                    let wv16 = webview.cast::<ICoreWebView2_16>()?;
                    let handler: ICoreWebView2PrintCompletedHandler =
                        PrintDone(Mutex::new(Some(tx))).into();
                    unsafe { wv16.Print(&settings, &handler) }
                })();
                if let Err(e) = result {
                    if let Ok(mut slot) = start_slot.lock() {
                        *slot = Some(format!("無法啟動列印：{e}"));
                    }
                }
            })
            .map_err(|e| format!("無法存取 WebView：{e}"))?;
        if let Some(e) = start_err.lock().ok().and_then(|mut s| s.take()) {
            return Err(e);
        }
        match rx.recv_timeout(Duration::from_secs(120)) {
            Ok(res) => res,
            Err(_) => Err("列印逾時".to_string()),
        }
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("saf-document")
        .invoke_handler(tauri::generate_handler![
            open_document,
            create_document,
            create_in_downloads,
            take_launch_document,
            take_pending_create,
            print_list_printers,
            print_html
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
