//! DOCX 段落文字讀取與就地替換。
//!
//! 設計原則（對應規格書「不破壞原檔」）：
//! - 只讀寫 `word/document.xml`，其餘 zip 成員內容原封不動
//! - 替換時只改「目標段落」的內容，`w:pPr`（段落樣式）與第一個
//!   `w:r` 的 `w:rPr`（字元樣式）會保留，其餘段落一個字元都不動
//!
//! 不做的事：不解析樣式、不重排版面、不支援表格內段落之外的結構編輯。
//! 表格內的段落（`w:tbl` 裡的 `w:p`）在掃描時會被視為一般段落，這是刻意的，
//! 最小驗證階段先只處理最常見的本文段落。

use serde::Serialize;
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};
use wasm_bindgen::prelude::*;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const DOCUMENT_XML: &str = "word/document.xml";

#[derive(Debug, Clone, Serialize)]
pub struct Paragraph {
    /// 第幾段（0 起算，依 document.xml 出現順序）
    pub index: u32,
    /// 段落純文字（<w:t> 串接，<w:tab/> → \t，<w:br/> → \n）
    pub text: String,
}

// ---------- XML 小工具 ----------

fn tag_name(tag: &str) -> &str {
    let body = tag.trim_start_matches('<').trim_start_matches('/');
    let end = body
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .unwrap_or(body.len());
    &body[..end]
}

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

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(idx) = rest.find('&') {
        out.push_str(&rest[..idx]);
        let tail = &rest[idx..];
        let (replacement, consumed) = if tail.starts_with("&amp;") {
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
        out.push_str(replacement);
        rest = &tail[consumed..];
    }
    out.push_str(rest);
    out
}

fn escape(s: &str) -> String {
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

/// 找出所有「最外層」`w:p` 的內容範圍（inner start, inner end）。
///
/// 巢狀的 `w:p`（例如文字方塊內）會算進外層段落，不會各別回傳。
fn paragraph_spans(xml: &str) -> Vec<(usize, usize)> {
    let mut spans = Vec::new();
    let mut i = 0usize;
    let mut depth = 0usize;
    let mut inner_start = 0usize;

    while i < xml.len() {
        if let Some(rel) = xml[i..].find('<') {
            let start = i + rel;
            let tag_end = find_tag_end(xml, start);
            let tag = &xml[start..tag_end];
            let name = tag_name(tag);
            let closing = tag.starts_with("</");
            let self_closing = tag.trim_end().ends_with("/>");

            if !closing && name == "w:p" {
                if self_closing {
                    if depth == 0 {
                        spans.push((tag_end, tag_end));
                    }
                } else {
                    if depth == 0 {
                        inner_start = tag_end;
                    }
                    depth += 1;
                }
            } else if closing && name == "w:p" {
                if depth == 1 {
                    spans.push((inner_start, start));
                }
                if depth > 0 {
                    depth -= 1;
                }
            }
            i = tag_end;
        } else {
            break;
        }
    }
    spans
}

fn paragraph_text(inner: &str) -> String {
    let mut out = String::new();
    let mut i = 0usize;
    while let Some(rel) = inner[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(inner, start);
        let tag = &inner[start..tag_end];
        let name = tag_name(tag);

        if name == "w:t" {
            if let Some(close_rel) = inner[tag_end..].find("</w:t>") {
                let close = tag_end + close_rel;
                out.push_str(&unescape(&inner[tag_end..close]));
                i = close + "</w:t>".len();
                continue;
            }
        } else if name == "w:tab" {
            out.push('\t');
        } else if name == "w:br" || name == "w:cr" {
            out.push('\n');
        }
        i = tag_end;
    }
    out
}

/// 取出第一個 `w:pPr` 區塊（含標籤），沒有就回傳 None。
fn first_ppr(inner: &str) -> Option<String> {
    let start = inner.find("<w:pPr")?;
    let tag_end = find_tag_end(inner, start);
    if inner[start..tag_end].trim_end().ends_with("/>") {
        return Some(inner[start..tag_end].to_string());
    }
    let close = inner[tag_end..].find("</w:pPr>")? + tag_end + "</w:pPr>".len();
    Some(inner[start..close].to_string())
}

/// 取出第一個 `w:r` 內的 `w:rPr` 區塊（含標籤），沒有就回傳 None。
///
/// 注意：`w:rPr` 必須是該 run 的第一個子元素；若中間已經出現 `<w:t>`
/// 或其他元素，代表這個 run 沒有字元樣式，不能借用後面 run 的 `w:rPr`。
fn first_rpr(inner: &str) -> Option<String> {
    let run_start = inner.find("<w:r>").or_else(|| inner.find("<w:r "))?;
    let run_tag_end = find_tag_end(inner, run_start);
    let rest = &inner[run_tag_end..];
    let rpr_rel = rest.find("<w:rPr")?;
    if !rest[..rpr_rel].trim().is_empty() {
        return None;
    }
    let rpr_start = run_tag_end;
    let rpr_tag_end = find_tag_end(inner, rpr_start);
    if inner[rpr_start..rpr_tag_end].trim_end().ends_with("/>") {
        return Some(inner[rpr_start..rpr_tag_end].to_string());
    }
    let close = inner[rpr_tag_end..].find("</w:rPr>")? + rpr_tag_end + "</w:rPr>".len();
    Some(inner[rpr_start..close].to_string())
}

// ---------- 對外 API ----------

/// 讀取 document.xml 並列出段落。
pub fn paragraphs(docx: &[u8]) -> Result<Vec<Paragraph>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(docx)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut xml = String::new();
    archive
        .by_name(DOCUMENT_XML)
        .map_err(|_| format!("找不到 {DOCUMENT_XML}（可能不是 .docx）"))?
        .read_to_string(&mut xml)
        .map_err(|e| format!("讀取 {DOCUMENT_XML} 失敗：{e}"))?;

    Ok(paragraph_spans(&xml)
        .into_iter()
        .enumerate()
        .map(|(i, (s, e))| Paragraph {
            index: i as u32,
            text: paragraph_text(&xml[s..e]),
        })
        .collect())
}

/// 把第 `index` 段的文字換成 `text`，回傳新的 docx bytes。
pub fn replace_paragraph(docx: &[u8], index: u32, text: &str) -> Result<Vec<u8>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(docx)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut xml = String::new();
    archive
        .by_name(DOCUMENT_XML)
        .map_err(|_| format!("找不到 {DOCUMENT_XML}"))?
        .read_to_string(&mut xml)
        .map_err(|e| format!("讀取 {DOCUMENT_XML} 失敗：{e}"))?;

    let spans = paragraph_spans(&xml);
    let (start, end) = *spans
        .get(index as usize)
        .ok_or_else(|| format!("段落索引 {index} 超出範圍（共 {} 段）", spans.len()))?;

    let inner = &xml[start..end];
    let ppr = first_ppr(inner);
    let rpr = first_rpr(inner);

    // 新內容：保留段落樣式 + 第一個 run 的字元樣式，其餘重建
    let mut new_inner = String::new();
    if let Some(p) = ppr {
        new_inner.push_str(&p);
    }
    new_inner.push_str("<w:r>");
    if let Some(r) = rpr {
        new_inner.push_str(&r);
    }
    new_inner.push_str(&format!(
        "<w:t xml:space=\"preserve\">{}</w:t></w:r>",
        escape(text)
    ));

    let mut updated = String::with_capacity(xml.len() + new_inner.len());
    updated.push_str(&xml[..start]);
    updated.push_str(&new_inner);
    updated.push_str(&xml[end..]);

    rebuild_zip(docx, &updated)
}

/// 重建 ZIP：除了 document.xml 換成新內容，其餘成員內容原封不動（重新壓縮）。
fn rebuild_zip(docx: &[u8], document_xml: &str) -> Result<Vec<u8>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(docx)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut out = Cursor::new(Vec::with_capacity(docx.len() + document_xml.len()));

    {
        let mut writer = ZipWriter::new(&mut out);
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("讀取 ZIP 成員失敗：{e}"))?;
            let name = entry.name().to_string();
            let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

            if entry.is_dir() {
                writer
                    .add_directory(name, options)
                    .map_err(|e| format!("寫入目錄失敗：{e}"))?;
                continue;
            }

            writer
                .start_file(name.clone(), options)
                .map_err(|e| format!("建立 ZIP 成員失敗：{e}"))?;

            if name == DOCUMENT_XML {
                writer
                    .write_all(document_xml.as_bytes())
                    .map_err(|e| format!("寫入 document.xml 失敗：{e}"))?;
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

// ---------- 內嵌圖片（唯讀顯示用）----------

const RELS_XML: &str = "word/_rels/document.xml.rels";
const MAX_IMAGES: usize = 40;
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct DocxImage {
    /// 圖片出現在第幾段（0 起算）
    pub paragraph: u32,
    pub mime: String,
    /// base64（前端轉成 Blob URL）
    pub data: String,
}

fn attr_value<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let needle = format!("{name}=\"");
    let start = tag.find(&needle)? + needle.len();
    let end = tag[start..].find('"')? + start;
    Some(&tag[start..end])
}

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
    } else if p.ends_with(".emf") || p.ends_with(".wmf") {
        // 瀏覽器不支援 EMF/WMF，前端會顯示占位
        "image/x-emf"
    } else {
        "application/octet-stream"
    }
}

/// 取出 DOCX 內嵌圖片，附上所在的段落索引（唯讀）。
pub fn images(docx: &[u8]) -> Result<Vec<DocxImage>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(docx)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;

    let mut xml = String::new();
    archive
        .by_name(DOCUMENT_XML)
        .map_err(|_| format!("找不到 {DOCUMENT_XML}（可能不是 .docx）"))?
        .read_to_string(&mut xml)
        .map_err(|e| format!("讀取 {DOCUMENT_XML} 失敗：{e}"))?;

    let mut rels = String::new();
    if let Ok(mut f) = archive.by_name(RELS_XML) {
        let _ = f.read_to_string(&mut rels);
    }
    let mut rel_map: HashMap<String, String> = HashMap::new();
    let mut i = 0usize;
    while let Some(rel) = rels[i..].find("<Relationship") {
        let start = i + rel;
        let te = find_tag_end(&rels, start);
        let tag = &rels[start..te];
        if let (Some(id), Some(target)) = (attr_value(tag, "Id"), attr_value(tag, "Target")) {
            rel_map.insert(id.to_string(), target.to_string());
        }
        i = te;
    }

    let spans = paragraph_spans(&xml);
    let mut out = Vec::new();
    'outer: for (idx, (s, e)) in spans.iter().enumerate() {
        let inner = &xml[*s..*e];
        let mut search = 0usize;
        while let Some(pos) = inner[search..].find("r:embed=\"") {
            let start = search + pos + "r:embed=\"".len();
            let Some(rel_end) = inner[start..].find('"') else {
                break;
            };
            let rid = &inner[start..start + rel_end];
            search = start + rel_end + 1;
            let Some(target) = rel_map.get(rid) else {
                continue;
            };

            let mut path = target.trim_start_matches('/').to_string();
            while let Some(rest) = path.strip_prefix("../") {
                path = rest.to_string();
            }
            if !path.starts_with("word/") {
                path = format!("word/{path}");
            }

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
            out.push(DocxImage {
                paragraph: idx as u32,
                mime: image_mime(&path).to_string(),
                data: base64::engine::general_purpose::STANDARD.encode(&buf),
            });
            if out.len() >= MAX_IMAGES {
                break 'outer;
            }
        }
    }
    Ok(out)
}

// ---------- 舊版 Word（.doc，Word 97-2003）唯讀 ----------

fn doc_u16(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}

fn doc_u32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

fn doc_read_stream(cf: &mut cfb::CompoundFile<Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut s = cf.open_stream(name).ok()?;
    let mut buf = Vec::new();
    s.read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn doc_push_char(out: &mut String, c: u32) {
    match c {
        // 段落、換行、分頁
        0x0D | 0x0B | 0x0C => out.push('\n'),
        // 儲存格／列結尾（表格只能以 Tab 表示）
        0x07 => out.push('\t'),
        0x1E => out.push('-'),
        // 其他 C0 控制字元（功能變數、圖片錨點等）一律丟棄
        0x00..=0x1F => {}
        _ => {
            if let Some(ch) = char::from_u32(c) {
                out.push(ch);
            }
        }
    }
}

/// 取出 Word 97-2003（.doc）的純文字。
///
/// 做法：OLE 複合檔 → `WordDocument` 串流 → FIB → piece table（CLX）
/// → 依 CP 範圍讀 UTF-16LE 或 8-bit 片段。
/// 只取文字，不處理圖片、樣式、表格結構（儲存格以 Tab 分隔）。
fn doc_text(doc: &[u8]) -> Result<String, String> {
    let cursor = Cursor::new(doc);
    let mut cf = cfb::CompoundFile::open(cursor).map_err(|e| format!("不是 OLE 檔：{e}"))?;

    let wd = doc_read_stream(&mut cf, "WordDocument").ok_or("找不到 WordDocument 串流")?;
    if wd.len() < 0x40 {
        return Err("WordDocument 串流太小".into());
    }
    let ident = doc_u16(&wd, 0);
    if ident != 0xA5EC {
        return Err(format!(
            "wIdent={ident:#06x}：不是 Word 97-2003 格式（可能是 Word 6/95）"
        ));
    }
    let flags = doc_u16(&wd, 0x0A);
    if flags & 0x0100 != 0 {
        return Err("文件有密碼保護，無法讀取".into());
    }
    let table_name = if flags & 0x0200 != 0 { "1Table" } else { "0Table" };
    let table = doc_read_stream(&mut cf, table_name).ok_or("找不到 table 串流")?;

    // FIB 尾端：FibBase(32) + csw + rgW97 + cslw + rgLw97 + cbRgFcLcb + rgFcLcb
    let csw = doc_u16(&wd, 0x20) as usize;
    let mut p = 0x22 + csw * 2;
    let cslw = doc_u16(&wd, p) as usize;
    p += 2 + cslw * 4;
    let cb_rg = doc_u16(&wd, p) as usize;
    let rg = p + 2;
    let idx = 33usize; // fcClx
    if cb_rg <= idx {
        return Err(format!("FIB 的 rgFcLcb 太小（{cb_rg}）"));
    }
    let fc_clx = doc_u32(&wd, rg + idx * 8) as usize;
    let lcb_clx = doc_u32(&wd, rg + idx * 8 + 4) as usize;
    if fc_clx + lcb_clx > table.len() {
        return Err("CLX 超出 table 串流".into());
    }
    let clx = &table[fc_clx..fc_clx + lcb_clx];

    // CLX：Prc(0x01)… 之後接 Pcdt(0x02)
    let mut i = 0usize;
    let mut plc: Option<&[u8]> = None;
    while i < clx.len() {
        match clx[i] {
            0x01 => {
                if i + 3 > clx.len() {
                    break;
                }
                i += 3 + doc_u16(clx, i + 1) as usize;
            }
            0x02 => {
                if i + 5 > clx.len() {
                    break;
                }
                let lcb = doc_u32(clx, i + 1) as usize;
                if i + 5 + lcb > clx.len() {
                    break;
                }
                plc = Some(&clx[i + 5..i + 5 + lcb]);
                break;
            }
            _ => break,
        }
    }
    let plc = plc.ok_or("找不到 piece table")?;
    if plc.len() < 4 {
        return Err("piece table 太小".into());
    }
    let n = (plc.len() - 4) / 12;
    let cps: Vec<usize> = (0..=n).map(|k| doc_u32(plc, k * 4) as usize).collect();
    let pcd_base = (n + 1) * 4;

    let mut out = String::new();
    for k in 0..n {
        let len_chars = cps[k + 1].saturating_sub(cps[k]);
        if len_chars == 0 {
            continue;
        }
        let pcd = pcd_base + k * 8;
        if pcd + 8 > plc.len() {
            break;
        }
        let fc_raw = doc_u32(plc, pcd + 2);
        let compressed = fc_raw & 0x4000_0000 != 0;
        let fc = (fc_raw & 0x3FFF_FFFF) as usize;

        if compressed {
            let off = fc / 2;
            let end = off + len_chars;
            if end > wd.len() {
                continue;
            }
            for &b in &wd[off..end] {
                doc_push_char(&mut out, b as u32);
            }
        } else {
            let off = fc;
            let end = off + len_chars * 2;
            if end > wd.len() {
                continue;
            }
            let mut j = off;
            while j + 1 < end {
                doc_push_char(&mut out, doc_u16(&wd, j) as u32);
                j += 2;
            }
        }
    }
    Ok(out)
}

/// 讀取舊版 Word（.doc）並切成段落（唯讀）。
pub fn doc_paragraphs(doc: &[u8]) -> Result<Vec<Paragraph>, String> {
    let text = doc_text(doc)?;
    let mut list: Vec<Paragraph> = text
        .split('\n')
        .map(|line| line.trim_end_matches('\r').to_string())
        .map(|text| Paragraph { index: 0, text })
        .collect();
    // 去掉尾端空白段
    while matches!(list.last(), Some(p) if p.text.trim().is_empty()) {
        list.pop();
    }
    for (i, p) in list.iter_mut().enumerate() {
        p.index = i as u32;
    }
    Ok(list)
}

// ---------- WASM ----------

#[wasm_bindgen]
pub fn list_paragraphs(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = paragraphs(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn doc_paragraphs_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = doc_paragraphs(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn docx_images_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = images(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn replace_paragraph_text(
    bytes: &[u8],
    index: u32,
    text: &str,
) -> Result<Vec<u8>, JsValue> {
    replace_paragraph(bytes, index, text).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 由 Word 產生的真實樣本（5 段，含標題、粗體、項目符號）
    const WORD_SAMPLE: &[u8] = include_bytes!("../../../../docs/fixtures/sample.docx");

    #[test]
    fn lists_paragraphs_from_word_file() {
        let list = paragraphs(WORD_SAMPLE).expect("應能解析 Word 產生的 docx");
        assert!(list.len() >= 5, "段落數 {} 少於預期", list.len());
        assert!(list[0].text.contains("DocReader"), "第 1 段：{}", list[0].text);
        assert!(
            list[1].text.contains("BOLD"),
            "第 2 段應含粗體字：{}",
            list[1].text
        );
    }

    #[test]
    fn replaces_only_target_paragraph() {
        let before = paragraphs(WORD_SAMPLE).unwrap();
        let updated = replace_paragraph(WORD_SAMPLE, 1, "替換後的第二段文字").unwrap();
        let after = paragraphs(&updated).unwrap();

        assert_eq!(before.len(), after.len(), "段落數不應改變");
        assert_eq!(after[1].text, "替換後的第二段文字");
        // 其他段落必須完全沒變
        for (i, p) in before.iter().enumerate() {
            if i == 1 {
                continue;
            }
            assert_eq!(p.text, after[i].text, "第 {i} 段被意外修改");
        }
    }

    #[test]
    fn keeps_other_zip_entries_identical() {
        let updated = replace_paragraph(WORD_SAMPLE, 1, "x").unwrap();
        let mut a = ZipArchive::new(Cursor::new(WORD_SAMPLE)).unwrap();
        let mut b = ZipArchive::new(Cursor::new(updated.as_slice())).unwrap();
        assert_eq!(a.len(), b.len(), "ZIP 成員數不應改變");

        for i in 0..a.len() {
            let name = a.by_index(i).unwrap().name().to_string();
            if name == DOCUMENT_XML {
                continue;
            }
            let mut buf_a = Vec::new();
            a.by_index(i).unwrap().read_to_end(&mut buf_a).unwrap();
            let mut buf_b = Vec::new();
            b.by_name(&name).unwrap().read_to_end(&mut buf_b).unwrap();
            assert_eq!(buf_a, buf_b, "{name} 內容被改動");
        }
    }

    #[test]
    fn escapes_special_characters() {
        let updated = replace_paragraph(WORD_SAMPLE, 2, "a < b & c > d \"e\"").unwrap();
        let after = paragraphs(&updated).unwrap();
        assert_eq!(after[2].text, "a < b & c > d \"e\"");
    }

    #[test]
    fn does_not_borrow_later_run_formatting() {
        // 原始第 2 段：第一個 run 無樣式、第二個 run 才是粗體。
        // 替換後的新 run 不應套用粗體。
        let updated = replace_paragraph(WORD_SAMPLE, 1, "plain text").unwrap();
        let xml = zip_entry(&updated, DOCUMENT_XML);
        let paragraphs = regex_like_paragraphs(&xml);
        let target = &paragraphs[1];
        assert!(
            !target.contains("<w:b/>"),
            "替換後不應繼承後面 run 的粗體：{target}"
        );
    }

    #[test]
    fn keeps_ppr_of_target_paragraph() {
        // 第 4 段是項目符號段落，替換後仍應保留 w:pPr（清單樣式）
        let updated = replace_paragraph(WORD_SAMPLE, 3, "new bullet text").unwrap();
        let xml = zip_entry(&updated, DOCUMENT_XML);
        let paragraphs = regex_like_paragraphs(&xml);
        assert!(
            paragraphs[3].contains("<w:pPr>"),
            "段落樣式應被保留：{}",
            paragraphs[3]
        );
    }

    fn zip_entry(docx: &[u8], name: &str) -> String {
        let mut archive = ZipArchive::new(Cursor::new(docx)).unwrap();
        let mut out = String::new();
        archive.by_name(name).unwrap().read_to_string(&mut out).unwrap();
        out
    }

    /// 簡化版：只取最外層 <w:p ...>...</w:p> 的字串（測試用，不處理巢狀）
    fn regex_like_paragraphs(xml: &str) -> Vec<String> {
        let mut out = Vec::new();
        let mut i = 0;
        while let Some(rel) = xml[i..].find("<w:p ") {
            let start = i + rel;
            match xml[start..].find("</w:p>") {
                Some(end_rel) => {
                    let end = start + end_rel + "</w:p>".len();
                    out.push(xml[start..end].to_string());
                    i = end;
                }
                None => break,
            }
        }
        out
    }

    #[test]
    fn out_of_range_index_errors() {
        assert!(replace_paragraph(WORD_SAMPLE, 999, "x").is_err());
    }

    #[test]
    fn rejects_non_zip() {
        assert!(paragraphs(b"not a zip").is_err());
    }
}
