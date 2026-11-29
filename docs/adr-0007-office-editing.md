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
| ODP 文字替換 | 僅單元測試（裝置的「最近」清單沒出現 .odp）|

證據：`docs/evidence/sample-xlsx-edited.xlsx`、`sample-odt-edited.odt`、
`sample-pptx-edited.pptx`、`xlsx-edited-dump.txt`、`pptx-edited-dump.txt`

## 已知限制

- XLSX：不保留公式（寫入值即覆蓋）、合併儲存格讀取會展開、圖表/樞紐不顯示
- 大檔：讀取上限 500 列 × 60 欄；超過會被截斷（未提示）
- ODT/ODP：只改文字，不動版面與樣式細節
- PPTX：不支援頁面重排與新增形狀
- ODP 尚未在實機端到端驗證
