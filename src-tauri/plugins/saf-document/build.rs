const COMMANDS: &[&str] = &[
    "open_document",
    "create_document",
    "create_in_downloads",
    "take_launch_document",
    "take_pending_create",
];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .try_build()
        .expect("建立 saf-document plugin 失敗");
}
