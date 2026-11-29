# DocReader 測試文件

這是一份用來驗證 **Markdown 渲染** 的樣本。

## 清單

- 一般項目
- 含 `行內程式碼` 的項目
- ~~已刪除的項目~~

## 任務清單

- [x] 建立 WASM 管線
- [x] Android SAF 寫回
- [ ] PDF 閱讀

## 表格

| 格式 | 引擎 | 狀態 |
|---|---|---|
| TXT | encoding_rs | 完成 |
| MD | pulldown-cmark | 完成 |
| PDF | PDF.js | 未開始 |

## 程式碼

```rust
pub fn render(src: &str) -> String {
    let parser = Parser::new_ext(src, options());
    html::push_html(&mut String::new(), parser)
}
```

## 安全性

原始 HTML 一律轉義：<script>alert("xss")</script>

> 引用區塊：閱讀優先，編輯以不破壞原檔為準。
