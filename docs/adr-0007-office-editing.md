# ADR-0007 XLSX 讀寫、ODT/ODP 編輯、PPTX 文字替換

- 日期：2026-11-29
- 狀態：**已實作**；XLSX／ODT／PPTX 已實機驗證，ODP 僅單元測試

## 一、XLSX：讀取用 calamine，寫入只動被改的儲存格

| 工作 | 做法 |
|---|---|
| 讀取 | `calamine 0.38`（MIT）取得各工作表可見值 |
| 寫入 | 自製 XML 手術：只替換/插入目標 `<c>`，改成 `inlineStr` 或數值 |
| 樣式 | 保留原有的 `s` 屬性，其餘 XML 不動 |
| ZIP | 只重新壓縮，其他成員內容不變 |

- 工作表名稱 → XML 路徑：解析 `xl/workbook.xml` 的 `r:id` 與
  `xl/_rels/workbook.xml.rels`
- 儲存格不存在時：插進對應 `<row>`，沒有該列就新增 `<row>`（或插在
  `</sheetData>` 前）
- 公式會被寫入值覆蓋（不重算），這是刻意的取捨

代價：WASM 體積 1.0 MB（calamine 較重），APK 由 13.5 MB 增至 14.2 MB。

## 二、ODT 段落編輯

沿用 DOCX 的「段落清單 + 就地編輯」UI，只把寫回改成 ODF 版的 XML 手術：

- 找第 N 個 `text:p` / `text:h`，替換其內容（段落樣式 `text:style-name`
  留在原標籤上，因此標題/清單樣式保留）
- 重建 ZIP 時 `mimetype` 必須是第一個且 **Stored**（不壓縮），否則
  LibreOffice 會判定格式錯誤

## 三、ODP 與 PPTX 文字替換

| 格式 | 節點 | 範圍 |
|---|---|---|
| ODP | `draw:page` 內的 `text:p` / `text:h` | 以「投影片 + 第 N 段」定位 |
| PPTX | `ppt/slides/slideN.xml` 的 `a:t` | 同上 |

兩者都只換文字節點，版面、圖片、動畫、母片完全不動；不做新增/刪除形狀，
也不做頁面重排（PPTX 的投影片順序由 `presentation.xml` 控制，未實作）。

## 四、抓到的 bug（重要）

**ODT 存檔把檔案寫成 0 bytes。**
原因：`state.kind` 仍是 `"odf"`，但 `saveFile` 只判斷 `"docx"` 才走段落存檔，
ODT 因而落到「純文字存檔」分支，用空的 textarea 內容編碼後覆寫原檔。

- 影響：原檔被截斷成 0 B（測試時真的把 fixture 弄壞了）
- 修法：`saveFile` 明確加一條 `state.kind === "odf" && paragraphDocKind === "odt"`
  的導向
- 教訓：多格式共用 UI 時，**存檔分派必須以「目前顯示的編輯器」為準**，
  不能只看檔案類型；且每個分支都應有端到端測試

## 驗證

| 項目 | 結果 |
|---|---|
| XLSX 單元測試 | 6/6（欄位字母、替換、插入、跳脫）|
| ODF 單元測試 | 9/9（含 ODP 文字替換）|
| PPTX 單元測試 | 3/3 |
| Android XLSX 編輯 → 存回 | Excel 開啟無修復；Second!A2 = 999，其他工作表不變 |
| Android ODT 編輯 → 存回 | 986 bytes、`mimetype` 第一、XML 合法、其他段落不變 |
| Android PPTX 文字替換 → 存回 | PowerPoint 開啟無修復；第 1 張內文 = `EDITED2` |
| Android ODP 文字替換 → 存回 | 903 bytes、XML 合法、第 2 張不變 |
| ODP 文字替換 | ✅ 實機驗證（內容偵測為 ODP，與副檔名無關）|

### Android 選檔器看不到 `.odp`（已處理）

實測 `.odp` 在 DocumentsUI 的「最近」與搜尋中都找不到，
原因是 Android 的 MIME 對照表沒有登記 `application/vnd.oasis.opendocument.presentation`，
即使 `EXTRA_MIME_TYPES` 有列也一樣被過濾掉。

**修法**：`SafDocumentPlugin` 不再設定 `EXTRA_MIME_TYPES`，只保留 `type = "*/*"`，
讓所有檔案都能選；格式由 App 以「內容」判斷（`odf_kind()` 讀 ZIP 的 mimetype）。

**已知殘留**：「最近」清單仍依賴 MediaStore 索引，未被索引的 `.odp`
可能不會出現在最近使用；改用「檔案／下載」瀏覽應可看到（尚未逐一驗證）。

證據：`docs/evidence/sample-xlsx-edited.xlsx`、`sample-odt-edited.odt`、
`sample-pptx-edited.pptx`、`odp-verify-edited.odt`、`and-75-odp-open.png`

## 已知限制

- XLSX：不保留公式（寫入值即覆蓋）、合併儲存格讀取會展開、圖表/樞紐不顯示
- 大檔：讀取上限 500 列 × 60 欄；超過會被截斷（未提示）
- ODT/ODP：只改文字，不動版面與樣式細節
- PPTX：不支援新增形狀；頁序重排已支援（只改 `presentation.xml` 的 `sldIdLst`）
- ODS：**有重複列/欄（`number-rows-repeated` > 1）的工作表拒絕編輯**，
  避免改錯格；空白列同樣不支援
- `.odp` 在 Android 選檔器的「最近」可能看不到（MIME 未登記）；
  已改為不限制檔案類型，改用「檔案／下載」瀏覽可選到

## 補充（2026-11-29 晚）

| 功能 | 結果 |
|---|---|
| ODS 儲存格編輯 | 通過：911 bytes、`mimetype` 第一、XML 合法、其他儲存格與工作表不變 |
| PPTX 頁序重排 | 通過：PowerPoint 讀回無修復，第 1/2 張順序已對調 |
| 單元測試 | odf-read 11/11、pptx-text 5/5 |
