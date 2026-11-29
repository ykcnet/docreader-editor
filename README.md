# DocReader Editor

跨平台（Windows / Android）文件閱讀與輕量編輯 App。

- 規格書：`DocReader-Editor.md`
- 架構決策：`docs/adr-0001-shell-and-rust-core.md`
- 交接紀錄：`HANDOFF.md`

## 目前進度

階段 0（骨架驗證）＋階段 1 的 TXT 編碼核心已完成：

- Tauri 2 單一外殼同時支援 Windows 與 Android（原規劃的 Capacitor 已不採用）
- Rust `textcodec` 編譯成 WASM，負責編碼偵測（UTF-8 / Big5 / GB18030）、
  BOM 與換行風格保留
- 檔案存取經 `core/src/io/gateway.ts` 抽象，Android 走 SAF

## 目錄

```
core/                 Vite + TypeScript 前端
  src/main.ts         閱讀／編輯畫面與自我測試
  src/io/gateway.ts   檔案存取抽象（Tauri / 瀏覽器）
  crates/textcodec/   Rust 編碼核心（wasm-bindgen）
  pkg/                WASM 產物（pnpm wasm 產生，不進版控）
src-tauri/            Tauri 2 外殼（Windows + Android）
  gen/android/        Android 專案（tauri android init 產生）
tools/                建置與驗證輔助腳本
docs/fixtures/        測試樣本檔（Big5、UTF-8 BOM、UTF-8）
docs/evidence/        驗證截圖與輸出
```

## 建置

```powershell
. M:\dev\tools\env.ps1
pnpm install
pnpm --dir core install
pnpm wasm              # Rust → WASM（需 wasm-pack）
pnpm core:build        # 前端產物

# Windows
pnpm tauri build --no-bundle

# Android（需要 JAVA_HOME / ANDROID_HOME / NDK_HOME）
. .\tools\env-android.ps1
pnpm tauri android build --apk --target aarch64
```

產物：

- Windows：`src-tauri/target/release/docreader-editor.exe`
- Android：`src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk`

## 驗證

```powershell
cargo test --manifest-path core/crates/textcodec/Cargo.toml   # 編碼核心單元測試
powershell -File tools/capture-win.ps1                        # Windows 截圖
powershell -File tools/adb-shot.ps1 -Name my-shot             # Android 截圖
```
