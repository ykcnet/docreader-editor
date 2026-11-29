# ADR-0006 LibreOffice / OpenDocument 讀取（ODT / ODS / ODP）

- 日期：2026-11-29
- 狀態：**已實作，Android 與 Windows 實機驗證通過**

## 背景

使用者要求「要能支援讀 LibreOffice 的檔案格式」。LibreOffice 的預設格式是
OpenDocument（ODF），分為：

| 副檔名 | 類型 | MIME |
|---|---|---|
| `.odt` / `.ott` | 文字文件 / 範本 | `application/vnd.oasis.opendocument.text`（-template）|
| `.ods` / `.ots` | 試算表 / 範本 | `...spreadsheet`（-template）|
| `.odp` / `.otp` | 簡報 / 範本 | `...presentation`（-template）|

## 決策：新增 `odf-read` crate，唯讀

ODF 與 DOCX 一樣是 ZIP + XML，但結構差異很大（`office:text` / `office:spreadsheet` /
`office:presentation` 三種 body）。因此獨立一個 crate，只讀不寫：

- 以 ZIP 內的 `mimetype` 判斷類型，失敗時退回檢查 `content.xml` 的根元素
- 只解析 `content.xml`，不碰樣式、圖片、圖表、註解
- 段落文字處理 `<text:s text:c="N"/>`（連續空格）、`<text:tab/>`、
  `<text:line-break/>` 與 XML 實體

### 各格式的擷取方式

| 格式 | 擷取 | UI |
|---|---|---|
| ODT | `text:p` / `text:h`（含 `text:outline-level`）| 段落清單，標題依層級放大 |
| ODS | `table:table` → `table:table-row` → `table:table-cell`，支援 `number-columns-repeated`、`number-rows-repeated`（上限 40 / 400）| 工作表分頁 + 表格，數值靠右 |
| ODP | `draw:page` → 頁面內所有 `text:p` | 投影片卡片（標題 + 內文）|

## 為什麼唯讀

1. 需求是「讀」
2. ODF 的編輯涉及 `office:automatic-styles` 與段落/字元樣式對應，複雜度遠高於 DOCX 的段落替換
3. 先確認閱讀體驗，再決定要不要做編輯

`存檔`／`另存` 在 ODF 模式停用；開啟時標示「唯讀」。

## 實作陷阱：fixture 產生

第一次產生的 `.odt` 在 App 內顯示亂碼，原因不是解析器，而是**fixture 本身就被打壞**：
`tools/make-odf-fixtures.ps1` 是無 BOM 的 UTF-8，PowerShell 5.1 以 ANSI 讀入，
here-string 裡的中文在寫入前就已經變質。

修正：把 XML 內容改成獨立的 `.xml` 檔（由編輯器以 UTF-8 寫入），
腳本只負責**複製位元組**進 ZIP，不處理字串。
（與先前 Markdown 樣本、`gateway.ts` 遇到的問題同源。）

## 驗證

| 項目 | 結果 |
|---|---|
| Rust 單元測試 | 5/5（類型偵測、ODT 5 段、ODS 2 工作表、ODP 2 頁、非 ZIP 錯誤）|
| Android ODT | 通過：標題層級、連續空格、`& < >` 實體正確（`and-53-odt-fixed.png`）|
| Android ODS | 通過：兩個工作表分頁、表頭、數值靠右（`and-54-ods.png`）|
| Windows ODP | 通過：兩張投影片卡片（`win-odp.png`）|
| 唯讀 | 存檔鈕停用，log 標示「（ODT，唯讀）」|

## 已知限制

- 只讀 `content.xml`：不顯示圖片、圖表、頁首頁尾、註解、追蹤修訂
- 表格樣式、合併儲存格（`number-columns-spanned`）未處理，合併會顯示成多格
- ODP 只取文字框內容，不含版面配置與圖片
- Flat XML（`.fodt` / `.fods` / `.fodp`）不是 ZIP，尚未支援
- 尚未支援編輯與另存
