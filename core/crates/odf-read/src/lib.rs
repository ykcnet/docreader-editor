//! OpenDocument（LibreOffice）唯讀解析：ODT / ODS / ODP。
//!
//! 只讀 `content.xml`，不寫入、不改檔。三個格式共用同一個 ZIP + XML 掃描器，
//! 依 `mimetype` 或根元素判斷類型。
//!
//! 支援的內容：
//! - ODT：段落（`text:p`）與標題（`text:h`，含大綱層級）
//! - ODS：工作表 → 列 → 儲存格（字串與數值，處理 `number-columns-repeated`）
//! - ODP：投影片（`draw:page`）→ 頁面內所有文字段落
//!
//! 不處理：樣式、圖片、圖表、註解、追蹤修訂、公式。

use serde::Serialize;
use std::io::{Cursor, Read};
use wasm_bindgen::prelude::*;
use zip::ZipArchive;

const CONTENT_XML: &str = "content.xml";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OdfKind {
    Text,
    Spreadsheet,
    Presentation,
    Unknown,
}

// ---------- XML 小工具 ----------

fn find_tag_end(s: &str, start: usize) -> usize {
    let mut quote: Option<char> = None;
    for (offset, ch) in s[start..].char_indices() {
        match ch {
            '"' | '\'' => {
                if quote == Some(ch) {
                    quote = None;
                } else if quote.is_none() {
                    quote = Some(ch);
                }
            }
            '>' if quote.is_none() => return start + offset + 1,
            _ => {}
        }
    }
    s.len()
}

fn tag_name(tag: &str) -> &str {
    let body = tag.trim_start_matches('<').trim_start_matches('/');
    let end = body
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .unwrap_or(body.len());
    &body[..end]
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=\"");
    let idx = tag.find(&needle)? + needle.len();
    let rest = &tag[idx..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(idx) = rest.find('&') {
        out.push_str(&rest[..idx]);
        let tail = &rest[idx..];
        let (rep, consumed) = if tail.starts_with("&amp;") {
            ("&", 5)
        } else if tail.starts_with("&lt;") {
            ("<", 4)
        } else if tail.starts_with("&gt;") {
            (">", 4)
        } else if tail.starts_with("&quot;") {
            ("\"", 6)
        } else if tail.starts_with("&apos;") {
            ("'", 6)
        } else {
            ("&", 1)
        };
        out.push_str(rep);
        rest = &tail[consumed..];
    }
    out.push_str(rest);
    out
}

/// 取出段落內容的文字：處理 `<text:s/>`、`<text:tab/>`、`<text:line-break/>`
/// 與所有巢狀行內標籤（`text:span`、`text:a` 等）。
fn inner_text(inner: &str) -> String {
    let mut out = String::new();
    let mut i = 0usize;
    while i < inner.len() {
        match inner[i..].find('<') {
            None => {
                out.push_str(&unescape(&inner[i..]));
                break;
            }
            Some(rel) => {
                let start = i + rel;
                if start > i {
                    out.push_str(&unescape(&inner[i..start]));
                }
                let tag_end = find_tag_end(inner, start);
                let tag = &inner[start..tag_end];
                let name = tag_name(tag);
                let closing = tag.starts_with("</");
                if !closing {
                    if name == "text:s" {
                        let n = attr(tag, "text:c")
                            .and_then(|v| v.parse::<usize>().ok())
                            .unwrap_or(1);
                        for _ in 0..n.min(64) {
                            out.push(' ');
                        }
                    } else if name == "text:tab" {
                        out.push('\t');
                    } else if name == "text:line-break" {
                        out.push('\n');
                    }
                }
                i = tag_end;
            }
        }
    }
    out
}

// ---------- ZIP ----------

fn read_entry(bytes: &[u8], name: &str) -> Result<String, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut out = String::new();
    archive
        .by_name(name)
        .map_err(|_| format!("找不到 {name}"))?
        .read_to_string(&mut out)
        .map_err(|e| format!("讀取 {name} 失敗：{e}"))?;
    Ok(out)
}

pub fn kind(bytes: &[u8]) -> OdfKind {
    if let Ok(mime) = read_entry(bytes, "mimetype") {
        let m = mime.trim();
        return match m {
            "application/vnd.oasis.opendocument.text" => OdfKind::Text,
            "application/vnd.oasis.opendocument.spreadsheet" => OdfKind::Spreadsheet,
            "application/vnd.oasis.opendocument.presentation" => OdfKind::Presentation,
            _ => kind_from_content(bytes),
        };
    }
    kind_from_content(bytes)
}

fn kind_from_content(bytes: &[u8]) -> OdfKind {
    match read_entry(bytes, CONTENT_XML) {
        Ok(xml) => {
            if xml.contains("<office:spreadsheet") {
                OdfKind::Spreadsheet
            } else if xml.contains("<office:presentation") {
                OdfKind::Presentation
            } else if xml.contains("<office:text") {
                OdfKind::Text
            } else {
                OdfKind::Unknown
            }
        }
        Err(_) => OdfKind::Unknown,
    }
}

// ---------- ODT ----------

#[derive(Debug, Clone, Serialize)]
pub struct OdtParagraph {
    pub index: u32,
    pub text: String,
    /// 大綱層級（1–6），一般段落為 0
    pub level: u8,
}

/// ODT 內嵌圖片（唯讀顯示用）。
#[derive(Debug, Clone, Serialize)]
pub struct OdtImage {
    /// 圖片出現在第幾段（0 起算，順序同 `odt_paragraphs`）
    pub paragraph: u32,
    pub mime: String,
    /// base64（前端轉成 Blob URL）
    pub data: String,
}

const MAX_IMAGES: usize = 40;
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

/// 依副檔名決定 MIME；emf/wmf 回 `image/x-emf`（前端顯示不支援提示）。
fn image_mime(path: &str) -> &'static str {
    let p = path.to_ascii_lowercase();
    if p.ends_with(".png") {
        "image/png"
    } else if p.ends_with(".jpg") || p.ends_with(".jpeg") {
        "image/jpeg"
    } else if p.ends_with(".gif") {
        "image/gif"
    } else if p.ends_with(".bmp") {
        "image/bmp"
    } else if p.ends_with(".webp") {
        "image/webp"
    } else if p.ends_with(".svg") {
        "image/svg+xml"
    } else if p.ends_with(".tif") || p.ends_with(".tiff") {
        "image/tiff"
    } else if p.ends_with(".emf") || p.ends_with(".wmf") {
        "image/x-emf"
    } else {
        "application/octet-stream"
    }
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// percent-decode（例如 `My%20Image.png` → `My Image.png`）。
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(h * 16 + l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 把 `draw:image` 的 `xlink:href` 正規化成 zip 內的 `Pictures/...` 路徑。
fn normalize_image_path(href: &str) -> String {
    let mut path = percent_decode(&unescape(href));
    while let Some(rest) = path.strip_prefix("./") {
        path = rest.to_string();
    }
    let path = path.trim_start_matches('/');
    let mut full = path.to_string();
    if !full.starts_with("Pictures/") {
        full = format!("Pictures/{full}");
    }
    full
}

pub fn odt_paragraphs(bytes: &[u8]) -> Result<Vec<OdtParagraph>, String> {
    let xml = read_entry(bytes, CONTENT_XML)?;
    let mut out = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(&xml, start);
        let tag = &xml[start..tag_end];
        let name = tag_name(tag);
        if (name == "text:p" || name == "text:h") && !tag.trim_end().ends_with("/>") {
            let close_tag = format!("</{name}>");
            if let Some(close_rel) = xml[tag_end..].find(&close_tag) {
                let close = tag_end + close_rel;
                let text = inner_text(&xml[tag_end..close]);
                let level = if name == "text:h" {
                    attr(tag, "text:outline-level")
                        .and_then(|v| v.parse::<u8>().ok())
                        .unwrap_or(1)
                        .min(6)
                } else {
                    0
                };
                out.push(OdtParagraph {
                    index: out.len() as u32,
                    text,
                    level,
                });
                i = close + close_tag.len();
                continue;
            }
        }
        i = tag_end;
    }
    Ok(out)
}

/// 在單一段落 inner 內找所有 `draw:image`，讀出圖片（失敗略過）。
fn collect_odt_images(
    inner: &str,
    paragraph: u32,
    archive: &mut zip::ZipArchive<Cursor<&[u8]>>,
    out: &mut Vec<OdtImage>,
) {
    let mut search = 0usize;
    while out.len() < MAX_IMAGES {
        let Some(pos) = inner[search..].find("<draw:image") else {
            break;
        };
        let start = search + pos;
        let tag_end = find_tag_end(inner, start);
        let tag = &inner[start..tag_end];
        search = tag_end;

        let Some(href) = attr(tag, "xlink:href") else {
            continue;
        };
        let path = normalize_image_path(&href);

        let Ok(mut file) = archive.by_name(&path) else {
            continue;
        };
        if file.size() as usize > MAX_IMAGE_BYTES {
            continue;
        }
        let mut buf = Vec::with_capacity(file.size() as usize);
        if file.read_to_end(&mut buf).is_err() {
            continue;
        }
        use base64::Engine as _;
        out.push(OdtImage {
            paragraph,
            mime: image_mime(&path).to_string(),
            data: base64::engine::general_purpose::STANDARD.encode(&buf),
        });
    }
}

/// 取出 ODT 內嵌圖片，附上所在的段落索引（唯讀）。
///
/// 掃描順序與 `odt_paragraphs` 一致，段落索引可直接對照。
pub fn odt_images(bytes: &[u8]) -> Result<Vec<OdtImage>, String> {
    let xml = read_entry(bytes, CONTENT_XML)?;
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;

    let mut out = Vec::new();
    let mut i = 0usize;
    let mut paragraph = 0u32;
    'outer: while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(&xml, start);
        let tag = &xml[start..tag_end];
        let name = tag_name(tag);
        if (name == "text:p" || name == "text:h") && !tag.trim_end().ends_with("/>") {
            let close_tag = format!("</{name}>");
            if let Some(close_rel) = xml[tag_end..].find(&close_tag) {
                let close = tag_end + close_rel;
                collect_odt_images(&xml[tag_end..close], paragraph, &mut archive, &mut out);
                if out.len() >= MAX_IMAGES {
                    break 'outer;
                }
                paragraph += 1;
                i = close + close_tag.len();
                continue;
            }
        }
        i = tag_end;
    }
    Ok(out)
}

// ---------- ODS ----------

#[derive(Debug, Clone, Serialize)]
pub struct OdsCell {
    pub text: String,
    /// "string" / "float" / "date" / "empty" …
    pub value_type: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct OdsSheet {
    pub name: String,
    pub rows: Vec<Vec<OdsCell>>,
}

const MAX_REPEAT: usize = 40;
const MAX_ROWS: usize = 400;

pub fn ods_sheets(bytes: &[u8]) -> Result<Vec<OdsSheet>, String> {
    let xml = read_entry(bytes, CONTENT_XML)?;
    let mut sheets = Vec::new();
    let mut i = 0usize;

    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(&xml, start);
        let tag = &xml[start..tag_end];
        let name = tag_name(tag);

        if name == "table:table" && !tag.trim_end().ends_with("/>") {
            let sheet_name = attr(tag, "table:name").unwrap_or_else(|| "Sheet".into());
            if let Some(close_rel) = xml[tag_end..].find("</table:table>") {
                let close = tag_end + close_rel;
                let rows = parse_sheet_rows(&xml[tag_end..close]);
                sheets.push(OdsSheet {
                    name: sheet_name,
                    rows,
                });
                i = close + "</table:table>".len();
                continue;
            }
        }
        i = tag_end;
    }
    Ok(sheets)
}

fn parse_sheet_rows(body: &str) -> Vec<Vec<OdsCell>> {
    let mut rows: Vec<Vec<OdsCell>> = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = body[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(body, start);
        let tag = &body[start..tag_end];
        let name = tag_name(tag);

        if name == "table:table-row" {
            if tag.trim_end().ends_with("/>") {
                i = tag_end;
                continue;
            }
            if let Some(close_rel) = body[tag_end..].find("</table:table-row>") {
                let close = tag_end + close_rel;
                let cells = parse_row_cells(&body[tag_end..close]);
                let repeat = attr(tag, "table:number-rows-repeated")
                    .and_then(|v| v.parse::<usize>().ok())
                    .unwrap_or(1)
                    .min(MAX_REPEAT);
                let is_empty = cells.iter().all(|c| c.text.is_empty());
                if !(is_empty && repeat > 1) {
                    for _ in 0..repeat {
                        if rows.len() >= MAX_ROWS {
                            break;
                        }
                        rows.push(cells.clone());
                    }
                }
                i = close + "</table:table-row>".len();
                continue;
            }
        }
        i = tag_end;
    }
    rows
}

fn parse_row_cells(row_body: &str) -> Vec<OdsCell> {
    let mut cells = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = row_body[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(row_body, start);
        let tag = &row_body[start..tag_end];
        let name = tag_name(tag);
        let closing = tag.starts_with("</");

        if name == "table:table-cell" && !closing {
            let repeat = attr(tag, "table:number-columns-repeated")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1)
                .min(MAX_REPEAT);

            let value_type = attr(tag, "office:value-type").unwrap_or_else(|| "string".into());
            let (text, next) = if tag.trim_end().ends_with("/>") {
                let value = attr(tag, "office:value").unwrap_or_default();
                (
                    if value_type == "float" || value_type == "percentage" || value_type == "currency" {
                        value
                    } else {
                        String::new()
                    },
                    tag_end,
                )
            } else {
                let close_rel = row_body[tag_end..].find("</table:table-cell>");
                match close_rel {
                    Some(rel_close) => {
                        let close = tag_end + rel_close;
                        let inner = &row_body[tag_end..close];
                        let text = if inner.contains("<text:p") {
                            collect_paragraph_text(inner)
                        } else {
                            attr(tag, "office:value").unwrap_or_default()
                        };
                        (text, close + "</table:table-cell>".len())
                    }
                    None => (String::new(), tag_end),
                }
            };

            for _ in 0..repeat {
                cells.push(OdsCell {
                    text: text.clone(),
                    value_type: value_type.clone(),
                });
            }
            i = next;
            continue;
        }
        i = tag_end;
    }
    cells
}

fn collect_paragraph_text(inner: &str) -> String {
    let mut parts: Vec<String> = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = inner[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(inner, start);
        let tag = &inner[start..tag_end];
        if tag_name(tag) == "text:p" && !tag.trim_end().ends_with("/>") {
            if let Some(close_rel) = inner[tag_end..].find("</text:p>") {
                let close = tag_end + close_rel;
                parts.push(inner_text(&inner[tag_end..close]));
                i = close + "</text:p>".len();
                continue;
            }
        }
        i = tag_end;
    }
    parts.join("\n")
}

// ---------- ODP ----------

#[derive(Debug, Clone, Serialize)]
pub struct OdpSlide {
    pub index: u32,
    pub name: String,
    pub texts: Vec<String>,
}

pub fn odp_slides(bytes: &[u8]) -> Result<Vec<OdpSlide>, String> {
    let xml = read_entry(bytes, CONTENT_XML)?;
    let mut slides = Vec::new();
    let mut i = 0usize;

    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(&xml, start);
        let tag = &xml[start..tag_end];
        if tag_name(tag) == "draw:page" && !tag.trim_end().ends_with("/>") {
            let name = attr(tag, "draw:name")
                .unwrap_or_else(|| format!("投影片 {}", slides.len() + 1));
            if let Some(close_rel) = xml[tag_end..].find("</draw:page>") {
                let close = tag_end + close_rel;
                let texts = collect_all_paragraphs(&xml[tag_end..close]);
                slides.push(OdpSlide {
                    index: slides.len() as u32,
                    name,
                    texts,
                });
                i = close + "</draw:page>".len();
                continue;
            }
        }
        i = tag_end;
    }
    Ok(slides)
}

fn collect_all_paragraphs(inner: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = inner[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(inner, start);
        let tag = &inner[start..tag_end];
        let name = tag_name(tag);
        if (name == "text:p" || name == "text:h") && !tag.trim_end().ends_with("/>") {
            let close_tag = format!("</{name}>");
            if let Some(close_rel) = inner[tag_end..].find(&close_tag) {
                let close = tag_end + close_rel;
                let text = inner_text(&inner[tag_end..close]);
                if !text.trim().is_empty() {
                    out.push(text);
                }
                i = close + close_tag.len();
                continue;
            }
        }
        i = tag_end;
    }
    out
}

// ---------- ODT 編輯 ----------

fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

/// 找出第 n 個 `text:p` / `text:h` 的（開始標籤結束, 結束標籤開始）。
fn paragraph_span(xml: &str, index: u32) -> Option<(usize, usize)> {
    let mut seen = 0u32;
    let mut i = 0usize;
    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(xml, start);
        let tag = &xml[start..tag_end];
        let name = tag_name(tag);
        if (name == "text:p" || name == "text:h") && !tag.trim_end().ends_with("/>") {
            let close_tag = format!("</{name}>");
            if let Some(close_rel) = xml[tag_end..].find(&close_tag) {
                if seen == index {
                    return Some((tag_end, tag_end + close_rel));
                }
                seen += 1;
                i = tag_end + close_rel + close_tag.len();
                continue;
            }
        }
        i = tag_end;
    }
    None
}

/// 把第 `index` 段（`text:p` / `text:h`）的內容換成純文字，回傳新的 odt bytes。
pub fn odt_replace_paragraph(bytes: &[u8], index: u32, text: &str) -> Result<Vec<u8>, String> {
    let xml = read_entry(bytes, CONTENT_XML)?;
    let (start, end) = paragraph_span(&xml, index)
        .ok_or_else(|| format!("找不到第 {index} 段（共 {} 段）", odt_paragraphs(bytes).map(|v| v.len()).unwrap_or(0)))?;

    let mut updated = String::with_capacity(xml.len() + text.len());
    updated.push_str(&xml[..start]);
    updated.push_str(&escape_xml(text));
    updated.push_str(&xml[end..]);

    rebuild_zip(bytes, &updated)
}

fn rebuild_zip(bytes: &[u8], content_xml: &str) -> Result<Vec<u8>, String> {
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut out = Cursor::new(Vec::with_capacity(bytes.len() + content_xml.len()));
    {
        let mut writer = ZipWriter::new(&mut out);
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("讀取 ZIP 成員失敗：{e}"))?;
            let name = entry.name().to_string();

            // mimetype 必須是第一個且不壓縮
            let options = if name == "mimetype" {
                SimpleFileOptions::default().compression_method(CompressionMethod::Stored)
            } else {
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated)
            };

            if entry.is_dir() {
                writer
                    .add_directory(name, options)
                    .map_err(|e| format!("寫入目錄失敗：{e}"))?;
                continue;
            }
            writer
                .start_file(name.clone(), options)
                .map_err(|e| format!("建立 ZIP 成員失敗：{e}"))?;
            if name == CONTENT_XML {
                writer
                    .write_all(content_xml.as_bytes())
                    .map_err(|e| format!("寫入 content.xml 失敗：{e}"))?;
            } else {
                let mut buf = Vec::with_capacity(entry.size() as usize);
                entry
                    .read_to_end(&mut buf)
                    .map_err(|e| format!("讀取 ZIP 成員失敗：{e}"))?;
                writer
                    .write_all(&buf)
                    .map_err(|e| format!("寫入 ZIP 成員失敗：{e}"))?;
            }
        }
        writer.finish().map_err(|e| format!("完成 ZIP 失敗：{e}"))?;
    }
    Ok(out.into_inner())
}

/// 找出第 n 個 `draw:page` 的內容範圍。
fn slide_span(xml: &str, index: u32) -> Option<(usize, usize)> {
    let mut seen = 0u32;
    let mut i = 0usize;
    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(xml, start);
        let tag = &xml[start..tag_end];
        if tag_name(tag) == "draw:page" && !tag.trim_end().ends_with("/>") {
            if let Some(close_rel) = xml[tag_end..].find("</draw:page>") {
                if seen == index {
                    return Some((tag_end, tag_end + close_rel));
                }
                seen += 1;
                i = tag_end + close_rel + "</draw:page>".len();
                continue;
            }
        }
        i = tag_end;
    }
    None
}

/// 把某張投影片內第 `text_index` 個文字段落換成新內容。
pub fn odp_replace_text(
    bytes: &[u8],
    slide_index: u32,
    text_index: u32,
    text: &str,
) -> Result<Vec<u8>, String> {
    let xml = read_entry(bytes, CONTENT_XML)?;
    let (slide_start, slide_end) = slide_span(&xml, slide_index)
        .ok_or_else(|| format!("找不到第 {slide_index} 張投影片"))?;

    let inner = &xml[slide_start..slide_end];
    let mut seen = 0u32;
    let mut i = 0usize;
    let mut replaced: Option<(usize, usize)> = None;
    while let Some(rel) = inner[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(inner, start);
        let tag = &inner[start..tag_end];
        let name = tag_name(tag);
        if (name == "text:p" || name == "text:h") && !tag.trim_end().ends_with("/>") {
            let close_tag = format!("</{name}>");
            if let Some(close_rel) = inner[tag_end..].find(&close_tag) {
                if seen == text_index {
                    replaced = Some((tag_end, tag_end + close_rel));
                    break;
                }
                seen += 1;
                i = tag_end + close_rel + close_tag.len();
                continue;
            }
        }
        i = tag_end;
    }

    let (start, end) = replaced.ok_or_else(|| {
        format!("第 {slide_index} 張投影片沒有第 {text_index} 個文字段落")
    })?;

    let mut updated = String::with_capacity(xml.len() + text.len());
    updated.push_str(&xml[..slide_start + start]);
    updated.push_str(&escape_xml(text));
    updated.push_str(&xml[slide_start + end..]);

    rebuild_zip(bytes, &updated)
}

/// 找出指定名稱的 `table:table` 內容範圍（含 `<table:table` 標籤之後到結束前）。
fn sheet_span(xml: &str, sheet_name: &str) -> Option<(usize, usize)> {
    let mut i = 0usize;
    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(xml, start);
        let tag = &xml[start..tag_end];
        if tag_name(tag) == "table:table" && !tag.trim_end().ends_with("/>") {
            if attr(tag, "table:name").as_deref() == Some(sheet_name) {
                let close = xml[tag_end..].find("</table:table>")? + tag_end;
                return Some((tag_end, close));
            }
        }
        i = tag_end;
    }
    None
}

/// 移除標籤中的某個屬性（含前導空白）。
fn strip_attr(tag: &str, name: &str) -> String {
    let needle = format!(" {name}=");
    let mut out = String::with_capacity(tag.len());
    let mut rest = tag;
    loop {
        match rest.find(&needle) {
            None => {
                out.push_str(rest);
                return out;
            }
            Some(pos) => {
                out.push_str(&rest[..pos]);
                let after = &rest[pos..];
                if let Some(q1) = after.find('"') {
                    if let Some(q2) = after[q1 + 1..].find('"') {
                        rest = &after[q1 + 1 + q2 + 1..];
                        continue;
                    }
                }
                out.push_str(after);
                return out;
            }
        }
    }
}

/// 改寫標籤上的重複數屬性：`n <= 1` 時移除，否則設為 `n`。
fn set_repeat(tag: &str, name: &str, n: usize) -> String {
    let stripped = strip_attr(tag, name);
    if n <= 1 {
        return stripped;
    }
    let end = stripped.rfind('>').unwrap_or(stripped.len());
    let at = if stripped[..end].ends_with('/') {
        end - 1
    } else {
        end
    };
    let mut out = String::with_capacity(stripped.len() + 32);
    out.push_str(&stripped[..at]);
    out.push_str(&format!(" {name}=\"{n}\""));
    out.push_str(&stripped[at..]);
    out
}

/// 若目標列落在 `number-rows-repeated` 區塊內，把該區塊拆成
/// 「之前 / 目標 / 之後」三段。三段的內容與重複次數合起來和原本等價，
/// 檔案大小不會膨脹，也不受重複次數上限影響。
fn split_row_block(body: &str, target_row: usize) -> Result<String, String> {
    let mut row_index = 0usize;
    let mut i = 0usize;
    while let Some(rel) = body[i..].find('<') {
        let start = i + rel;
        let te = find_tag_end(body, start);
        let tag = &body[start..te];
        let is_row = tag_name(tag) == "table:table-row" && !tag.starts_with("</");
        if !is_row {
            i = te;
            continue;
        }
        if tag.trim_end().ends_with("/>") {
            row_index += 1;
            i = te;
            continue;
        }
        let close = body[te..]
            .find("</table:table-row>")
            .ok_or_else(|| "列格式異常".to_string())?
            + te;
        let block_end = close + "</table:table-row>".len();
        let rep = attr(tag, "table:number-rows-repeated")
            .and_then(|v| v.parse::<usize>().ok())
            .unwrap_or(1);

        if rep > 1 && target_row >= row_index && target_row < row_index + rep {
            let inner = &body[te..close];
            let k = target_row - row_index;
            let parts = [(k, false), (1, true), (rep - k - 1, false)];
            let mut repl = String::with_capacity(inner.len() * 3 + tag.len() * 3);
            for (n, is_target) in parts {
                if n == 0 {
                    continue;
                }
                repl.push_str(&set_repeat(
                    tag,
                    "table:number-rows-repeated",
                    if is_target { 1 } else { n },
                ));
                repl.push_str(inner);
                repl.push_str("</table:table-row>");
            }
            let mut out = String::with_capacity(body.len() + repl.len());
            out.push_str(&body[..start]);
            out.push_str(&repl);
            out.push_str(&body[block_end..]);
            return Ok(out);
        }

        row_index += rep;
        i = block_end;
    }
    Ok(body.to_string())
}

/// 在目標列內，若目標欄落在 `number-columns-repeated` 區塊內，
/// 把該區塊拆成「之前 / 目標 / 之後」三段（同 `split_row_block`）。
fn split_cell_block(body: &str, row: usize, col: usize) -> Result<String, String> {
    // 先定位列（重複列已由 split_row_block 拆開，目標列必為單獨一列）
    let mut row_index = 0usize;
    let mut i = 0usize;
    let (row_start, row_end) = loop {
        let Some(rel) = body[i..].find('<') else {
            return Ok(body.to_string());
        };
        let start = i + rel;
        let te = find_tag_end(body, start);
        let tag = &body[start..te];
        if tag_name(tag) == "table:table-row" && !tag.starts_with("</") {
            if tag.trim_end().ends_with("/>") {
                if row_index == row {
                    return Ok(body.to_string());
                }
                row_index += 1;
                i = te;
                continue;
            }
            let close = body[te..]
                .find("</table:table-row>")
                .ok_or_else(|| "列格式異常".to_string())?
                + te;
            let block_end = close + "</table:table-row>".len();
            if row_index == row {
                break (te, close);
            }
            row_index += attr(tag, "table:number-rows-repeated")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1);
            i = block_end;
            continue;
        }
        i = te;
    };

    let row_inner = &body[row_start..row_end];
    let mut col_index = 0usize;
    let mut j = 0usize;
    while let Some(rel) = row_inner[j..].find('<') {
        let s = j + rel;
        let te = find_tag_end(row_inner, s);
        let tag = &row_inner[s..te];
        if tag_name(tag) == "table:table-cell" && !tag.starts_with("</") {
            let rep = attr(tag, "table:number-columns-repeated")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1);
            let self_closing = tag.trim_end().ends_with("/>");
            let cell_end = if self_closing {
                te
            } else {
                row_inner[te..]
                    .find("</table:table-cell>")
                    .map(|r| te + r + "</table:table-cell>".len())
                    .ok_or_else(|| "儲存格格式異常".to_string())?
            };
            if rep > 1 && col >= col_index && col < col_index + rep {
                let k = col - col_index;
                // inner 不含收尾標籤，否則每份拷貝都會多一組 </table:table-cell>
                let inner_end = if self_closing {
                    te
                } else {
                    cell_end - "</table:table-cell>".len()
                };
                let inner = &row_inner[te..inner_end];
                let parts = [(k, false), (1, true), (rep - k - 1, false)];
                let mut repl = String::with_capacity(inner.len() * 3 + tag.len() * 3);
                for (n, is_target) in parts {
                    if n == 0 {
                        continue;
                    }
                    repl.push_str(&set_repeat(
                        tag,
                        "table:number-columns-repeated",
                        if is_target { 1 } else { n },
                    ));
                    if self_closing {
                        // 自閉合標籤已含 `/`，不會有內文
                        continue;
                    }
                    repl.push_str(inner);
                    repl.push_str("</table:table-cell>");
                }
                let abs_start = row_start + s;
                let abs_end = row_start + cell_end;
                let mut out = String::with_capacity(body.len() + repl.len());
                out.push_str(&body[..abs_start]);
                out.push_str(&repl);
                out.push_str(&body[abs_end..]);
                return Ok(out);
            }
            col_index += rep;
            j = cell_end;
            continue;
        }
        j = te;
    }
    Ok(body.to_string())
}

/// 第 `row` 列、第 `col` 欄的儲存格範圍。
///
/// 呼叫前必須先以 `split_row_block` / `split_cell_block` 把目標所在的重複
/// 區塊拆開，這裡才能假設目標列與目標欄都是獨立節點。
fn cell_span(body: &str, row: usize, col: usize) -> Result<(usize, usize), String> {
    let mut row_index = 0usize;
    let mut i = 0usize;
    while let Some(rel) = body[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(body, start);
        let tag = &body[start..tag_end];
        let name = tag_name(tag);

        if name == "table:table-row" && !tag.starts_with("</") {
            let rows_repeated = attr(tag, "table:number-rows-repeated")
                .and_then(|v| v.parse::<usize>().ok())
                .unwrap_or(1);
            if tag.trim_end().ends_with("/>") {
                if row_index == row {
                    return Err("目標是空白列，請改在 XLSX 或支援的檔案上編輯".into());
                }
                row_index += rows_repeated;
                i = tag_end;
                continue;
            }

            if row_index == row {
                // 在這一列裡找第 col 個儲存格
                let close = body[tag_end..]
                    .find("</table:table-row>")
                    .ok_or_else(|| "列格式異常".to_string())?
                    + tag_end;
                let mut col_index = 0usize;
                let mut j = tag_end;
                while let Some(rel2) = body[j..close].find('<') {
                    let s2 = j + rel2;
                    let te2 = find_tag_end(body, s2);
                    let t2 = &body[s2..te2];
                    if tag_name(t2) == "table:table-cell" && !t2.starts_with("</") {
                        let cols_repeated = attr(t2, "table:number-columns-repeated")
                            .and_then(|v| v.parse::<usize>().ok())
                            .unwrap_or(1);
                        let end = if t2.trim_end().ends_with("/>") {
                            te2
                        } else {
                            body[te2..]
                                .find("</table:table-cell>")
                                .map(|r| te2 + r + "</table:table-cell>".len())
                                .ok_or_else(|| "儲存格格式異常".to_string())?
                        };
                        if col >= col_index && col < col_index + cols_repeated {
                            if cols_repeated > 1 {
                                return Err("這個工作表有重複的欄，暫不支援編輯".into());
                            }
                            return Ok((s2, end));
                        }
                        col_index += cols_repeated;
                        j = end;
                        continue;
                    }
                    j = te2;
                }
                return Err(format!("第 {} 列沒有第 {} 欄", row + 1, col + 1));
            }

            row_index += rows_repeated;
            i = tag_end
                + body[tag_end..]
                    .find("</table:table-row>")
                    .map(|r| r + "</table:table-row>".len())
                    .unwrap_or(0);
            continue;
        }
        i = tag_end;
    }
    Err(format!("找不到第 {} 列", row + 1))
}

/// 設定 ODS 儲存格的值（row / col 由 0 起算）。
pub fn ods_replace_cell(
    bytes: &[u8],
    sheet_name: &str,
    row: usize,
    col: usize,
    value: &str,
) -> Result<Vec<u8>, String> {
    let xml = read_entry(bytes, CONTENT_XML)?;
    let (body_start, body_end) = sheet_span(&xml, sheet_name)
        .ok_or_else(|| format!("找不到工作表「{sheet_name}」"))?;
    let body = &xml[body_start..body_end];

    // 目標若落在重複的列/欄區塊內，先把該區塊拆成獨立節點再定位
    let with_row = split_row_block(body, row)?;
    let expanded = split_cell_block(&with_row, row, col)?;
    let body = expanded.as_str();
    let (start, end) = cell_span(body, row, col)?;

    // 保留原本的儲存格樣式
    let original = &body[start..end];
    let style = attr(original.split('>').next().unwrap_or(""), "table:style-name")
        .map(|s| format!(" table:style-name=\"{s}\""))
        .unwrap_or_default();

    let trimmed = value.trim();
    let is_number = trimmed.parse::<f64>().is_ok();
    let new_cell = if trimmed.is_empty() {
        format!("<table:table-cell{style}/>")
    } else if is_number {
        format!(
            "<table:table-cell{style} office:value-type=\"float\" office:value=\"{trimmed}\"><text:p>{trimmed}</text:p></table:table-cell>"
        )
    } else {
        format!(
            "<table:table-cell{style} office:value-type=\"string\"><text:p>{}</text:p></table:table-cell>",
            escape_xml(value)
        )
    };

    let mut updated = String::with_capacity(xml.len() + new_cell.len());
    updated.push_str(&xml[..body_start]);
    updated.push_str(&body[..start]);
    updated.push_str(&new_cell);
    updated.push_str(&body[end..]);
    updated.push_str(&xml[body_end..]);
    rebuild_zip(bytes, &updated)
}

// ---------- WASM ----------

#[wasm_bindgen]
pub fn odf_kind(bytes: &[u8]) -> String {
    match kind(bytes) {
        OdfKind::Text => "text",
        OdfKind::Spreadsheet => "spreadsheet",
        OdfKind::Presentation => "presentation",
        OdfKind::Unknown => "unknown",
    }
    .to_string()
}

#[wasm_bindgen]
pub fn odt_paragraphs_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = odt_paragraphs(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn odt_images_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = odt_images(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn ods_sheets_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = ods_sheets(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn odp_slides_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = odp_slides(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub fn odt_replace_paragraph_js(
    bytes: &[u8],
    index: u32,
    text: &str,
) -> Result<Vec<u8>, JsValue> {
    odt_replace_paragraph(bytes, index, text).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn odp_replace_text_js(
    bytes: &[u8],
    slide: u32,
    text_index: u32,
    text: &str,
) -> Result<Vec<u8>, JsValue> {
    odp_replace_text(bytes, slide, text_index, text).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn ods_replace_cell_js(
    bytes: &[u8],
    sheet: &str,
    row: u32,
    col: u32,
    value: &str,
) -> Result<Vec<u8>, JsValue> {
    ods_replace_cell(bytes, sheet, row as usize, col as usize, value)
        .map_err(|e| JsValue::from_str(&e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    /// 建一個最小可用的 ODF 檔（mimetype 需為第一個且不壓縮）
    fn build_odf(mimetype: &str, content: &str) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            zip.start_file(
                "mimetype",
                SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
            )
            .unwrap();
            zip.write_all(mimetype.as_bytes()).unwrap();
            zip.start_file(
                "content.xml",
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
            )
            .unwrap();
            zip.write_all(content.as_bytes()).unwrap();
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    /// 建一個含 `Pictures/` 內嵌圖片的 ODT（供圖片測試用）
    fn build_odt_with_images(
        mimetype: &str,
        content: &str,
        pictures: &[(&str, &[u8])],
    ) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            zip.start_file(
                "mimetype",
                SimpleFileOptions::default().compression_method(CompressionMethod::Stored),
            )
            .unwrap();
            zip.write_all(mimetype.as_bytes()).unwrap();
            zip.start_file(
                "content.xml",
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
            )
            .unwrap();
            zip.write_all(content.as_bytes()).unwrap();
            for (name, data) in pictures {
                zip.start_file(
                    *name,
                    SimpleFileOptions::default().compression_method(CompressionMethod::Deflated),
                )
                .unwrap();
                zip.write_all(data).unwrap();
            }
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    const ODT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3">
 <office:body><office:text>
  <text:h text:outline-level="1">DocReader ODT 測試</text:h>
  <text:p>第一段：這是 ODT 的內容。</text:p>
  <text:p>第二段含 <text:span>粗體</text:span> 與 &amp; &lt; &gt; 符號。</text:p>
  <text:list>
   <text:list-item><text:p>清單一</text:p></text:list-item>
   <text:list-item><text:p>清單二</text:p></text:list-item>
  </text:list>
 </office:text></office:body>
</office:document-content>"#;

    const ODS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3">
 <office:body><office:spreadsheet>
  <table:table table:name="工作表1">
   <table:table-row>
    <table:table-cell office:value-type="string"><text:p>格式</text:p></table:table-cell>
    <table:table-cell office:value-type="string"><text:p>引擎</text:p></table:table-cell>
   </table:table-row>
   <table:table-row>
    <table:table-cell office:value-type="string"><text:p>ODT</text:p></table:table-cell>
    <table:table-cell office:value-type="float" office:value="42"/>
   </table:table-row>
  </table:table>
 </office:spreadsheet></office:body>
</office:document-content>"#;

    /// 含重複列與重複欄的 ODS：用來驗證在重複區塊內編輯
    const ODS_REPEAT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3">
 <office:body><office:spreadsheet>
  <table:table table:name="工作表1">
   <table:table-row>
    <table:table-cell office:value-type="string"><text:p>標題</text:p></table:table-cell>
    <table:table-cell office:value-type="string"><text:p>A</text:p></table:table-cell>
    <table:table-cell office:value-type="string"><text:p>B</text:p></table:table-cell>
   </table:table-row>
   <table:table-row table:number-rows-repeated="3">
    <table:table-cell office:value-type="string"><text:p>列</text:p></table:table-cell>
    <table:table-cell table:number-columns-repeated="2" office:value-type="string"><text:p>格</text:p></table:table-cell>
   </table:table-row>
  </table:table>
 </office:spreadsheet></office:body>
</office:document-content>"#;

    const ODP: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.3">
 <office:body><office:presentation>
  <draw:page draw:name="投影片 1">
   <draw:frame><draw:text-box>
    <text:p>封面：DocReader ODP</text:p>
    <text:p>副標題</text:p>
   </draw:text-box></draw:frame>
  </draw:page>
  <draw:page draw:name="投影片 2">
   <draw:frame><draw:text-box><text:p>第二頁內容</text:p></draw:text-box></draw:frame>
  </draw:page>
 </office:presentation></office:body>
</office:document-content>"#;

    #[test]
    fn detects_kind_from_mimetype() {
        assert_eq!(
            kind(&build_odf("application/vnd.oasis.opendocument.text", ODT)),
            OdfKind::Text
        );
        assert_eq!(
            kind(&build_odf(
                "application/vnd.oasis.opendocument.spreadsheet",
                ODS
            )),
            OdfKind::Spreadsheet
        );
        assert_eq!(
            kind(&build_odf(
                "application/vnd.oasis.opendocument.presentation",
                ODP
            )),
            OdfKind::Presentation
        );
    }

    #[test]
    fn reads_odt_paragraphs() {
        let paras = odt_paragraphs(&build_odf("application/vnd.oasis.opendocument.text", ODT))
            .unwrap();
        assert_eq!(paras.len(), 5, "應有 5 段：{:?}", paras);
        assert_eq!(paras[0].text, "DocReader ODT 測試");
        assert_eq!(paras[0].level, 1);
        assert_eq!(paras[1].text, "第一段：這是 ODT 的內容。");
        assert!(paras[2].text.contains("粗體"));
        assert!(paras[2].text.contains("& < >"));
        assert_eq!(paras[3].text, "清單一");
    }

    #[test]
    fn reads_ods_sheets() {
        let sheets = ods_sheets(&build_odf(
            "application/vnd.oasis.opendocument.spreadsheet",
            ODS,
        ))
        .unwrap();
        assert_eq!(sheets.len(), 1);
        assert_eq!(sheets[0].name, "工作表1");
        assert_eq!(sheets[0].rows.len(), 2);
        assert_eq!(sheets[0].rows[0][0].text, "格式");
        assert_eq!(sheets[0].rows[1][0].text, "ODT");
        assert_eq!(sheets[0].rows[1][1].text, "42");
        assert_eq!(sheets[0].rows[1][1].value_type, "float");
    }

    #[test]
    fn reads_odp_slides() {
        let slides = odp_slides(&build_odf(
            "application/vnd.oasis.opendocument.presentation",
            ODP,
        ))
        .unwrap();
        assert_eq!(slides.len(), 2);
        assert_eq!(slides[0].name, "投影片 1");
        assert_eq!(slides[0].texts.len(), 2);
        assert_eq!(slides[0].texts[0], "封面：DocReader ODP");
        assert_eq!(slides[1].texts[0], "第二頁內容");
    }

    #[test]
    fn rejects_non_zip() {
        assert!(odt_paragraphs(b"not a zip").is_err());
    }

    #[test]
    fn odt_images_from_draw_image() {
        let png: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02];
        let content = r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
 xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
 xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3">
 <office:body><office:text>
  <text:p>第一段</text:p>
  <text:p>第二段<draw:frame><draw:image xlink:href="./Pictures/pic.png"/></draw:frame></text:p>
 </office:text></office:body>
</office:document-content>"#;
        let bytes = build_odt_with_images(
            "application/vnd.oasis.opendocument.text",
            content,
            &[("Pictures/pic.png", png)],
        );
        let imgs = odt_images(&bytes).unwrap();
        assert_eq!(imgs.len(), 1, "應找到 1 張圖片：{:?}", imgs);
        assert_eq!(imgs[0].paragraph, 1, "圖片應落在第 2 段（索引 1）");
        assert_eq!(imgs[0].mime, "image/png");

        use base64::Engine as _;
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(&imgs[0].data)
            .unwrap();
        assert_eq!(decoded, png, "base64 解回應與原始 bytes 相同");
    }

    #[test]
    fn odt_images_emf_mime() {
        let emf: &[u8] = &[1, 2, 3, 4];
        let content = r#"<?xml version="1.0" encoding="UTF-8"?>
<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
 xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"
 xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3">
 <office:body><office:text>
  <text:p><draw:image xlink:href="./Pictures/pic.emf"/></text:p>
 </office:text></office:body>
</office:document-content>"#;
        let bytes = build_odt_with_images(
            "application/vnd.oasis.opendocument.text",
            content,
            &[("Pictures/pic.emf", emf)],
        );
        let imgs = odt_images(&bytes).unwrap();
        assert_eq!(imgs.len(), 1);
        assert_eq!(imgs[0].mime, "image/x-emf");
    }

    #[test]
    fn replaces_only_target_paragraph() {
        let src = build_odf("application/vnd.oasis.opendocument.text", ODT);
        let before = odt_paragraphs(&src).unwrap();
        let updated = odt_replace_paragraph(&src, 1, "替換後的第二段 & < >").unwrap();
        let after = odt_paragraphs(&updated).unwrap();

        assert_eq!(before.len(), after.len(), "段落數不應改變");
        assert_eq!(after[1].text, "替換後的第二段 & < >");
        for (i, p) in before.iter().enumerate() {
            if i == 1 {
                continue;
            }
            assert_eq!(p.text, after[i].text, "第 {i} 段被意外修改");
        }
    }

    #[test]
    fn keeps_mimetype_stored() {
        let src = build_odf("application/vnd.oasis.opendocument.text", ODT);
        let updated = odt_replace_paragraph(&src, 0, "x").unwrap();
        let mut archive = ZipArchive::new(Cursor::new(updated.as_slice())).unwrap();
        let first = archive.by_index(0).unwrap();
        assert_eq!(first.name(), "mimetype");
        assert_eq!(first.compression(), zip::CompressionMethod::Stored);
    }

    #[test]
    fn out_of_range_paragraph_errors() {
        let src = build_odf("application/vnd.oasis.opendocument.text", ODT);
        assert!(odt_replace_paragraph(&src, 99, "x").is_err());
    }

    #[test]
    fn replaces_slide_text_only() {
        let src = build_odf("application/vnd.oasis.opendocument.presentation", ODP);
        let updated = odp_replace_text(&src, 0, 1, "新的副標題").unwrap();
        let slides = odp_slides(&updated).unwrap();
        assert_eq!(slides[0].texts[0], "封面：DocReader ODP");
        assert_eq!(slides[0].texts[1], "新的副標題");
        assert_eq!(slides[1].texts[0], "第二頁內容");
    }

    #[test]
    fn replaces_ods_cell_only() {
        let src = build_odf("application/vnd.oasis.opendocument.spreadsheet", ODS);
        let updated = ods_replace_cell(&src, "工作表1", 1, 1, "999").unwrap();
        let sheets = ods_sheets(&updated).unwrap();
        assert_eq!(sheets[0].rows[0][0].text, "格式");
        assert_eq!(sheets[0].rows[1][0].text, "ODT");
        assert_eq!(sheets[0].rows[1][1].text, "999");
        assert_eq!(sheets[0].rows[1][1].value_type, "float");
    }

    #[test]
    fn replaces_ods_cell_inside_repeated_blocks() {
        let src = build_odf("application/vnd.oasis.opendocument.spreadsheet", ODS_REPEAT);
        // 第 3 列（0 起算 2）在重複列區塊內，第 3 欄（0 起算 2）在重複欄區塊內
        let updated = ods_replace_cell(&src, "工作表1", 2, 2, "改過").unwrap();
        let sheets = ods_sheets(&updated).unwrap();
        let rows = &sheets[0].rows;
        assert_eq!(rows.len(), 4, "重複列拆開後總列數應不變");
        assert_eq!(rows[2][2].text, "改過");
        assert_eq!(rows[1][2].text, "格", "同欄其他列不應被改");
        assert_eq!(rows[3][2].text, "格", "後面的列不應被改");
        assert_eq!(rows[2][1].text, "格", "同列其他欄不應被改");
        assert_eq!(rows[0][1].text, "A");

        // XML 結構必須仍然平衡（曾因 inner 含收尾標籤而多出 </table:table-cell>）
        let mut archive = ZipArchive::new(Cursor::new(updated.as_slice())).unwrap();
        let mut content = String::new();
        archive
            .by_name("content.xml")
            .unwrap()
            .read_to_string(&mut content)
            .unwrap();
        let opens = content.matches("<table:table-cell").count();
        let closes = content.matches("</table:table-cell>").count();
        assert_eq!(opens, closes, "儲存格開合標籤數量不一致：{content}");
        let rows_open = content.matches("<table:table-row").count();
        let rows_close = content.matches("</table:table-row>").count();
        assert_eq!(rows_open, rows_close, "列開合標籤數量不一致：{content}");
    }

    #[test]
    fn ods_cell_text_and_empty() {
        let src = build_odf("application/vnd.oasis.opendocument.spreadsheet", ODS);
        let updated = ods_replace_cell(&src, "工作表1", 0, 0, "新標題 & <x>").unwrap();
        let sheets = ods_sheets(&updated).unwrap();
        assert_eq!(sheets[0].rows[0][0].text, "新標題 & <x>");
        assert_eq!(sheets[0].rows[0][1].text, "引擎");

        let cleared = ods_replace_cell(&updated, "工作表1", 0, 1, "").unwrap();
        let sheets2 = ods_sheets(&cleared).unwrap();
        assert_eq!(sheets2[0].rows[0][1].text, "");
    }
}
