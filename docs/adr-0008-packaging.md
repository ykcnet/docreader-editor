# ADR-0008 打包與發布（Windows 安裝檔、APK、檔案關聯）

- 日期：2026-11-29
- 狀態：**安裝檔與簽章流程已建立**；安裝實機驗證未做

## 一、Windows：NSIS 安裝檔

```json
"bundle": {
  "targets": ["nsis"],
  "windows": { "nsis": { "installMode": "currentUser", "languages": ["SimpChinese","TradChinese","English"] } }
}
```

- 產物：`src-tauri/target/release/bundle/nsis/DocReader_0.1.0_x64-setup.exe`（3.94 MB）
- `installMode: currentUser` 不需要管理員權限，安裝到使用者目錄
- 首次建置會下載 NSIS 與 `nsis_tauri_utils.dll`

## 二、檔案關聯

`bundle.fileAssociations` 分成四組，安裝時寫入登錄檔並在「開啟方式」出現：

| 群組 | 副檔名 |
|---|---|
| Document | txt, md, pdf |
| WordDocument | docx, odt, ott |
| Spreadsheet | xlsx, xlsm, ods, ots |
| Presentation | pptx, odp, otp |

關聯指令為 `"<安裝路徑>\DocReader.exe" "%1"`，程式端由 `startup_file` command
讀取命令列參數並自動開啟（已實作、已驗證）。

**未驗證**：實際安裝後雙擊檔案的流程（安裝會寫入使用者系統，需人工確認後再測）。

## 三、Android：APK 簽章

- 測試階段用 `tools/dev-keystore.jks`（**不可用於正式發布**）
- 正式流程：`zipalign -p 4` → `apksigner sign` → 產生 `.sha256`
- **Avast 等防毒會攔截側載的自簽 APK**（未知來源掃描），
  需要在防毒的白名單加入 `tw.ykc.docreader.editor`，或暫時關閉應用程式掃描

## 四、發布腳本

`tools/Build-Release.ps1`（ASCII 註解）會：

1. `pnpm tauri build` → 複製 NSIS 安裝檔
2. `pnpm tauri android build --apk` → zipalign → apksigner → 複製 APK
3. 兩者都產生 `.sha256`

產物統一到 `M:\dev\releases\DocReader-Editor\<版本>\`。

## 五、Tauri updater（未實作）

需要一個 HTTPS 端點提供 `latest.json` 與簽章金鑰。目前沒有伺服器，
先不啟用；若日後要加，步驟是：

1. `tauri signer generate` 產生更新金鑰（存放於 `M:\dev\shared\secrets`）
2. `plugins.updater.endpoints` 指向靜態 JSON
3. CI 或本機腳本上傳新版本與 `latest.json`

## 已知限制

- 安裝檔未在乾淨機器上實測（只確認產出與 NSIS 腳本含 `APP_ASSOCIATE`）
- 未做程式碼簽章（Windows SmartScreen 會提示未知發行者）
- APK 未上架、未做自動更新
