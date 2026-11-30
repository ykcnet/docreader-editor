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

## 補充（2026-11-30 晚）：舊版 Word（.doc）唯讀

原本 `.doc` 會被當成純文字解碼 → 中文亂碼，大檔（66.9 MB）還會卡死。
現在改為：

- 以 OLE2 標頭（`D0 CF 11 E0…`）或 `.doc` 副檔名辨識
- 用 `cfb` 讀 `WordDocument` 串流 → FIB → piece table（CLX）→ UTF-16／8-bit 文字
- 只顯示段落（唯讀）：不進入編輯、`存檔／另存` 停用
- `.xls`／`.ppt` 仍明確拒絕（未支援），不會再當純文字

限制：表格只能以 Tab 呈現（列界線可能黏在一起）、加密文件與 Word 6/95 不支援。

驗證（Windows，使用者手機上的真實檔案）：

| 檔案 | 結果 |
|---|---|
| `114…賽程.doc`（193 KB）| 493 段、中文正常（`win-179`）|
| `115年度…訓練中心.doc`（66.9 MB）| 264 段、約 1 秒完成（`win-180`）|
| `sample.docx` 回歸 | 仍可讀、可編輯（`win-181`）|

Android 已打包同版本 APK，但當下 `adb shell input` 被 HyperOS 的
`INJECT_EVENTS` 限制擋住，未能自動操作驗證。

## 已知限制

- XLSX：不保留公式（寫入值即覆蓋）、合併儲存格讀取會展開、圖表/樞紐不顯示
- 大檔：讀取上限 500 列 × 60 欄；超過會被截斷（未提示）
- ODT/ODP：只改文字，不動版面與樣式細節
- PPTX：不支援新增形狀；頁序重排已支援（只改 `presentation.xml` 的 `sldIdLst`）
- ODS：~~有重複列/欄的工作表拒絕編輯~~ 已支援（見下方「重複列/欄編輯」）；
  只剩「整列空白」的列不支援編輯
- `.odp` 在 Android 選檔器的「最近」可能看不到（MIME 未登記）；
  已改為不限制檔案類型，改用「檔案／下載」瀏覽可選到

## 重複列/欄編輯（2026-11-30）

ODS 常用 `table:number-rows-repeated` / `table:number-columns-repeated`
壓縮大量相同的列或欄（例如結尾 1021 個空欄、1000 個空列）。
之前在重複區塊內一律拒絕編輯；現在改成 **拆分區塊**：

- 目標若落在重複區塊的第 k 份，就把該區塊換成
  「之前 k 份（保留 repeat）＋ 目標 1 份（拿掉 repeat）＋ 之後 n 份（保留 repeat）」
- 語意與原本完全相同，檔案大小幾乎不變（不會展開成上千個節點）
- 因此也不受重複次數上限影響，1021 欄、1000 列都能正確定位

實作位置：`odf-read` 的 `split_row_block` / `split_cell_block`（搭配 `set_repeat`、
`strip_attr`），`ods_replace_cell` 先拆再定位。

**踩到的雷**：第一次實作把 `inner` 取成「含 `</table:table-cell>`」，
每份拷貝又多補一次收尾標籤，產出 `…</table:table-cell></table:table-cell>`。
App 自己的解析器容忍這種錯誤，畫面完全正常，但 LibreOffice 會判定檔案損毀。
現在單元測試會檢查開合標籤數量一致。

**實機驗證**（`sample-ods-repeat.ods`，含 3 次重複列、2 次重複欄、
1021 空欄、1000 空列）：

| 檢查 | 結果 |
|---|---|
| 開啟顯示 | 4 列 × 3 欄正確展開 |
| 改 C4（重複區塊最後一列、重複欄內）| 畫面立即更新，顯示「已修改」|
| 存檔 | 931 B，更新 1 個儲存格 |
| 檔案結構 | XML 解析通過；重複區塊保留為 `repeat=2` 與 `repeat=1000`，未膨脹 |
| 其他儲存格 | 未變動 |

單元測試：`odf-read` 12/12（新增重複區塊編輯＋開合標籤平衡檢查）。

證據：`and-105-ods-repeat-grid.png`（展開顯示）、`and-126-saved4.png`（存檔）

## 補充（2026-11-29 晚）

| 功能 | 結果 |
|---|---|
| ODS 儲存格編輯 | 通過：911 bytes、`mimetype` 第一、XML 合法、其他儲存格與工作表不變 |
| PPTX 頁序重排 | 通過：PowerPoint 讀回無修復，第 1/2 張順序已對調 |
| 單元測試 | odf-read 11/11、pptx-text 5/5 |
