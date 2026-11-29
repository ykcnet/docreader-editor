# HANDOFF.md

- 更新日期：2026-11-29
- 專案根目錄：`M:\dev\projects\DocReader-Editor`

## 目前狀態（階段 0 / 1 進行中）

### [已做] 架構底定

- Tauri 2 單一外殼同時支援 Windows 與 Android，**Capacitor 已放棄**
- Rust `textcodec` crate 編成 WASM，負責編碼偵測與換行／BOM 保留
- 檔案存取走 `core/src/io/gateway.ts` 抽象（Tauri / 瀏覽器兩種實作）
- 決策文件：`docs/adr-0001-shell-and-rust-core.md`

### [已做] 可執行成果

| 項目 | 指令 | 結果 |
|---|---|---|
| 編碼核心單元測試 | `cargo test --manifest-path core/crates/textcodec/Cargo.toml` | 5/5 通過 |
| WASM 建置 | `pnpm wasm` | 232 KB |
| 前端建置 | `pnpm core:build` | 通過 |
| Windows 建置 | `pnpm tauri build --no-bundle` | `src-tauri/target/release/docreader-editor.exe`（11.0 MB）|
| Android 建置 | `pnpm tauri android build --apk --target aarch64` | 12.4 MB APK（簽章後）|

### [證據] 實機與瀏覽器驗證

- Windows 啟動畫面：`docs/evidence/win-spike.png`
- 瀏覽器（Edge headless，同 WebView2 引擎）自我測試 4/4：`docs/evidence/core-dom.html`
- Android 實機（23078PND5G / Android 16 / arm64）自我測試 4/4：`docs/evidence/and-01-boot.png`
- Android SAF 開檔成功，正確判定 **Big5 + CRLF**：`docs/evidence/and-06-opened.png`

### [限制] Android 無法存回原檔（目前最大阻塞）

- 現象：`Permission Denial: writing content://... requires MANAGE_DOCUMENTS, or grantUriPermission()`
- 證據：`docs/evidence/and-10-after-save.png`
- 根因：`tauri-plugin-dialog 2.8.4`（crates.io 最新）的 `open()` 用 `ACTION_GET_CONTENT`
  且未帶任何 `FLAG_GRANT_*`，只給臨時讀取授權
- 附帶缺陷：檔名顯示成 `1000040345`（document id），非真實檔名

### [待決] 下一步二選一

1. **自訂 Android plugin（建議）**：`ACTION_OPEN_DOCUMENT` + 讀寫 + persistable 授權，
   並以 `OpenableColumns.DISPLAY_NAME` 取檔名。約 100 行 Kotlin，需重新編 APK。
2. **改用「另存新檔」流程**：`ACTION_CREATE_DOCUMENT` 每次給寫授權，零改動但 UX 較差。

決策前不要動 `core/src/io/gateway.ts` 的介面。

## 環境需求

```powershell
. M:\dev\tools\env.ps1          # Node / pnpm / PATH
. .\tools\env-android.ps1       # JAVA_HOME / ANDROID_HOME / NDK_HOME
```

| 工具 | 位置 / 版本 |
|---|---|
| Rust | 1.99.1（targets: wasm32、4 個 Android ABI 已裝）|
| wasm-pack | `M:\dev\tools\wasm-pack\wasm-pack.exe` 0.15.1 |
| NDK | `M:\dev\tools\android-sdk\ndk\27.3.13750724` |
| JDK | `M:\dev\tools\jdk` 21.0.13 |
| Gradle | 由 wrapper 下載 9.6.1 |

## 已知環境雷

- pnpm 12 的設定搬到 `core/pnpm-workspace.yaml`，且 `allowBuilds` 需寫成 mapping
  （`esbuild: true`），寫成 list 會 `ERR_PNPM_INVALID_SETTING`
- wasm-pack 內附 binaryen 太舊，`wasm-opt` 會因 bulk-memory 失敗；
  已在 `core/crates/textcodec/Cargo.toml` 設 `wasm-opt = false`
- Rust `[profile.release] strip = true` 會讓 wasm-bindgen 偵測不到 target features，**不要開**
- PowerShell 5.1 讀無 BOM 的 UTF-8 `.ps1` 會亂碼 → `tools/*.ps1` 註解一律用 ASCII
- 小米 HyperOS 的 `adb shell input` 被 `INJECT_EVENTS` 擋（USB／無線都一樣），
  無法自動化點擊，UI 驗證需人工操作

## 驗證指令

```powershell
powershell -File tools\capture-win.ps1              # Windows 截圖
powershell -File tools\adb-shot.ps1 -Name and-x      # Android 截圖
powershell -File tools\verify-file.ps1               # 拉檔並與 fixture 逐位元組比對
```

## 測試樣本

`docs/fixtures/`：`sample-big5-crlf.txt`、`sample-utf8-bom.txt`、`sample-utf8-lf.md`
（裝置上放在 `/sdcard/Download/DocReaderTest/`）

## 注意

- `tools/dev-keystore.jks` 只用於本機測試簽章，**不可用於正式發布**；
  正式簽章金鑰應放 `M:\dev\shared\secrets`，不進 Git
