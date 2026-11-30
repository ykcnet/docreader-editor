# ADR-0002 Markdown 渲染：引擎、版面與 HTML 安全策略

- 日期：2026-11-29
- 狀態：**已實作並驗證**

## 決策一：引擎用 Rust `pulldown-cmark` → WASM

| 選項 | 優點 | 缺點 |
|---|---|---|
| **pulldown-cmark（採用）** | 零 JS 依賴、速度快、與既有 WASM 管線一致、可寫單元測試 | 改樣式邏輯要重編 WASM（約 5 秒）|
| marked.js | 改動最快、插件多 | 多一個 npm 依賴，與「Rust 負責重活」的架構不一致 |

支援的 GFM 子集：**表格、刪除線、任務清單、註腳**。
刻意不啟用腳註以外的擴充（如 math、definition list），避免規格膨脹。

代價：WASM 增加 283 KB（gzip 101 KB）。

## 決策二：raw HTML 一律轉義，不渲染

**這是本次最重要的一點**：pulldown-cmark **即使不開任何 HTML 選項，
仍會把原始 HTML 當成 `Event::Html` / `Event::InlineHtml` 原樣輸出**，
`push_html` 會直接寫入，等於 `<script>` 可執行。

實作方式：在事件串流階段攔截，改成純文字。

```rust
Parser::new_ext(src, opts).map(|event| match event {
    Event::Html(raw) => Event::Text(raw),
    Event::InlineHtml(raw) => Event::Text(raw),
    other => other,
})
```

效果：`<script>alert(1)</script>` 顯示成文字 `&lt;script&gt;...`，不執行。

**若日後要支援部分 HTML**，必須改用 `ammonia`（Rust 白名單消毒），
不可直接放行——已寫成單元測試 `raw_html_is_escaped_not_executed`
與 `inline_html_escaped`，任何改動都會被測試擋下。

## 決策三：檢視模式（2026-11-30 更新）

工具列固定四種檢視（`data-view`）：

| 模式 | 版面 |
|---|---|
| 編輯 | 只顯示編輯器 |
| 預覽 | 只顯示渲染結果 |
| 上下 | 編輯在上、預覽在下，各半；**預覽按比例跟隨編輯捲動** |
| 並排 | 左右各半（桌機預設；< 900px 時按鈕隱藏）|

- 開啟檔案時：≥ 900px 預設「並排」，窄螢幕預設「編輯」
- 純 CSS grid 實作版面，JS 只切 `data-view` 與同步捲動
- 捲動同步只做 editor → preview 單向（比例換算），避免兩邊互相回饋
- 預覽重繪（打字後 150ms）也會重新對齊一次，避免內容變長時位置跑掉

## 驗證

| 項目 | 結果 |
|---|---|
| Rust 單元測試（`cargo test`）| 8/8 通過 |
| WebView 自我測試（Chromium）| 8/8（4 編碼 + 4 Markdown）|
| XSS 轉義 | `<script>` 與 `onmouseover` 皆被轉義 |
| 表格 / 任務清單 / 刪除線 / 程式碼區塊 / 連結 | 皆正確渲染 |

## 後果

- MD 與 TXT 共用同一套編碼處理（`textcodec`），因此 Big5 的 `.md` 也能正確開啟
- 預覽渲染在輸入後 150ms 去抖動，未做增量渲染；
  若日後有大檔（>1 MB）再評估
- 語法高亮尚未實作，`<pre><code>` 只有等寬字體
