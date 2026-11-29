// Windows 進入點：不顯示額外主控台視窗
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    docreader_editor_lib::run()
}
