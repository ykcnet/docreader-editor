//! Markdown → HTML 渲染核心。
//!
//! 安全策略（對應 ADR-0002）：
//! - 不啟用 `ENABLE_HTML`，因此文件中的原始 HTML（含 `<script>`）
//!   會被跳脫成純文字，不會被執行。
//! - 不支援內嵌 iframe / style，避免 XSS 與版面破壞。
//!
//! 支援的 GFM 子集：表格、刪除線、任務清單、註腳。

use pulldown_cmark::{html, Event, Options, Parser};
use wasm_bindgen::prelude::*;

/// 建立渲染選項。
fn options() -> Options {
    let mut opts = Options::empty();
    opts.insert(Options::ENABLE_TABLES);
    opts.insert(Options::ENABLE_STRIKETHROUGH);
    opts.insert(Options::ENABLE_TASKLISTS);
    opts.insert(Options::ENABLE_FOOTNOTES);
    opts
}

/// 把 Markdown 渲染成 HTML 片段。
///
/// 原始 HTML 一律降級成文字：pulldown-cmark 會把 `<script>` 之類
/// 產生 `Event::Html` / `Event::InlineHtml`，即使沒有開啟任何 HTML 選項，
/// `push_html` 仍會原樣輸出。這裡改寫成 `Event::Text`，讓它被跳脫。
pub fn render(src: &str) -> String {
    let parser = Parser::new_ext(src, options()).map(|event| match event {
        Event::Html(raw) => Event::Text(raw),
        Event::InlineHtml(raw) => Event::Text(raw),
        other => other,
    });
    let mut out = String::with_capacity(src.len() * 3 / 2 + 64);
    html::push_html(&mut out, parser);
    out
}

#[wasm_bindgen]
pub fn render_markdown(src: &str) -> String {
    render(src)
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn basic_heading_and_paragraph() {
        let html = render("# 標題\n\n內文\n");
        assert!(html.contains("<h1>標題</h1>"), "{html}");
        assert!(html.contains("<p>內文</p>"), "{html}");
    }

    #[test]
    fn emphasis_and_strikethrough() {
        let html = render("**粗體** 與 ~~刪除~~ 與 `code`");
        assert!(html.contains("<strong>粗體</strong>"), "{html}");
        assert!(html.contains("<del>刪除</del>"), "{html}");
        assert!(html.contains("<code>code</code>"), "{html}");
    }

    #[test]
    fn tables() {
        let html = render("| a | b |\n|---|---|\n| 1 | 2 |\n");
        assert!(html.contains("<table>"), "{html}");
        assert!(html.contains("<td>1</td>"), "{html}");
    }

    #[test]
    fn task_lists() {
        let html = render("- [x] 完成\n- [ ] 未完成\n");
        assert!(html.contains("type=\"checkbox\""), "{html}");
        assert!(html.contains("checked"), "{html}");
    }

    #[test]
    fn raw_html_is_escaped_not_executed() {
        let html = render("<script>alert(1)</script>");
        assert!(!html.contains("<script"), "{html}");
        assert!(html.contains("&lt;script&gt;"), "{html}");
    }

    #[test]
    fn inline_html_escaped() {
        let html = render("前 <b onmouseover=\"x\">中</b> 後");
        assert!(!html.contains("<b "), "{html}");
        assert!(html.contains("&lt;b"), "{html}");
    }

    #[test]
    fn code_block_keeps_content() {
        let html = render("```rust\nfn main() {}\n```\n");
        assert!(html.contains("<pre><code class=\"language-rust\">"), "{html}");
        assert!(html.contains("fn main() {}"), "{html}");
    }

    #[test]
    fn links_are_allowed() {
        let html = render("[網站](https://example.com)");
        assert!(
            html.contains("<a href=\"https://example.com\">網站</a>"),
            "{html}"
        );
    }
}
