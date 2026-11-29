# ADR-0001 外殼選擇與 Rust 核心形態

- 日期：2026-11-29
- 狀態：**已驗證**（Windows 全通、Android 讀取通過、Android 寫回失敗待解）
- 決策者：專案擁有者 + AI 協作

## 背景

原規格書規劃「Windows 用 Tauri、Android 用 Capacitor，共用一份 web core」。
另有疑問：能否用 Rust 撰寫程式碼。

## 決策

### 1. 外殼：改用 Tauri 2 單一外殼，不採用 Capacitor

Tauri 2 已支援 Android，同一份 Rust 後端 + 同一份前端可同時產出 Windows exe 與 APK，
省掉 Capacitor plugin 與 JNI 橋接。

**證據**：`pnpm tauri android init` 與 `pnpm tauri android build --apk` 皆成功，
APK 在實機（Android 16 / arm64）啟動並載入 WASM。

**代價**：Android 端 plugin 生態比 Capacitor 薄（本次即撞到 dialog plugin 的 SAF 缺陷，見下）。

### 2. Rust 核心形態：編成 WASM 跑在 WebView，不編原生 `.so`

理由：
- 不必為每個 ABI 交叉編譯與打包 `.so`（CI 大幅簡化）
- WASM 與 JS 只交換 `Uint8Array`，介面乾淨，正好對應 `FileGateway` 抽象
- 30 MB 級檔案效能足夠；若日後有熱點再單獨下沉原生

**代價**：bytes 需複製進出 WASM，記憶體約 2 倍；不能直接碰檔案系統（原本也不需要）。

**證據**：`core/crates/textcodec` 編成 232 KB wasm，
Windows WebView2、Android WebView、Edge headless 三處皆載入成功並通過自我測試。

### 3. UI 維持 Web（HTML/TS），不用 egui / Slint 自繪

文件編輯器的核心體驗是 CJK 輸入法、文字選取、游標與無障礙，這些在 Rust 自繪框架仍不成熟。
Rust 只負責解析與轉換這類「重活」。

### 4. 檔案 I/O 一律經 `FileGateway` 抽象

`core/src/io/gateway.ts` 定義 `openText()` / `save()`，Tauri 與瀏覽器各一實作。
上層 UI 不認識外殼，未來換殼或加平台只需新增一個實作。

## 已驗證的技術數據

| 項目 | 結果 |
|---|---|
| Rust 單元測試（`cargo test`） | 5/5 通過 |
| WASM 體積 | 232 KB（`-Os` + LTO，關閉 wasm-opt） |
| Windows exe | 11.0 MB |
| Android APK（aarch64, signed） | 12.4 MB |
| Windows 啟動 | 成功，UI 正常（`docs/evidence/win-spike.png`） |
| Android 啟動 | 成功，自我測試 4/4（`docs/evidence/and-01-boot.png`） |
| Android SAF 讀取 | 成功，正確判定 Big5 + CRLF（`docs/evidence/and-06-opened.png`） |
| Android SAF 寫回原檔 | **失敗**（見下） |

## 未解問題：Android 無法存回原檔

**現象**（`docs/evidence/and-10-after-save.png`）：

```
failed to open file: Permission Denial: writing
content://com.android.providers.media.documents/document%3A1000040345
requires android.permission.MANAGE_DOCUMENTS, or grantUriPermission()
```

**根因**（原始碼證據，`tauri-plugin-dialog 2.8.4` 的 `DialogPlugin.kt`，該版為 crates.io 最新）：

- `open()` 使用 `Intent.ACTION_GET_CONTENT`，且**未加任何 `FLAG_GRANT_*`**
  → 只拿到臨時讀取授權，永遠沒有寫入授權
- `save()` 使用 `Intent.ACTION_CREATE_DOCUMENT` → 新建檔案時才有讀寫授權

**附帶缺陷**：`GET_CONTENT` 回傳的 URI 是 `document%3A1000040345`，
導致檔名顯示成 `1000040345` 而非真實檔名。

**可行解法**（尚未實作）：

| 方案 | 做法 | 影響 |
|---|---|---|
| A（建議）| 自訂 Android plugin：`ACTION_OPEN_DOCUMENT` + `FLAG_GRANT_READ_URI_PERMISSION \| FLAG_GRANT_WRITE_URI_PERMISSION \| FLAG_GRANT_PERSISTABLE_URI_PERMISSION`，並 `takePersistableUriPermission`；檔名改查 `OpenableColumns.DISPLAY_NAME` | 真正支援存回原檔，約 100 行 Kotlin |
| B | 存檔一律走「另存新檔」（`ACTION_CREATE_DOCUMENT`） | 零改動，但每次存檔都要選路徑、產生新檔 |
| C | fork dialog plugin 並 patch | 維護成本高，不建議 |

## 後果

- 原本「檔案關聯（雙擊開啟）」的階段 6 風險降低：單一外殼只需處理一套 intent / registry
- 但 Android 的「存回原檔」從「假設可用」變成「必須自訂 plugin」，需排入階段 1
- 若方案 A 失敗，整個 Android 編輯功能要退化成唯讀，需及早決定
