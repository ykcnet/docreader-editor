# HANDOFF.md

- 更新日期：2026-11-29
- 專案根目錄：`M:\dev\projects\DocReader-Editor`

## 目前狀態：階段 0 / 1 / 2 / 3（閱讀）完成

TXT 與 MD 的「開啟 → 編輯 → 存回原檔」、PDF 閱讀，在 Windows 與 Android 都已在實機驗證通過。

### [已做] 架構

- Tauri 2 單一外殼同時支援 Windows 與 Android（Capacitor 不採用）
- Rust `textcodec` crate 編成 WASM：UTF-8 / Big5 / GB18030 偵測、BOM 與換行保留
- Rust `mdrender` crate 編成 WASM：Markdown → HTML（GFM 表格式子集，raw HTML 轉義）
- PDF：`pdfjs-dist` 6.5，連續／單頁、縮放、頁碼、虛擬化與 canvas 回收
- 檔案存取走 `core/src/io/gateway.ts` 抽象（Tauri / 瀏覽器兩種實作）
- 自製 `src-tauri/plugins/saf-document/`：解決官方 dialog plugin 無法寫回原檔的問題
- **Android window insets**：`MainActivity.kt` 手動套用系統列 padding（見下方限制）
- 決策文件：`docs/adr-0001-shell-and-rust-core.md`、`adr-0002-markdown.md`、`adr-0003-pdf.md`

### [證據] 驗證結果

| 項目 | 結果 | 證據 |
|---|---|---|
| 編碼核心單元測試 | 5/5 | `cargo test --manifest-path core/crates/textcodec/Cargo.toml` |
| Markdown 單元測試 | 8/8 | `cargo test --manifest-path core/crates/mdrender/Cargo.toml` |
| WebView 自我測試 | 8/8（4 編碼 + 4 Markdown）| `docs/evidence/core-dom-md.html` |
| Windows 啟動 | 通過 | `docs/evidence/win-spike.png` |
| Android 啟動 + 自我測試 | 4/4 | `docs/evidence/and-01-boot.png` |
| Android SAF 開檔（Big5/CRLF） | 通過，檔名正確 | `docs/evidence/and-12-opened-plugin.png` |
| Android 存回原檔 | 通過 | `docs/evidence/and-14-saved.png` |
| Android MD 編輯模式 | 通過（編輯／預覽切換出現）| `docs/evidence/and-18-md-reopened.png` |
| Android MD 預覽 | 通過（標題、清單、表格、程式碼）| `docs/evidence/and-19-md-preview.png`、`and-20-md-preview-scroll.png` |
| Android raw HTML 轉義 | 通過（`<script>` 顯示為文字）| `docs/evidence/and-21-md-xss.png` |
| Android PDF 開啟（3 頁 / 429 KB）| 通過，98–119 ms | `docs/evidence/and-24-pdf-open.png` |
| Android PDF 單頁 + 縮放 + 頁碼 | 通過（80%、3/3）| `docs/evidence/and-29-pdf-single-zoom.png` |
| Android PDF 連續捲動頁碼同步 | 通過（捲到第 2 頁顯示 2/3）| `docs/evidence/and-30-pdf-scroll.png` |
| Android PDF 放大後水平平移 | 通過（101%，可左右拖動）| `docs/evidence/and-32-pdf-hscroll2.png` |
| Android PDF 文字層與搜尋 | 通過（"PDF" 5 筆，↑↓ 跳頁高亮）| `docs/evidence/and-38-dbg-after.png`、`and-39-search-next.png` |
| Android DOCX 段落清單 | 通過（5 段）| `docs/evidence/and-41-docx-list.png` |
| Android DOCX 編輯與存回 | 通過，Word 讀回無修復 | `docs/evidence/and-42-docx-edit.png`、`and-44-docx-saved.png`、`docx-android-dump.txt` |
| Android PDF 備註標註 | 通過，重啟後仍在 | `docs/evidence/and-46-note-modal.png`、`and-47-note-added.png` |
| Android PDF 螢光標註 | 通過（拖曳框選，2 個標註）| `docs/evidence/and-51-highlight2.png` |
| Windows 桌面 sidecar 寫入/讀回 | 通過（`target=sidecar`，重啟後讀回 1 個）| `docs/evidence/sidecar-test.pdf.annot.json` |
| Windows 命令列開檔 | 通過（`docreader-editor.exe <pdf>`）| — |
| ODF 單元測試 | 5/5 | `cargo test --manifest-path core/crates/odf-read/Cargo.toml` |
| Android ODT 閱讀 | 通過（標題層級、空格、實體）| `docs/evidence/and-53-odt-fixed.png` |
| Android ODS 閱讀 | 通過（工作表分頁、數值靠右）| `docs/evidence/and-54-ods.png` |
| Windows ODP 閱讀 | 通過（投影片卡片）| `docs/evidence/win-odp.png` |
| XLSX 單元測試 | 6/6 | `cargo test --manifest-path core/crates/xlsx-io/Cargo.toml` |
| PPTX 單元測試 | 3/3 | `cargo test --manifest-path core/crates/pptx-text/Cargo.toml` |
| Android XLSX 編輯 → 存回 | Excel 開啟無修復，A2 = 999 | `and-59`、`and-63`、`and-64`、`xlsx-edited-dump.txt` |
| Android ODT 段落編輯 → 存回 | 986 B、XML 合法、其他段落不變 | `and-68-odt-fixed.png`、`sample-odt-edited.odt` |
| Android PPTX 文字替換 → 存回 | PowerPoint 開啟無修復、第 1 張內文更新 | `and-73`、`pptx-edited-dump.txt` |
| Android 系統列 inset 修正 | 通過，狀態列不再與內容重疊 | `docs/evidence/and-23-top-crop.png` |

**位元組驗證**：Big5 檔插入一個 `Z` 後存檔，54 → 55 bytes，
前 23 bytes 與後 31 bytes 與原檔完全一致，CRLF 未變（「不破壞原檔」成立）。

### [已做] 產物尺寸

- Windows exe：11.0 MB
- Android APK（aarch64, signed）：13.2 MB
- WASM：232 KB

### [已解] Windows 高 DPI 裁切

**根因**：exe 沒有嵌入 manifest，程序是 DPI-unaware（`processDpiAwareness=0`）。
Windows 於是對視窗做 DPI 虛擬化（實際 2226×1591，回報 1113×796），
但 WebView2 仍用真實 DPI 繪製 → 右側控制項看似被裁掉。

**修法**：`src-tauri/build.rs` 以 `tauri_build::WindowsAttributes::app_manifest`
嵌入含 `PerMonitorV2` / `longPathAware` / `activeCodePage=UTF-8` 的 manifest；
`main.rs` 另外在建立視窗前呼叫 `SetProcessDpiAwarenessContext` 當備援。

**驗證**：`processDpiAwareness=2 (PER_MONITOR_AWARE)`、`windowDpi=192`，
全視窗截圖（2226×1591）可見所有控制項（縮放、螢光、備註）。

**教訓**：Windows 的截圖/滑鼠工具若本身 DPI-unaware，`GetWindowRect` 會回傳
虛擬化座標，只截到左上角一塊。要用 **UIA 的 `BoundingRectangle`**（實體像素）。
工具已改成 `tools/win-capture-uia.ps1`。

### [限制] Android 端注意事項
- **系統列（狀態列／導覽列）**：Tauri 2 樣板呼叫 `enableEdgeToEdge()`，
  且 targetSdk 37 起 Android 強制邊到邊；Android WebView **不支援**
  `env(safe-area-inset-*)`，所以 CSS padding 無效，會出現「狀態列圖示疊在
  App 內容上」的鬼影。
  已在 `src-tauri/gen/android/app/src/main/java/.../MainActivity.kt` 用
  `ViewCompat.setOnApplyWindowInsetsListener` 套用 systemBars + displayCutout
  + IME 的 padding，並用 `SystemBarStyle.dark` 固定淺色圖示。
  ⚠️ `gen/android` 是 `tauri android init` 產生的，若重新 init 會覆蓋這個修正，
  需重新貼回（或改用 `tauri android add` 之外的方式保存）。
- `adb shell input` 在小米 HyperOS 上間歇性被 `INJECT_EVENTS` 拒絕，
  自動化點擊不可靠；UI 驗證可能要人工操作
- `content://` URI 不能推導檔名，必須使用 plugin 回傳的 `name`
- 無線偵錯與 USB 偵錯不能同時連（會出現 `more than one device`），
  請先 `adb disconnect` 或用 `ANDROID_SERIAL` 指定

### [待決] 下一步

1. **桌面 sidecar 驗證**：目前 annotations 在桌面會因 fs scope 退回 localStorage。
   需要放寬 capability（`fs:allow-read-text-file` / `fs:allow-write-text-file` 加
   `allow: [{path:"**"}]`）後在 Windows 實測；放寬前不要動 Android 已驗證的寫回路徑。
2. **PDF 標註增強**：顏色選擇、多行框選、標註列表與匯出
3. **XLSX**（階段 5）：`calamine` + `umya-spreadsheet`
4. **PPTX**（階段 6）：文字替換 + 頁序
5. **打包與檔案關聯**（階段 7）：NSIS 安裝檔、APK 簽章、Tauri updater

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

## 建置與安裝

```powershell
pnpm wasm                                  # Rust → WASM
pnpm tauri build --no-bundle               # Windows exe
pnpm tauri android build --apk --target aarch64   # Android APK（unsigned）

# 簽章（測試用 keystore）
$bt = "M:\dev\tools\android-sdk\build-tools\36.0.0"
& "$bt\zipalign.exe" -p -f 4 <unsigned.apk> build-aligned.apk
& "$bt\apksigner.bat" sign --ks tools\dev-keystore.jks `
  --ks-pass pass:docreader --key-pass pass:docreader --out docreader-spike.apk build-aligned.apk
adb install -r docreader-spike.apk
```

## 已知環境雷

- pnpm 12 的設定在 `core/pnpm-workspace.yaml`，`allowBuilds` 必須是 mapping
  （`esbuild: true`）；寫成 list 會 `ERR_PNPM_INVALID_SETTING`
- wasm-pack 內附 binaryen 太舊 → `wasm-opt = false`（已寫在 crate 的 Cargo.toml）
- Rust `[profile.release] strip = true` 會讓 wasm-bindgen 偵測不到 target features，**不要開**
- PowerShell 5.1 讀無 BOM 的 UTF-8 `.ps1` 會亂碼 → `tools/*.ps1` 註解一律 ASCII
- 小米 HyperOS 的 `adb shell input` 會被 `INJECT_EVENTS` 擋（USB／無線都一樣）
- `adb` 同時看到 USB 與無線兩條連線時，所有指令都會 `more than one device`

## 驗證指令

```powershell
powershell -File tools\capture-win.ps1              # Windows 截圖
powershell -File tools\adb-shot.ps1 -Name and-x      # Android 截圖
powershell -File tools\verify-file.ps1               # 拉檔並與 fixture 逐位元組比對
```

## 測試樣本

`docs/fixtures/`：`sample-big5-crlf.txt`、`sample-utf8-bom.txt`、`sample-utf8-lf.md`
（裝置上：`/sdcard/Download/DocReaderTest/`；注意 `sample-big5-crlf.txt`
已被測試改過，內容多了一個 `Z`）

## 注意

- `tools/dev-keystore.jks` 只用於本機測試簽章，**不可用於正式發布**；
  正式簽章金鑰應放 `M:\dev\shared\secrets`，不進 Git
