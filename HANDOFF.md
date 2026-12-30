# HANDOFF.md

- 更新日期：2026-12-29
- 專案根目錄：`M:\dev\projects\DocReader-Editor`
- 遠端：`https://github.com/ykcnet/docreader-editor`（公開，分支 `main`）
- 版本：`0.1.25`（已發布：`https://github.com/ykcnet/docreader-editor/releases/tag/v0.1.25`）
- 最新 commit：`eab3bf1`（工作區乾淨）
- 進度摘要：PDF 標註（錨定／匯入／改色／批次）、Markdown 四種檢視、
  ODS 重複列欄編輯、舊版 `.doc` 唯讀、新檔（TXT／MD）＋自動存檔＋關閉、
  Android「開啟方式／分享」、DOCX／ODT／PPTX 內嵌圖片顯示、
  EPUB 電子書閱讀（封面、書櫃、巢狀目錄、進度、分頁／行距／字型）、
  列印（印表機清單＋全格式列印）、墨水屏護眼模式、亮度調整、
  updater 多次發版與雙平台提示、Android 正式簽章金鑰、
  PDF 掃描圖 WASM 解碼、損壞 PDF 自動修復與「此頁無法顯示」浮水印
- 0.1.25 已發版：Windows 8.42 MB、APK 20.70 MB，均已安裝；列印預覽白底
  （墨水屏修正 PDF 影像黑底白字反轉）、列印設定自動記住為下次預設、
  「恢復預設」按鈕還原出廠值
- 0.1.24 已發版：Windows 8.42 MB、APK 20.70 MB，均已安裝；列印預覽
  （雙欄對話框、實際紙張分頁縮圖與頁碼、預估總頁數與單／雙面張數統計、
  切換紙張／方向／黑白即時更新；TXT 160 行預估 7 頁＝實際輸出 7 頁）
- 0.1.23 已發版：Windows 8.41 MB、APK 20.69 MB，均已安裝；列印設定
  （份數 1–99、頁面範圍、A4／Letter、直式／橫式、單面／雙面長邊、彩色／黑白；
  Windows 直接送印套用，系統列印對話框／Android 停用並提示由系統視窗設定）
- 0.1.22 已發版：Windows 8.40 MB、APK 20.68 MB，均已安裝；PDF 工具列自適應
  （分頁導覽／縮放／標註／搜尋群組、寬螢幕單列或搜尋自動換列、≤1023px
  標註收進「標註 ▾」下拉面板、≤520px 按鈕縮小與「適寬」短標籤）
- 0.1.21 已發版：Windows 8.40 MB、APK 20.68 MB，均已安裝；EPUB 電子書全屏閱讀
  （系統全螢幕、上方工具列收起／點上緣或下滑叫回、底部浮動回首頁／第一章／
  上一頁／下一頁／退出、跨章翻頁；Windows 實測，Android 已安裝待解鎖補測）
- 0.1.20 已發版：Windows 8.37 MB、APK 20.65 MB，均已安裝；PDF 修復穩健度
  （檔案／物件號上限、截斷 stream 容錯、標準 20-byte xref、load 並發序號、
  列印記憶體、清理錯誤與 vite 資源路由防護）
- 0.1.19 已發版：Windows 8.37 MB、APK 20.65 MB，均已安裝；修正掃描型 PDF
  （CCITT／JBIG2）頁面圖片空白（補 pdf.js WASM 解碼檔＋`wasmUrl`）、
  損壞頁以浮水印「此頁無法顯示」標示、損壞 PDF 自動掃描重建 xref／頁樹
- 0.1.18 已發版：Windows 7.52 MB、APK 20.16 MB，均已安裝；Android 區網印表機偵測
  正常並依名稱＋IP 去重、清單排版改善；Windows 系統列印對話框標示「預設印表機」
- 0.1.17 已發版：Windows 7.52 MB、APK 20.16 MB，均已安裝；EPUB 連結安全跳轉、
  全文搜尋、書籤、書櫃進度％與啟動自動開書櫃；Android `pnpm android:release`
  一鍵建置（manifest 修補＋簽章＋MainActivity 還原）
- 0.1.16 已發版：Windows 7.52 MB、APK 20.16 MB，均已安裝；EPUB 進階閱讀
  （分頁翻頁、行距 1.6/1.85/2.1、黑體／明體、巢狀目錄與錨點）
- 0.1.15 已發版：Windows 7.52 MB、APK 20.15 MB，均已安裝；EPUB 書櫃／封面
  （最近 12 本、封面縮圖、標題作者進度、點擊重開）、目錄顯示書封，
  修正關閉檔案時目錄／書櫃視窗殘留
- 0.1.14 已發版：Windows 7.52 MB、APK 20.15 MB，均已安裝；新增 EPUB 電子書閱讀
  （目錄、上下章、字級、進度記憶、圖片，支援墨水屏／亮度／列印）
- 0.1.9 已發版：Windows 7.39 MB、APK 19.0 MB，均已安裝／實機驗證
- 0.1.9 內容：ODT／PPTX 內嵌圖片（段落與投影片卡片內顯示、點擊全螢幕、
  EMF/WMF 提示），圖片唯讀不影響文字編輯與投影片排序
- 0.1.10 已發版：Windows 7.42 MB、APK 20.05 MB，均已安裝；內容為列印功能
  （⋯ 選單「列印」／Ctrl+P、印表機自動偵測、全格式列印、Android 系統列印服務）
- 0.1.13 已發版：Windows 7.42 MB、APK 20.05 MB，均已安裝；新增「⋯」選單亮度滑桿
  （35%–100%，全 App 遮罩調暗、記住設定、不影響列印）
- 0.1.12 已發版：Windows 7.42 MB、APK 20.05 MB，均已安裝；修正墨水屏模式下
  「⋯」選單被打開卻被內容區域蓋住（看起來像按了沒反應）的堆疊層級問題
- 0.1.11 已發版：Windows 7.42 MB、APK 20.05 MB，均已安裝；內容為墨水屏護眼模式
  （⋯ 選單「墨水屏模式」切換；紙色底＋灰階＋淡紙紋，跨格式套用，列印不受影響）

## 目前狀態：階段 0–6 主體完成

八種格式可讀，其中六種可編輯；Windows 與 Android 共用同一份前端與 Rust 核心。
除特別註明外，皆已在 Android 實機與／或 Windows 驗證。

| 格式 | 閱讀 | 編輯 | 驗證 |
|---|---|---|---|
| TXT | ✅ 可新增檔案 | ✅ 編輯（停止輸入 1.5 秒自動存檔）| 雙平台 |
| MD | ✅ 即時預覽（編輯／預覽／上下／並排）、可新增檔案 | ✅ 編輯＋自動存檔 | 雙平台 |
| PDF | ✅ 文字層＋搜尋＋縮放 | 螢光／備註（sidecar，不改原檔）| 雙平台 |
| DOCX | ✅ 段落 | ✅ 段落就地替換 | 雙平台（Word 開啟無修復）|
| DOC（舊版）| ✅ 段落（**唯讀**）| —（不支援，避免破壞原檔）| Windows（Android 待實機確認）|
| ODT | ✅ 段落／標題 | ✅ 段落替換 | Android |
| ODS | ✅ 工作表／表格 | ✅ 儲存格（含重複列/欄）| Android |
| ODP | ✅ 投影片文字 | ✅ 文字片段 | Android |
| XLSX | ✅ 工作表／表格 | ✅ 儲存格 | Android（Excel 開啟無修復）|
| PPTX | ✅ 投影片文字 | ✅ 文字片段＋頁序重排 | Android（PowerPoint 開啟無修復）|

## 架構

- **外殼**：Tauri 2 單一方案同時支援 Windows 與 Android（Capacitor 不採用）
- **前端**：`core/`（Vite + TypeScript），依副檔名分派到各自檢視器
- **Rust → WASM 模組**（`core/crates/`）：
  | crate | 職責 | 測試 |
  |---|---|---|
  | `textcodec` | 編碼偵測（UTF-8/Big5/GB18030）、BOM 與換行保留 | 5 |
  | `mdrender` | Markdown → HTML（raw HTML 轉義）| 8 |
  | `docx-text` | DOCX 段落讀取與就地替換 | 8 |
  | `odf-read` | ODT/ODS/ODP 讀取，ODT 段落與 ODP 文字替換、ODS 儲存格（含重複列/欄）| 12 |
  | `xlsx-io` | XLSX 讀取（calamine）與儲存格 XML 手術 | 6 |
  | `pptx-text` | PPTX 投影片文字讀取與 `a:t` 替換 | 3 |
- **PDF**：`pdfjs-dist` 6.5（worker 以 Vite `?url` 打包，全離線）
- **檔案 I/O**：`core/src/io/gateway.ts` 抽象；Android 走自製 `saf-document` plugin
- **標註**：桌面寫 `<檔名>.annot.json` sidecar；Android／瀏覽器用 `localStorage`

## 決策文件（`docs/`）

`adr-0001-shell-and-rust-core.md`（外殼與 Rust 核心）、
`adr-0002-markdown.md`、`adr-0003-pdf.md`、`adr-0004-docx.md`、
`adr-0005-pdf-annotations.md`、`adr-0006-odf.md`、`adr-0007-office-editing.md`

## [證據] 關鍵驗證

| 項目 | 結果 | 證據 |
|---|---|---|
| 六個 crate 單元測試 | 39 項全通過 | `cargo test`（各 crate）|
| WebView 自我測試 | 8/8（4 編碼 + 4 Markdown）| `docs/evidence/core-dom-md.html` |
| Android Big5 存回 | 唯一 1 byte 差異，CRLF 未變 | `and-14-saved.png` |
| Android PDF 搜尋 | "PDF" 5 筆、跳頁高亮 | `and-38`、`and-39` |
| Android DOCX 編輯 | Word 讀回無修復 | `docx-android-dump.txt` |
| 桌面 sidecar | `target=sidecar`，重啟讀回 1 個 | `sidecar-test.pdf.annot.json` |
| Android XLSX 編輯 | Excel 讀回無修復，A2=999 | `xlsx-edited-dump.txt` |
| Android ODT 編輯 | XML 合法、其他段落不變 | `sample-odt-edited.odt` |
| Android PPTX 編輯 | PowerPoint 讀回無修復 | `pptx-edited-dump.txt` |
| Android ODS 編輯 | 911 B、XML 合法、其他儲存格不變 | `sample-ods-edited.ods` |
| Android ODS 重複區塊編輯 | 931 B、XML 合法、重複區塊未膨脹 | `and-126-saved4.png` |
| Android PPTX 頁序 | PowerPoint 讀回順序已對調 | `pptx-reorder-dump.txt` |
| Android 標註顏色／列表 | 綠色標註建立、列表可跳頁 | `and-88-annot-green-list.png` |
| Android 標註匯入 | 新增 2、重複匯入不重複、重啟後仍在 | `and-129-import-result.png` |
| Android 標註改色／改文字 | 綠→粉紅、錨定文字改為 EDITED_ANCHOR、重啟保留 | `and-137-color-changed.png`、`and-140-saved-text.png` |
| Markdown 四種檢視 | 桌機並排／上下／預覽正常；上下模式捲動同步（雙平台）| `win-146-md-sync.png`、`and-150-md-sync.png` |
| Android 批次改色 | 全選 13 個 → 套用 12 個（1 個同色免改）| `and-156-batch-applied.png` |
| 版本顯示＋自動檢查 | 狀態列 `v0.1.1`、log 首行 `DocReader 0.1.1`；Android 隱藏更新鈕 | `win-160-log-open.png`、`and-165-app.png` |
| 自動提示與更新 | 0.1.1 → 按鈕變「有新版本」→ 更新至 0.1.2 | `win-170-update-badge.png`、`win-172-updated.png` |
| Android 0.1.2 | `versionName=0.1.2`、同金鑰覆蓋安裝、資料保留 | `and-173-release-012.png` |
| Android 檢查更新 | 按鈕保留；按下後 log `目前是最新版本（v0.1.3）` | `and-174-update-check.png` |
| Windows 0.1.2 → 0.1.3 | 顯示「有新版本」→ 更新後 `FileVersion=0.1.3` | `win-170-update-badge.png` |
| Android 有新版本 | 0.1.3 啟動後顯示橘框「有新版本」（0.1.4 已發布）| `and-182-badge.png` |
| Windows 0.1.4 安裝 | 靜默安裝 exit 0，`FileVersion=0.1.4` | — |
| Android 0.1.4 | `versionName=0.1.4`，同金鑰覆蓋 | — |
| 記錄面板預設關閉 | 啟動時收起，按「記錄」才展開 | 同上 |
| 鍵盤遮擋 | 手機開鍵盤後文件可捲到底，最後一行在鍵盤上方 | `and-169-ime-scrolled.png` |
| Windows NSIS 安裝檔 | 3.94 MB，腳本含 APP_ASSOCIATE | `docs/adr-0008-packaging.md` |
| Windows 高 DPI | `PerMonitorV2`，控制項完整可見 | `docs/evidence/win-odp.png` |
| DOCX 圖片（Android 0.1.8） | 圖片在段落下方、點擊全螢幕且不跳出鍵盤 | `and-198-docx-image-018.png`、`and-199-img-full-018.png` |
| DOCX EMF/WMF 提示 | EMF 圖片顯示「無法在 App 內預覽」 | `and-196-docx-emf.png` |
| DOCX 圖片（Windows） | 段落下方顯示原圖 | `win-200-docx-image.png` |
| ODT 圖片（Android） | 段落下方顯示、點擊全螢幕 | `and-201-odt-image.png`、`and-202-odt-full.png` |
| PPTX 圖片（Android） | 投影片卡片內顯示、點擊全螢幕 | `and-203-pptx-image.png`、`and-204-pptx-full.png` |
| ODT／PPTX 圖片（Windows） | 段落／投影片下方顯示 | `win-205-odt-image.png`、`win-206-pptx-image.png` |
| 0.1.9 安裝 | Windows NSIS 靜默安裝後 `FileVersion=0.1.9`；APK `versionName=0.1.9`，App 顯示 v0.1.9 | `and-208-019.png` |
| 列印：Windows 印表機清單 | 自動偵測 4 台印表機、預設印表機預選 | `win-print-03.png`、`win-print-14.png` |
| 列印：Windows 系統對話框 | WebView2 列印預覽顯示段落＋圖片 | `win-print-04.png` |
| 列印：Windows 直接列印 | PrintAsync 送 Microsoft Print to PDF，輸出 PDF 開啟後內容正確（DOCX／PDF／PPTX／XLSX） | `win-print-06.png`、`win-print-09.png` |
| 列印：Android 系統列印 | PrintManager 開啟系統列印，HP 印表機被系統偵測；儲存為 PDF 內容正確 | `and-print-03.png`、`and-print-04.png`、`and-print-07.png`、`and-print-08.png` |
| 0.1.10 安裝 | Windows 靜默安裝後 `FileVersion=0.1.10`；APK `versionName=0.1.10`，App 顯示 v0.1.10 | `and-209-0110.png` |
| 墨水屏模式（Windows） | DOCX（含圖，灰階不反轉）、PDF、XLSX 都呈紙色底深字；列印預覽仍為原彩色 | `win-eink-04.png`、`win-eink-05.png`、`win-eink-06.png`、`win-eink-07.png` |
| 墨水屏模式（Android） | DOCX／PDF 呈紙色底深字、重啟 App 後設定保留 | `and-eink-02.png`、`and-eink-03.png`、`and-eink-04.png` |
| 0.1.11 安裝 | Windows 靜默安裝後 `FileVersion=0.1.11`；APK `versionName=0.1.11`，App 顯示 v0.1.11 | `and-210-0111.png` |
| 0.1.12 修正「⋯」選單 | 墨水屏模式下 Windows／Android 選單都可見、項目可點（列印） | `win-bug-03.png`、`and-bug-02.png`、`and-bug-03.png`、`and-211-0112-menu.png` |
| 亮度調整 | Windows 選單滑桿、60% 變暗且重啟保留；Android 75% 變暗且重啟保留 | `win-bright-01.png`、`win-bright-03.png`、`and-bright-01.png`、`and-bright-02.png`、`and-bright-03.png` |
| Android `.doc` 唯讀 | 開啟 180 KB 舊版 `.doc`（317 段），標題顯示「Word 舊版（唯讀）」；點段落不進入編輯、鍵盤不彈出、存檔／另存停用 | `and-doc-01.png`、`and-doc-02.png` |
| EPUB 閱讀（Windows） | 書目／3 章目錄、切換章節、章節圖片顯示（墨水屏灰階） | `win-epub-02.png`、`win-epub-03.png`、`win-epub-04.png` |
| EPUB 閱讀（Android） | 以 VIEW intent 帶入，書目、章節內容與圖片正常（墨水屏模式） | `and-epub-03.png` |
| EPUB 書櫃／封面 | Windows 目錄顯示書封＋作者、書櫃顯示封面縮圖與進度；Android 書櫃顯示封面並可點擊重開；另確認 Android 選檔器可開啟 `.epub` | `win-shelf-01.png`、`win-shelf-02.png`、`and-shelf-03.png`、`and-shelf-04.png`、`and-epub-05.png` |
| EPUB 進階閱讀 | 巢狀目錄縮排（Windows／Android）、分頁 1/2→2/2 翻頁（Windows）與 1/4→2/4（Android）、行距 2.1＋明體切換 | `win-epub-07.png`、`win-epub-12.png`、`win-epub-13.png`、`and-epub-07.png`、`and-epub-08.png`、`and-epub-09.png` |
| EPUB 連結／搜尋／書籤 | Windows：章節連結跳到第二章（UIA 文字確認 2/3）、搜尋「分頁」3 筆結果、加入書籤並跳回；Android 0.1.17 開書正常、分頁 1/4 | `win-epub-16.png`、`win-epub-17.png`、`and-epub-10.png` |
| Android 一鍵建置 | `tools\build-android.ps1`：tauri build→patch manifest→gradle→zipalign→release 簽章，輸出 `docreader-release-0.1.17.apk` | 無 |
| Android 區網印表機偵測 | 印表機開啟後偵測到 1 台（去重）HP LaserJet M111w @192.168.1.117，清單上下兩行排版 | `and-prn-04.png` |
| 0.1.19 掃描 PDF 圖片 | 補 `wasmUrl` 後 CCITT 掃描頁正常顯示；「最後一冊」自動修復後顯示 14 頁掃描內容 | `docs/evidence/win-pdf-0119-repaired.png` |
| 0.1.19 損壞頁浮水印 | 芥子園畫譜.pdf 360 頁中 41 頁損壞，紙底斜向「此頁無法顯示」（墨水屏模式亦可見） | `docs/evidence/win-pdf-0119-watermark.png` |
| 0.1.19 損壞 PDF 實測（Windows） | 第三集 354 頁、畫譜 360 頁（41 頁浮水印）、最後一冊 14 頁、第1集 444 頁、第2集 268 頁，皆可開啟並見掃描內容 | Node pdf.js 測試＋Windows App |
| 0.1.19 損壞 PDF（Android） | 最後一冊修復後 14 頁可見掃描內容；第1集 50 MB 修復後 444 頁、首頁掃描影像正常 | `and-pdf-0119-repaired.png`、`and-pdf-0119-vol1.png` |
| 0.1.19 安裝 | Windows 靜默安裝後 `FileVersion=0.1.19`；APK `versionName=0.1.19` | — |
| 0.1.20 修復回歸 | 五本損壞 PDF 仍為 354／327／14／444／268 頁、getPage 0 失敗；20-byte xref 偏移逐筆驗證通過；空檔／非 PDF／超大物件號回 null、截斷 stream 仍能掃到後續頁 | Node 測試 |
| 0.1.20 安裝 | Windows `FileVersion=0.1.20`、開啟第2集修復檔 268 頁；APK `versionName=0.1.20`（0.1.20 實機鎖屏未重截畫面；0.1.19 已實機驗證修復 PDF） | Windows App CDP |
| 0.1.21 EPUB 全屏（Windows） | 系統全屏 1920×1080，header／infobar／EPUB 工具列收起，底部浮動列：回首頁／第一章／▲上一頁／頁碼／▼下一頁／退出 | `win-epub-0121-immersive.png` |
| 0.1.21 工具列叫回 | 點上緣或下滑顯示工具列，4.5 秒自動收起；Esc／退出恢復原視窗 1100×760 | `win-epub-0121-toolbar.png` |
| 0.1.21 操作鍵 | 捲動模式上下捲動、章末接下一章、章首回首接上一章、第一章、回首頁（退出全屏並開書櫃，書櫃 3 本） | Windows CDP 實測 |
| 0.1.21 安裝 | Windows `FileVersion=0.1.21`；APK `versionName=0.1.21`（Android 實機鎖屏，全屏 UI 待解鎖補測） | — |
| 0.1.22 PDF 工具列自適應 | 1100px 兩列（控制＋搜尋）、900px 單列 46px、700px 兩列、390px 兩列 77px；390px「標註 ▾」面板 363×48 單列且留 8px 邊界；點按鈕／面板外會關閉 | `win-pdfctl-0122-1100.png`、`win-pdfctl-0122-900.png`、`win-pdfctl-0122-390.png`、`win-pdfctl-0122-390-annot.png` |
| 0.1.22 安裝 | Windows `FileVersion=0.1.22`；APK `versionName=0.1.22` | — |
| 0.1.23 列印設定 | Windows 對話框顯示六項設定；切系統列印對話框／Android／瀏覽器時自動停用並提示；份數 0、範圍 3-1、PDF 範圍 1-5 都被驗證擋下 | `win-print-0123-modal.png` |
| 0.1.23 直接列印實測 | Microsoft Print to PDF：份數 2、頁面範圍 1、A4、橫式、黑白 → 輸出 2 頁 A4 橫式（841.9×595.3 pt） | `win-print-0123-output.pdf` |
| 0.1.23 安裝 | Windows `FileVersion=0.1.23`；APK `versionName=0.1.23` | — |
| 0.1.24 列印預覽 | 3 頁 PDF 顯示 3 張縮圖（A4 直式／Letter 橫式皆 3 頁）；摘要「預估共 3 頁 · 本次 3 頁 × 1 份＝單面 3 張紙」；自訂 1-2、2 份、雙面→「雙面約 2 張紙」；黑白套用灰階預覽 | `win-print-0124-preview.png` |
| 0.1.24 分頁準確度 | 160 行 TXT 預估 7 頁；實際 Microsoft Print to PDF 輸出 7 頁 | `win-print-0124-preview-text.png` |
| 0.1.24 安裝 | Windows `FileVersion=0.1.24`；APK `versionName=0.1.24` | — |
| 0.1.25 白底預覽（墨水屏） | PDF 預覽頁面像素主色為紙白（206,206,204）非黑底；列印設定區有「恢復預設」 | `win-print-0125-preview-white.png` |
| 0.1.25 列印預設記憶 | 改 3 份／Letter／橫式／自訂 1-2／雙面／黑白 → localStorage `docreader-print-defaults`；重開列印視窗值保留；按「恢復預設」還原 1／A4／全部／直式／單面／彩色且重開仍為出廠值 | Windows CDP 實測 |
| 0.1.25 安裝 | Windows `FileVersion=0.1.25`；APK `versionName=0.1.25` | — |

## [限制] 已知問題

### 平台
- **Avast 會攔截側載的自簽 APK**（未知來源掃描）；需把 `tw.ykc.docreader.editor`
  加入白名單，或暫時關閉應用程式掃描。這不是 App 損壞。
- `gen/android` 由 `tauri android init` 產生；重跑 init 會覆蓋 `MainActivity.kt`
  的 inset 修正與 `SafDocumentPlugin.kt` 的 MIME 清單。
- Android WebView 不支援 `env(safe-area-inset-*)`，靠 `MainActivity` 的
  `setOnApplyWindowInsetsListener` 補 padding。
- `adb shell input` 在小米 HyperOS 上間歇性被 `INJECT_EVENTS` 拒絕，
  UI 自動化不可靠。
- 同一時間只能有一條 adb 連線，或需用 `ANDROID_SERIAL` 指定。

### 格式
- XLSX：不保留公式（寫入值即覆蓋）、讀取上限 500 列 × 60 欄、圖表不顯示
- ODS：重複列/欄已可編輯；只剩「整列空白」的列不支援
- PPTX：不支援新增形狀（頁序重排已支援）
- ODP：不支援頁面重排；`.odp` 在 Android 選檔器「最近」可能看不到
  （MIME 未登記，已改為不限制檔案類型）
- DOCX / ODT / PPTX：只改文字，不動版面；段落內局部樣式會被統一；圖片唯讀、不隨文字移動
- ODP：仍只顯示文字，尚未支援圖片
- PDF：搜尋不支援跨 text span 的長字串高亮
- PDF 工具列（0.1.22）：`index.html` 把控制項分成 `.pdf-group.pdf-nav`（連續／單頁、
  上下頁、頁碼）、`.pdf-group.pdf-zoom`（縮放、適合寬度）、`#pdf-annot`
  （標註工具）與 `.pdf-search`；`.pdf-controls` 用 flex-wrap + `.spacer: flex:1 1 0`
  自動排列，搜尋 `flex:1 1 220px` 空間夠時同列、不夠時自動整列換行。
  `≤1023px`：`.pdf-annot-tools` 預設 display none，`#pdf-annot-toggle`（標註 ▾）
  切換 `.pdf-annot.open`；面板絕對定位在 `.pdf-controls` 右側 12px（≤520px 為 8px）
  下方，點面板內按鈕、面板外 pointerdown 或離開 PDF 會 `closePdfAnnotMenu()`。
  `≤520px`：按鈕 padding/min-height/font-size 縮小、頁碼輸入 38px、
  `#pdf-zoom-fit` 用 `.label-wide/.label-short` 切換「適合寬度／適寬」、
  `.annot-tools` gap 4px 讓面板維持單列。`.search-count:empty { display:none }`。
- PDF 損壞修復（0.1.19）：
  - `pdf.js` 6.5 的 CCITT／JBIG2 掃描圖由 WASM 解碼；`core/vite.config.ts`
    把 `pdfjs-dist/wasm` 輸出到 `dist/pdfjs-wasm/`（dev 直接讀 node_modules），
    `pdf.ts` 的 `wasmUrl` 指向 `new URL("pdfjs-wasm/", document.baseURI)`。
    沒設會讓掃描頁全部空白（ICC 也受影響）。
  - `core/src/viewers/pdfRepair.ts`：只在 `getDocument` 失敗、或前三頁都
    `getPage` 失敗時啟用。掃描所有 `N G obj`（跳過 stream），優先採 xref
    指到的重複物件，重建 Catalog／頁樹（缺節點用 `/Parent` 反推子節點），
    頁序首位保留＋其餘依物件號排序（可插回舊版孤立頁），在檔尾附加新
    xref（約 +0.3 MB）。正常 PDF 不走此路徑。
  - 單頁 `getPage`／render 失敗或載入時已知損壞頁：不中止整份，建立白色
    佔位與 `.pdf-missing-mark`「此頁無法顯示」浮水印；墨水屏下底色先給黑、
    浮水印給近白，經外層濾鏡反轉後呈紙色底深灰字（`style.css`）。
  - 列印 `renderPdfToImages` 也走同一修復／容錯路徑，損壞頁畫浮水印。
  - 實測 `E:\下載書\芥子園畫譜` 五本本身皆損壞：第三集 354/360、
    畫譜 327/360（41 頁浮水印）、第1集 444、第2集 268/294、
    最後一冊僅 14/95（原檔缺大部分物件，需重新下載原檔）。
  - 0.1.20 穩健度：修復超過 200 MB 或物件號 ≥ 100000 直接放棄；截斷 stream
    只跳過該物件標頭；xref 嚴格每筆 20 bytes 且偏移指向物件號開頭；`load()`
    用 `loadToken` 防止連續開檔競態（回傳 boolean，被取代時 false）；
    `renderPdfToImages` 用完每頁 data URL 即釋放；task.destroy 錯誤吞掉；
    vite 路由對畸形 URI 與缺少 wasm 目錄有防護。
  - 頁序規則仍是「頁樹第一頁＋其餘依物件號排序」；一般非掃描 PDF 若需要修復，
    頁序可能與原書不同（目前只在結構損壞時才走修復）。
- EPUB：無 DRM 的 EPUB 2／3（nav 或 NCX 目錄）；不支援 DRM、固定版面 EPUB、
  外部樣式；只保留基本排版（圖片、標題、清單、表格、引用）。
  - 封面來源：`properties="cover-image"` → `<meta name="cover">` → 檔名含 cover 的圖片。
  - 書櫃存 `localStorage["docreader-epub-recent"]`（最近 12 本、160px JPEG 封面縮圖、
    章節進度）；Android 需 persistable URI 權限（`open_document` 已取），重開走
    `gateway.openPath(path)`；路徑失效時自動從書櫃移除。
  - Android 系統選檔器可正常看到並開啟 `.epub`（0.1.15 以捲動到第 6 個項目實測；
    先前「看不到」是清單還沒捲到底的誤判）。
  - 進階閱讀（0.1.16）：分頁模式用 CSS 多欄（`.epub-scroll.paged`）：
    `#epub-content` 寬＝可視寬−36、欄距 36、固定高度＝可視高−32，頁距剛好等於
    `scroller.clientWidth`；`layoutEpubContent(ratio, anchor)` 同時處理捲動與分頁。
    分頁可「上一頁／下一頁」按鈕、←/→/PageUp/PageDown、滾輪、觸控橫向滑動；
    縮放視窗會重算並保留比例；原生捲軸隱藏。行距 1.6/1.85/2.1、黑體/明體、
    模式都存在 localStorage（`docreader-epub-mode/line/family`）。
  - 目錄巢狀：`epub-read` 的 `toc[]` 帶 `level`（nav 依 `<ol>` 深度、NCX 依
    navPoint 深度）、`chapter`、`fragment`；前端依 level 縮排並支援錨點跳轉。
  - 0.1.21 全屏：`body.epub-immersive` 隱藏 header.toolbar／.infobar／.log，`.epub-toolbar`
    改絕對定位、預設 `translateY(-110%)`，`body.epub-immersive.epub-toolbar-shown`
    才滑下（`.epub-reveal-zone` 上緣 34px 點擊或 pointer 下滑 ≥12px 叫出，
    4.5 秒自動收起；點內容／scroll 收起）。系統全屏用 Tauri
    `getCurrentWindow().setFullscreen`，capabilities 需
    `core:window:allow-set-fullscreen`；瀏覽器 fallback Fullscreen API。
    底部 `.epub-fab`（僅沉浸顯示）：回首頁（退出全屏＋saveEpubPos＋書櫃）、
    第一章、上一頁／下一頁、頁碼／章數、退出；`.epub-scroll` 沉浸底部留 86px。
    `epubTurn()`：分頁模式翻頁、捲動模式捲 85% 視窗，章末／章首跨章；
    全屏方向鍵（含上下）／PageUp／PageDown、Esc 退出；`epubGoHome` 開書櫃。
    paged 版面高度改依 scroller computed padding 計算。setKind 非 epub／
    closeFile／openEpub 會 `cleanupEpubImmersive()`。
  - 0.1.17：章節內 `a[href]` 由 `#epub-content` 委派攔截：跨章節相對路徑
    （以目前章節 href 目錄解析）跳章；`#frag` 或同檔連結捲到錨點；
    http/https 交 `plugin-opener` `openUrl`，不讓 WebView 導走。
    全文搜尋（`renderEpubSearch`）逐章 `sanitizeEpubHtml` 後以 DOMParser 取文字，
    每章最多 3 筆、共 30 筆；點結果設 `epubPendingText`，載入後
    `scrollToEpubText` 以 Range 定位並捲頁。書籤存在
    `localStorage["docreader-epub-bookmarks"]`（key 為 `檔名:大小`，上限 20），
    在目錄視窗加入／跳回／刪除；書櫃記錄 `ratio` 顯示總進度％，
    啟動無檔且有最近紀錄時自動開書櫃。
- 列印：
  - Windows 選清單中的印表機＝WebView2 `PrintAsync` 直接送出（不開對話框）；
    選「系統列印對話框…」才是 `window.print()` 預覽。系統對話框無法預先指定
    非預設印表機，所以清單選擇改成直接送印。
  - Windows 直送需 WebView2 Runtime 有 `ICoreWebView2PrintSettings2`
    （1.0.1518 以上），舊版會在對話框顯示「無法啟動列印」。
  - Windows 開「讓 Windows 管理預設印表機」時，列印後系統預設會變成最後用的
    那台（測試後已把預設還原成 HP LaserJet M109-M112）。
  - 列印內容是重新排版的白底文件（非原版面 WYSIWYG）：DOCX／ODT／DOC 段落＋圖片、
    PPTX／ODP 投影片文字＋圖片（一頁一張）、XLSX／ODS 表格、Markdown 用預覽 HTML、
    PDF 以 pdf.js 逐頁算圖後嵌入；EMF/WMF 圖片不列印。
  - Android 用系統列印服務（`PrintManager` + 離屏 WebView 的
    `createPrintDocumentAdapter`），可另存 PDF；系統列印視窗可看到 HP 網路印表機。
  - Android App 內 mDNS 偵測（`NsdManager` `_ipp/_ipps/_pdl-datastream/_printer`，
    2.5 秒，已加 MulticastLock 與 `CHANGE_WIFI_MULTICAST_STATE` 權限）：
    印表機開啟時可偵測到 HP LaserJet M111w（192.168.1.117；IPP 631 與 PDL 9100
    多協定廣播），0.1.18 起依「服務名＋IP」去重只列一台。先前 0 台是印表機離線
    （192.168.1.117 不通、PC mDNS 也無回應），不是程式問題。
    選了偵測到的印表機仍走系統列印視窗（Android 無法預選）。
  - 0.1.23 列印設定：`index.html` 的 `#print-settings` 有 `#print-copies`（1–99）、
    `#print-range-mode`（all/custom）＋`#print-range`（如 1-3,5）、`#print-paper`
    （A4/Letter）、`#print-orientation`（portrait/landscape）、`#print-duplex`
    （simplex/duplexLong）、`#print-color`（color/monochrome）。只有
    `printPlatform === "windows" && printSelected !== ""`（直接送清單印表機）時啟用，
    否則停用並提示「份數／頁面範圍等請在系統列印視窗設定」（點不同印表機選項會即時更新）。
    `readPrintSettings()` 驗證份數、頁碼格式（1–99、1-3,5），PDF 另檢查不可超過總頁數。
    參數以 `settings` 傳給 `plugin:saf-document|print_html`（Android 傳 null）。
  - 0.1.24 列印預覽：`#print-modal` 改雙欄 `.print-layout`，右欄 `#print-preview`
    以 CSS 多欄模擬紙張分頁（A4 210×297mm／Letter 215.9×279.4mm、margin 14mm、
    頁距 4mm），每欄＝一頁並疊白色頁框與 `.print-preview-page-num`；量測
    `probe.scrollWidth` 推算總頁數（`printPreviewPages`），縮放後置入
    `.print-preview-scaler`。`getPrintBody()` 快取 `buildPrintBody()` 結果避免
    開預覽與列印重複算圖；`printCss(paper, orientation)` 動態產生 `@page`。
    摘要 `updatePrintPreviewSummary()` 顯示總頁數與「單面／雙面約 N 張紙」；
    切紙張／方向 120ms debounce 重建，黑白加 `.mono` 灰階，份數／範圍／雙面
    即時更新摘要；範圍驗證改用 `printPreviewPages`。PDF 頁面圖加
    `max-height:100%; object-fit:contain` 以免橫式被切成多頁。
    實測 PDF 3 頁與 160 行 TXT 7 頁皆與實際輸出相符。
  - 0.1.25：`.print-preview` 白底；墨水屏下 `.print-preview` 套 `invert(1)`，
    但 `.print-preview` 內的 `img/canvas/video` 要 `filter:none`（否則 PDF
    影像會被反轉 3 次變黑底白字）。列印設定以 `PRINT_DEFAULTS_KEY =
    "docreader-print-defaults"` 存在 localStorage；控制項變更後 250ms
    `savePrintDefaults()`（份數或自訂範圍格式無效時不覆寫），`openPrintModal`
    用 `applyPrintDefaults(loadPrintDefaults())` 載入；`#print-reset-defaults`
    「恢復預設」清除記錄並還原 1 份／all／A4／portrait／simplex／color。
    提示文字改「套用到所選印表機；變更會記住為下次預設」。
  - Rust `PrintSettings`（`rename_all = "camelCase"`）在 Windows 套到
    `ICoreWebView2PrintSettings2`：`SetCopies`、`SetPageRanges`（空字串略過）、
    `SetColorMode`（monochrome→GRAYSCALE/color→COLOR）、`SetDuplex`（simplex→ONE_SIDED、
    duplexLong→TWO_SIDED_LONG_EDGE）、`SetOrientation`、`SetPageWidth/Height`
    （A4 8.27×11.69in、Letter 8.5×11in，橫式交換寬高）。系統對話框分支仍走
    `window.print()` 不吃 settings；Android 仍只開 PrintManager 系統視窗。

- 墨水屏模式（護眼）：
  - 做法：`body.eink` 對 body 直接子元素（不含 `#print-root`）套
    `grayscale(1) invert(1) sepia(0.16) contrast(0.96) brightness(0.98)`；
    `#e9e7e0` 紙色底；`img/canvas/.textLayer/.pdf-annot-layer/.pdf-hit`
    再 `invert(1)` 還原灰階（PDF 文字層與標註可讀）；`body.eink::after`
    是低對比 SVG 紙紋（opacity 0.055、multiply、pointer-events none）。
  - 只改色彩與質感：不改字體字級版面、關陰影與動畫；單一開關、預設關閉，
    存在 `localStorage["docreader-eink"]`，重啟保留。
  - 濾鏡會讓每個 body 直接子元素自成 stacking context：`.more-menu` 的
    `z-index: 30` 只在 `.toolbar` 內比較，會被後面的 `main.workspace` 蓋住
    （選單其實有開、只是看不見）。已用 `body.eink > .toolbar { z-index: 30 }`
    修正（0.1.12）；之後若新增 body 下的浮動選單／popover，也要給對應層級。
  - 不要再加「body.eink { color: ... }」：會被濾鏡反轉成淺字，導致正文看不見；
    body 只設底色，文字顏色沿用 `var(--text)`。
  - Android 系統狀態列／導覽列與系統選檔器不受 WebView 濾鏡影響（維持深色）。
  - 亮度調整：`#dim-layer` 固定黑色遮罩（`z-index: 9998`、`pointer-events: none`），
    透明度 = 1 − 亮度%，存在 `localStorage["docreader-brightness"]`（35–100，步進 5）；
    `.eink` 的濾鏡 selector 必須排除 `#dim-layer`，否則黑遮罩會被反轉成白色。
    遮罩在 `@media print` 由 `body > *:not(#print-root)` 規則隱藏；Android 系統列與
    Windows 標題列不在 WebView 內，不會被調暗。
  - 列印內容不受影響（`@media print` 還原 `#print-root` 濾鏡並隱藏紙紋）。

### 建置
- **Android 發版建置**：`pnpm android:release`
  （`tools\build-android.ps1`）＝ `pnpm tauri android build --apk --target aarch64`
  → `patch-android-manifest.ps1` → gradle `assembleUniversalRelease -x rustBuild*`
  → zipalign → release apksigner，輸出 `docreader-release-<版本>.apk`。
  若 `MainActivity.kt` 被 `tauri android init` 覆寫（缺少
  `setOnApplyWindowInsetsListener`）會自動從 git HEAD 還原；`-NoSign` 可只出未簽章檔。
- **`pnpm wasm` 已併進建置流程**（2026-11-30）：`core/package.json` 的
  `build` 改成 `node scripts/build-wasm.mjs && vite build`，
  Tauri 的 `beforeBuildCommand` 不用改，任何走 `pnpm build` 的路徑都會先編 WASM。
  - 增量約 6 秒（六個 crate 都命中 cargo 快取）；首次或改了 crate 才會久
  - 之前踩過：改了 `core/crates/*` 沒重編 WASM，APK 帶著舊訊息（已由本修正根治）
- **新主機沒有「開發人員模式」時，`pnpm tauri android build` 會失敗**：
  Tauri 要在 `gen/android/app/src/main/jniLibs/arm64-v8a/` 建符號連結，
  會出現 `You need SeCreateSymbolicLinkPrivilege` / `Creation symbolic link is not allowed`。
  Rust 其實已經編譯完成，改用複製＋Gradle 直接打包：
  ```powershell
  $so = "src-tauri\target\aarch64-linux-android\release\libdocreader_editor_lib.so"
  $dir = "src-tauri\gen\android\app\src\main\jniLibs\arm64-v8a"
  New-Item -ItemType Directory -Force $dir | Out-Null
  Copy-Item $so "$dir\libdocreader_editor_lib.so" -Force
  cd src-tauri\gen\android
  gradlew.bat assembleUniversalRelease `
    -x rustBuildArm64Release -x rustBuildArmRelease `
    -x rustBuildX86Release -x rustBuildX86_64Release
  ```
  （`-x` 是必要的：那些 task 會再跑 `pnpm.bat`，Gradle daemon 的 PATH 未必有。）
- 用 `adb push` 覆蓋手機上的檔案後，Android 的「最近／下載」可能看不到，
  需補一次掃描：
  `adb shell content call --uri content://media --method scan_file --arg <路徑>`
- **`M:\dev\shared\secrets` 的檔案名稱目前是「同名資料夾包一層」**：
  真正的金鑰在 `docreader-release.jks\docreader-release.jks`、
  密碼在 `docreader-release-password.txt\...`、更新金鑰在
  `docreader-updater.key\...`。外層同名檔案只有 1 byte，不能拿來簽章。
  打包時請用內層路徑。密碼檔內容是四行 `storepass=… / keypass=… /
  alias=… / keystore=…`，用 `env:KS_PASS` 等環境變數傳給 `apksigner`
  （直接 `--ks-pass pass:…` 遇到特殊字元會失敗）。
- **本機沒有 `gh`**：發 release 用 `git credential fill` 取得 github.com 的
  token，再打 GitHub REST API（建立 release＋上傳 assets）；tag 先推、release
  後建，`latest.json` 最後上傳。
- **`tauri android build` 會重新產生 `AndroidManifest.xml`**，把「開啟方式」
  過濾器與列印用的 mDNS 權限（`CHANGE_WIFI_MULTICAST_STATE`、`ACCESS_WIFI_STATE`）
  洗掉。建置後、gradle 前要執行：
  `powershell -File tools\patch-android-manifest.ps1`
  再 `gradlew assembleUniversalRelease -x rustBuild*`。
- 無線偵錯：手機開「無線偵錯」後埠號每次不同（例：`192.168.1.104:46131`），
  `adb connect <手機IP>:<埠>` 即可；Windows 防火牆要允許 adb。

## [待決] 下一步

1. **列印行為說明**：Windows 系統對話框無法預選非預設印表機（WebView2 限制，
   已標示「預設印表機」；要選特定印表機請直接點清單中的印表機）；Android 偵測
   到的印表機仍由系統列印視窗選擇。0.1.23 的份數／頁面／紙張／方向／單雙面／色彩
   只套用於 Windows 直接送印；其他路徑由系統列印視窗設定（App 內會停用並提示）
2. **Android 實機補測**：0.1.21 已安裝但裝置鎖屏；解鎖後補測 EPUB 全屏（系統列是否隱藏、浮動列／工具列下拉）與損壞 PDF（0.1.19 已驗證最後一冊、第1集）
3. **Windows Authenticode 憑證**（選配；使用者已表示暫時不做）
4. **發版流程**：三個版本號 → Android 用 `pnpm android:release`
   （`tools\build-android.ps1`，自動 patch manifest／MainActivity 還原／簽章）→
   Windows `TAURI_SIGNING_PRIVATE_KEY=… pnpm tauri build --config '{"bundle":{"createUpdaterArtifacts":true}}'`
   → 用 `.sig` 組 `latest.json` → 建 release 並上傳 exe／latest.json／sig／APK

（PDF 標註、Markdown 四種檢視、ODS 重複列/欄、`.doc` 唯讀（含 Android 實機驗證）、
新檔／自動存檔／關閉、Android 開啟方式／分享、DOCX/ODT/PPTX 圖片、EPUB 閱讀
（書櫃、分頁、行距字型、巢狀目錄、連結、搜尋、書籤）、列印、墨水屏、亮度、
雙平台更新提示、列印、PDF 掃描圖 WASM、損壞 PDF 修復與浮水印皆完成；
0.1.19 已發布並安裝）

## 環境需求

```powershell
. M:\dev\tools\env.ps1          # Node / pnpm / PATH
. .\tools\env-android.ps1       # JAVA_HOME / ANDROID_HOME / NDK_HOME
```

| 工具 | 位置 / 版本 |
|---|---|
| Rust | 1.99.1（wasm32 + 4 個 Android ABI）|
| wasm-pack | `M:\dev\tools\wasm-pack\wasm-pack.exe` 0.15.1 |
| NDK | `M:\dev\tools\android-sdk\ndk\27.3.13750724` |
| JDK | `M:\dev\tools\jdk` 21.0.13 |
| Gradle | wrapper 下載 9.6.1 |
| Office | Word / Excel / PowerPoint 2016（驗證用，COM 自動化）|

## 建置與安裝

```powershell
pnpm wasm                                          # 六個 crate → WASM
pnpm tauri build --no-bundle                       # Windows exe
pnpm tauri android build --apk --target aarch64    # Android APK（unsigned）

$bt = "M:\dev\tools\android-sdk\build-tools\36.0.0"
& "$bt\zipalign.exe" -p -f 4 <unsigned.apk> build-aligned.apk
& "$bt\apksigner.bat" sign --ks tools\dev-keystore.jks `
  --ks-pass pass:docreader --key-pass pass:docreader `
  --out docreader-spike.apk build-aligned.apk
adb install -r docreader-spike.apk
```

## 產物尺寸

- Windows exe：11.2 MB
- Windows NSIS 安裝檔：3.94 MB（`DocReader_0.1.0_x64-setup.exe`，含檔案關聯）
- Android APK（aarch64, signed）：14.2 MB
- WASM：textcodec 232 KB、mdrender 284 KB、docx-text 429 KB、
  odf-read 234 KB、xlsx-io 1.0 MB、pptx-text 約 150 KB

## 發布

```powershell
powershell -File tools\Build-Release.ps1 -Version 0.1.0
```

產物會放到 `M:\dev\releases\DocReader-Editor\0.1.0\`，並產生 `.sha256`。
詳見 `docs/adr-0008-packaging.md`。

## 驗證工具（`tools/`）

| 腳本 | 用途 |
|---|---|
| `adb-shot.ps1` | Android 截圖 |
| `win-capture-uia.ps1` | Windows 截圖（用 UIA 實體座標，避開 DPI 虛擬化）|
| `win-mouse.ps1` | Windows 點擊／拖曳（-Absolute 用螢幕座標）|
| `dpi-check.ps1` | 查目標程序 DPI 感知 |
| `verify-file.ps1` | 逐位元組比對 |
| `make-docx-fixture.ps1` / `verify-docx.ps1` | Word COM 產生／驗證 |
| `make-xlsx-fixture.ps1` / `verify-xlsx.ps1` | Excel COM |
| `make-pptx-fixture.ps1` / `verify-pptx.ps1` | PowerPoint COM |
| `make-odf-fixtures.ps1` | 由 `docs/fixtures/odf-src/*.xml` 打包 ODT/ODS/ODP |

## 測試樣本（`docs/fixtures/`）

`sample-big5-crlf.txt`、`sample-utf8-bom.txt`、`sample-md-demo.md`、
`sample-3pages.pdf`、`sample.docx`、`sample.xlsx`、`sample.pptx`、
`sample-odt.odt`、`sample-ods.ods`、`sample-odp.odp`、
`sample-docx-image.docx`、`sample-docx-emf.docx`、
`sample-odt-image.odt`、`sample-pptx-image.pptx`（內嵌圖片測試用）、
`sample.epub`（3 章＋圖片＋封面＋巢狀目錄與小節錨點的 EPUB 測試書）、
`odf-src/`（ODF 的 XML 原始內容）

裝置路徑：`/sdcard/Download/DocReaderTest/`
注意 `sample-big5-crlf.txt` 與 `sample.docx` 已被測試改過內容。

## 已知環境雷

- pnpm 12 的設定在 `core/pnpm-workspace.yaml`，`allowBuilds` 必須是 mapping
- wasm-pack 內附 binaryen 太舊 → `wasm-opt = false`（各 crate 已設定）
- Rust `[profile.release] strip = true` 會讓 wasm-bindgen 偵測不到 target features
- **PowerShell 5.1 讀無 BOM 的 UTF-8 `.ps1` 會亂碼**：腳本註解一律 ASCII；
  產生含中文的檔案時，用編輯器寫 XML/TXT，PowerShell 只負責搬位元組
- Windows 截圖／滑鼠工具若本身 DPI-unaware，`GetWindowRect` 會回傳虛擬化座標
- `calamine` 沒有 `xlsx` feature，直接用預設 features

## 注意

- `tools/dev-keystore.jks` 只用於本機測試簽章，**不可用於正式發布**
- 專案尚未建立遠端 repo；目前只有本機 git
