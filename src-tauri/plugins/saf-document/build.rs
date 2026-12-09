const COMMANDS: &[&str] = &["open_document", "create_document", "take_pending_create"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .try_build()
        .expect("建立 saf-document plugin 失敗");
}
