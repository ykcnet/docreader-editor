// Windows 進入點：不顯示額外主控台視窗

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// 必須在任何視窗建立之前宣告 DPI 感知。
///
/// 沒有這段時，exe 是 DPI-unaware，Windows 會把整個視窗虛擬化放大，
/// 但 WebView2 仍回報真實 DPI，導致繪製比例不一致（內容被裁到畫面外）。
#[cfg(windows)]
fn enable_dpi_awareness() {
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    unsafe {
        SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
}

#[cfg(not(windows))]
fn enable_dpi_awareness() {}

fn main() {
    enable_dpi_awareness();
    docreader_editor_lib::run()
}
