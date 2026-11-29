# DocReader-Editor

跨平台（Android / Windows）文件閱讀與輕量編輯 App 規格書。

> 2026-11-29 修訂：併入階段 0 spike 實測結果，外殼改為 Tauri 2 單一方案、
> 格式引擎分為 Rust（WASM）與 JS 兩類。決策細節見
> `docs/adr-0001-shell-and-rust-core.md`。

## 1. 專案目標

自製一款可開啟並輕量編輯常見文件格式的 App，一份程式碼同時支援 Android 與 Windows。

**核心原則**：閱讀優先，編輯以「輕量、不破壞原檔」為準；不追求完整還原 Office 的所見即所得。

## 2. 目標平台

| 平台 | 外殼 | 說明 |
|---|---|---|
| Windows | **Tauri 2** | exe 約 11 MB，使用系統 WebView2 |
| Android | **Tauri 2（mobile）** | APK 約 12 MB，使用系統 WebView |

原規劃的 Capacitor 已不採用：Tauri 2 已支援 Android，同一份 Rust 後端可同時服務兩平台，
省掉 Capacitor plugin 與 JNI 橋接。詳見 ADR-0001。

## 3. 支援格式與功能範圍

| 格式 | 閱讀 | 輕量編輯範圍 | 引擎 |
|---|---|---|---|
| TXT | 直接顯示 | 完整編輯；編碼偵測（UTF-8 / Big5 / GB18030）與換行、BOM 原樣保留 | **Rust `encoding_rs` → WASM**（已完成）|
| MD | 預覽 | 左右分欄編輯 + 即時預覽（手機為編輯／預覽切換） | **Rust `pulldown-cmark` → WASM**（已完成）|
| PDF | 閱讀、縮放、搜尋 | 註解、螢光筆、手寫、簽名（疊加層，不改內文） | **PDF.js 6（閱讀＋文字層＋搜尋已完成）** + `lopdf`（標註待做）|
| DOCX | 段落清單顯示 | 段落文字就地修改；存回 DOCX（保留樣式與其他段落） | **Rust `zip` + XML 掃描 → WASM**（已完成）|
| XLSX | 表格顯示、切換工作表 | 改儲存格值、增刪列；公式只顯示快取結果 | `calamine` + `umya-spreadsheet`（Rust）|
| PPTX | 大綱 + 內嵌圖片 + 備忘稿 | 替換既有文字框內容、調整頁面順序 | `quick-xml` + `zip`（不自製版面渲染器）|

### LibreOffice / OpenDocument（唯讀）

| 格式 | 閱讀 | 編輯 | 引擎 |
|---|---|---|---|
| ODT / OTT | 段落與標題（含大綱層級）| 尚未支援 | **Rust `odf-read` → WASM** |
| ODS / OTS | 工作表分頁 + 表格（字串／數值）| 尚未支援 | 同上 |
| ODP / OTP | 投影片文字 | 尚未支援 | 同上 |

Flat XML（`.fodt/.fods/.fodp`）非 ZIP，尚未支援。

### 引擎分派原則

- **Rust（WASM）**：純資料轉換、需要效能或記憶體控制的工作（編碼、ZIP/XML、
  大型表格解析）
- **JS**：需要與 DOM 深度互動的渲染（PDF.js 畫布、HTML 預覽）
- 兩者只透過 `Uint8Array` 交換資料

## 4. 已知限制

- **DOCX**：轉 HTML 再存回會損失部分排版（浮動圖片、文字方塊、複雜表格）。
  本專案改走「就地修改原始 XML 文字節點」，未觸及的節點保證不動。
- **PPTX**：不做版面還原；編輯限定於既有文字框，不新增形狀或拖曳排版。
- **XLSX**：不自動重算公式（顯示快取結果）；`umya-spreadsheet` 對圖表、樞紐、
  條件格式的保留度需實測。
- **PDF**：不直接修改內文，僅做疊加層標註；註解以 sidecar `.annot.json` 為主，
  另提供「匯出已燒錄 PDF」。目前為唯讀閱讀（連續／單頁、縮放、頁碼、文字選取、搜尋），
  標註尚未實作。搜尋不支援跨 text item 的長字串高亮。
- **編碼**：Big5 / GB18030 以 U+FFFD 數量啟發式判斷，少數短檔案可能誤判，
  UI 需顯示判定結果並允許手動切換。
- **Markdown**：原始 HTML 一律轉義顯示（安全性考量，見 ADR-0002）。
  不支援內嵌 iframe、`style`、語法高亮。

### 平台限制（Android SAF）

- Tauri 官方 dialog plugin（2.8.4，crates.io 最新）的 `open()` 使用
  `ACTION_GET_CONTENT` 且未帶 `FLAG_GRANT_WRITE_URI_PERMISSION`，
  **無法存回原檔**（實測 Permission Denial）。
- **已解決**：本專案自製 `src-tauri/plugins/saf-document/`，改用
  `ACTION_OPEN_DOCUMENT` + 讀寫 + persistable 授權，並以
  `OpenableColumns.DISPLAY_NAME` 取得真實檔名。
- 因此 Android 端的 `open` 一律走這個 plugin；桌面端仍用官方 dialog plugin。
- 注意：`content://` URI 不可用路徑推導檔名，必須相信 plugin 回傳的 `name`。

### 授權

| 元件 | 授權 | 風險 |
|---|---|---|
| tauri / Tauri plugins | MIT / Apache-2.0 | 無 |
| `encoding_rs` / `pulldown-cmark` / `calamine` / `umya-spreadsheet` | MIT / Apache-2.0 | 無（`calamine` 只讀）|
| PDF.js | Apache-2.0 | 無 |
| pdfium（若採用） | BSD-3-Clause | 無 |
| HyperFormula | **GPL-3.0** | **不用**（閉源上架有傳染風險）|
| SheetJS 社群版 | Apache-2.0 | 可用，但會整檔重寫、丟失樣式與圖表 |
| iText | **AGPL** | **不用** |
| Slint（若走 Rust UI） | GPL-3.0 或商業 | 目前不採用 |

## 5. 專案結構（實際現況）

```
DocReader-Editor/
├─ core/                    # 共用前端（Vite + TypeScript）
│  ├─ index.html
│  ├─ src/
│  │  ├─ main.ts            # 閱讀／編輯畫面
│  │  ├─ io/gateway.ts      # 檔案存取抽象（Tauri / 瀏覽器）
│  │  └─ style.css
│  ├─ crates/textcodec/     # Rust 編碼核心（wasm-bindgen）
│  └─ pkg/                  # WASM 產物（不進版控）
├─ src-tauri/               # Tauri 2 外殼（Windows + Android 共用）
│  ├─ src/lib.rs
│  ├─ capabilities/
│  ├─ plugins/saf-document/ # 自製 Android SAF plugin（讀寫授權 + 真實檔名）
│  └─ gen/android/          # Android 專案（tauri android init 產生）
├─ tools/                   # 建置與驗證腳本
├─ docs/
│  ├─ fixtures/             # 測試樣本檔
│  ├─ evidence/             # 驗證截圖與輸出
│  └─ adr-0001-shell-and-rust-core.md
└─ HANDOFF.md
```

## 6. 開發階段

| 階段 | 內容 | 狀態 |
|---|---|---|
| 0 | 骨架：Tauri 2 雙平台可開檔存檔、`FileGateway` 抽象、建置管線 | ✅ 雙平台皆通 |
| 1 | TXT 編碼核心（Rust WASM）+ Android SAF 寫回 | ✅ 完成 |
| 2 | MD 預覽與編輯 | ✅ 完成 |
| 3 | PDF 閱讀 + sidecar 標註 | 閱讀 ✅／螢光＋備註 ✅（桌面 sidecar 待驗）|
| 4 | DOCX 閱讀 + 文字節點就地編輯 | ✅ 完成（段落層級）|
| 4b | LibreOffice 格式閱讀（ODT / ODS / ODP）| ✅ 完成（唯讀）|
| 5 | XLSX 閱讀 + 儲存格編輯 | 未開始 |
| 6 | PPTX 大綱閱讀 + 文字替換 + 頁序 | 未開始 |
| 7 | 打包、檔案關聯、簽章、更新機制 | 未開始 |

## 7. 第一版可交付範圍（MVP）

- **必做**：TXT、MD（開啟／編輯／存回原檔，雙平台）
- **必做**：PDF 閱讀（唯讀）
- **選做**：DOCX 閱讀（唯讀）
- 不納入 MVP：PPTX、XLSX 編輯

> 原「MVP 五種格式全部讀寫」已作廢：一人專案規模下不可行，
> 且每一種格式都有獨立的 XML／版面地雷。

## 8. 非功能需求

- 單檔上限 30 MB；超過則提示且拒絕開啟（行動端記憶體限制）
- 全程本機處理，不上傳、不需要網路權限（可作為隱私賣點）
- 大檔以分頁／分段載入，避免 OOM
- 存檔失敗必有明確錯誤訊息，不得靜默失敗
- 覆寫前確認；自動備份 `.bak`

## 9. 後續可擴充

- PDF 頁面合併、刪除、重排
- AI 功能整合（摘要、改寫、翻譯）
- 最近開啟清單、雲端同步
- 深色模式（第一版即納入）、字體大小調整
