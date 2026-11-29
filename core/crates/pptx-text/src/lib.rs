//! PPTX 投影片文字讀取與就地替換。
//!
//! 只處理 `ppt/slides/slideN.xml` 裡的 `<a:t>` 節點：
//! - 讀取：每張投影片的文字片段（`<a:t>` 依序串接）
//! - 替換：把指定投影片的第 N 個 `<a:t>` 內容換掉，其他節點（版面、圖片、
//!   動畫、母片）完全不動
//!
//! 不處理：新增／刪除文字框、頁面重排、表格內的 `<a:t>`（其實也在同一份 XML，
//! 因此同樣會被列出與替換，只是沒有區分結構）。

use serde::Serialize;
use std::io::{Cursor, Read, Write};
use wasm_bindgen::prelude::*;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

#[derive(Debug, Clone, Serialize)]
pub struct Slide {
    pub index: u32,
    /// 對應的 zip 成員名稱，例如 `ppt/slides/slide1.xml`
    pub path: String,
    pub texts: Vec<String>,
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

fn tag_name(tag: &str) -> &str {
    let body = tag.trim_start_matches('<').trim_start_matches('/');
    let end = body
        .find(|c: char| c.is_whitespace() || c == '>' || c == '/')
        .unwrap_or(body.len());
    &body[..end]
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

/// 取出所有 `<a:t>` 的文字（依文件順序）。
fn extract_texts(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(xml, start);
        let tag = &xml[start..tag_end];
        let name = tag_name(tag);
        if name == "a:t" && !tag.trim_end().ends_with("/>") {
            if let Some(close_rel) = xml[tag_end..].find("</a:t>") {
                let close = tag_end + close_rel;
                out.push(unescape(&xml[tag_end..close]));
                i = close + "</a:t>".len();
                continue;
            }
        }
        i = tag_end;
    }
    out
}

fn replace_nth_text(xml: &str, index: u32, value: &str) -> Result<String, String> {
    let mut seen = 0u32;
    let mut i = 0usize;
    while let Some(rel) = xml[i..].find('<') {
        let start = i + rel;
        let tag_end = find_tag_end(xml, start);
        let tag = &xml[start..tag_end];
        if tag_name(tag) == "a:t" && !tag.trim_end().ends_with("/>") {
            if let Some(close_rel) = xml[tag_end..].find("</a:t>") {
                let close = tag_end + close_rel;
                if seen == index {
                    let mut out = String::with_capacity(xml.len() + value.len());
                    out.push_str(&xml[..tag_end]);
                    out.push_str(&escape_xml(value));
                    out.push_str(&xml[close..]);
                    return Ok(out);
                }
                seen += 1;
                i = close + "</a:t>".len();
                continue;
            }
        }
        i = tag_end;
    }
    Err(format!("這張投影片沒有第 {index} 段文字"))
}

fn slide_paths(bytes: &[u8]) -> Result<Vec<String>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut paths: Vec<(u32, String)> = Vec::new();
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("讀取 ZIP 成員失敗：{e}"))?;
        let name = entry.name().to_string();
        if let Some(rest) = name.strip_prefix("ppt/slides/slide") {
            if let Some(num) = rest.strip_suffix(".xml").and_then(|n| n.parse::<u32>().ok()) {
                paths.push((num, name));
            }
        }
    }
    paths.sort_by_key(|(n, _)| *n);
    Ok(paths.into_iter().map(|(_, p)| p).collect())
}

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

pub fn slides(bytes: &[u8]) -> Result<Vec<Slide>, String> {
    let paths = slide_paths(bytes)?;
    let mut out = Vec::new();
    for (idx, path) in paths.iter().enumerate() {
        let xml = read_entry(bytes, path)?;
        out.push(Slide {
            index: idx as u32,
            path: path.clone(),
            texts: extract_texts(&xml),
        });
    }
    Ok(out)
}

pub fn replace_text(
    bytes: &[u8],
    slide_index: u32,
    text_index: u32,
    value: &str,
) -> Result<Vec<u8>, String> {
    let paths = slide_paths(bytes)?;
    let path = paths
        .get(slide_index as usize)
        .ok_or_else(|| format!("找不到第 {slide_index} 張投影片"))?
        .clone();
    let xml = read_entry(bytes, &path)?;
    let updated = replace_nth_text(&xml, text_index, value)?;
    rebuild_zip(bytes, &path, &updated)
}

fn rebuild_zip(bytes: &[u8], target: &str, new_content: &str) -> Result<Vec<u8>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut out = Cursor::new(Vec::with_capacity(bytes.len() + new_content.len()));
    {
        let mut writer = ZipWriter::new(&mut out);
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("讀取 ZIP 成員失敗：{e}"))?;
            let name = entry.name().to_string();
            let options =
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            if entry.is_dir() {
                writer
                    .add_directory(name, options)
                    .map_err(|e| format!("寫入目錄失敗：{e}"))?;
                continue;
            }
            writer
                .start_file(name.clone(), options)
                .map_err(|e| format!("建立 ZIP 成員失敗：{e}"))?;
            if name == target {
                writer
                    .write_all(new_content.as_bytes())
                    .map_err(|e| format!("寫入 {target} 失敗：{e}"))?;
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

/// 調整投影片順序。`order` 是新的顯示順序，元素為原本的 0 起算索引。
///
/// 只改 `ppt/presentation.xml` 的 `<p:sldIdLst>` 排列，不動任何投影片內容，
/// 也不改檔名與 rels。
pub fn reorder(bytes: &[u8], order: &[u32]) -> Result<Vec<u8>, String> {
    const PRESENTATION: &str = "ppt/presentation.xml";
    let xml = read_entry(bytes, PRESENTATION)?;

    let list_start = xml
        .find("<p:sldIdLst")
        .ok_or_else(|| "找不到 p:sldIdLst（可能不是有效簡報）".to_string())?;
    let inner_start = find_tag_end(&xml, list_start);
    let inner_end = xml[inner_start..]
        .find("</p:sldIdLst>")
        .ok_or_else(|| "p:sldIdLst 沒有結束標籤".to_string())?
        + inner_start;

    let inner = &xml[inner_start..inner_end];
    let mut items: Vec<String> = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = inner[i..].find("<p:sldId") {
        let s = i + rel;
        let e = find_tag_end(inner, s);
        items.push(inner[s..e].to_string());
        i = e;
    }

    if items.len() != order.len() {
        return Err(format!(
            "順序長度不符（投影片 {} 張，收到 {} 個順序）",
            items.len(),
            order.len()
        ));
    }

    let mut new_inner = String::with_capacity(inner.len());
    let mut seen = vec![false; items.len()];
    for &idx in order {
        let n = idx as usize;
        if n >= items.len() || seen[n] {
            return Err("順序內容不合法（索引重複或超出範圍）".into());
        }
        seen[n] = true;
        new_inner.push_str(&items[n]);
    }

    let mut updated = String::with_capacity(xml.len() + new_inner.len());
    updated.push_str(&xml[..inner_start]);
    updated.push_str(&new_inner);
    updated.push_str(&xml[inner_end..]);

    rebuild_zip(bytes, PRESENTATION, &updated)
}

// ---------- WASM ----------

#[wasm_bindgen]
pub fn pptx_slides(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let list = slides(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&list).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn pptx_replace_text(
    bytes: &[u8],
    slide: u32,
    text_index: u32,
    value: &str,
) -> Result<Vec<u8>, JsValue> {
    replace_text(bytes, slide, text_index, value).map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub fn pptx_reorder_js(bytes: &[u8], order: Vec<u32>) -> Result<Vec<u8>, JsValue> {
    reorder(bytes, &order).map_err(|e| JsValue::from_str(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_pptx(slides: &[&str]) -> Vec<u8> {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            let opts =
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            for (i, xml) in slides.iter().enumerate() {
                zip.start_file(format!("ppt/slides/slide{}.xml", i + 1), opts)
                    .unwrap();
                zip.write_all(xml.as_bytes()).unwrap();
            }
            zip.start_file("[Content_Types].xml", opts).unwrap();
            zip.write_all(b"<Types/>").unwrap();
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    const S1: &str = r#"<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree>
      <p:sp><p:txBody><a:p><a:r><a:t>封面標題</a:t></a:r></a:p>
      <a:p><a:r><a:t>副標題 &amp; 說明</a:t></a:r></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld></p:sld>"#;

    const S2: &str = r#"<p:sld xmlns:a="a" xmlns:p="p"><p:cSld><p:spTree>
      <p:sp><p:txBody><a:p><a:r><a:t>第二頁</a:t></a:r></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld></p:sld>"#;

    #[test]
    fn lists_slides_and_texts() {
        let bytes = build_pptx(&[S1, S2]);
        let list = slides(&bytes).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].texts, vec!["封面標題", "副標題 & 說明"]);
        assert_eq!(list[1].texts, vec!["第二頁"]);
    }

    #[test]
    fn replaces_only_target_text() {
        let bytes = build_pptx(&[S1, S2]);
        let updated = replace_text(&bytes, 0, 1, "新的副標 <x> & y").unwrap();
        let list = slides(&updated).unwrap();
        assert_eq!(list[0].texts[0], "封面標題");
        assert_eq!(list[0].texts[1], "新的副標 <x> & y");
        assert_eq!(list[1].texts[0], "第二頁");
    }

    #[test]
    fn out_of_range_errors() {
        let bytes = build_pptx(&[S1]);
        assert!(replace_text(&bytes, 5, 0, "x").is_err());
        assert!(replace_text(&bytes, 0, 5, "x").is_err());
    }

    fn build_presentation(ids: &[u32]) -> Vec<u8> {
        let list: String = ids
            .iter()
            .enumerate()
            .map(|(i, _)| format!("<p:sldId id=\"{}\" r:id=\"rId{}\"/>", 256 + i, i + 2))
            .collect();
        let xml = format!(
            r#"<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst>{list}</p:sldIdLst><p:sldSz cx="1" cy="1"/></p:presentation>"#
        );
        let mut buf = Cursor::new(Vec::new());
        {
            let mut zip = ZipWriter::new(&mut buf);
            let opts =
                SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            zip.start_file("ppt/presentation.xml", opts).unwrap();
            zip.write_all(xml.as_bytes()).unwrap();
            zip.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn reorders_slide_list() {
        let bytes = build_presentation(&[0, 1, 2]);
        let updated = reorder(&bytes, &[2, 0, 1]).unwrap();
        let xml = read_entry(&updated, "ppt/presentation.xml").unwrap();
        let order: Vec<String> = ["rId2", "rId3", "rId4"]
            .iter()
            .map(|id| {
                let pos = xml.find(id).unwrap();
                xml[..pos].len().to_string()
            })
            .collect();
        let positions: Vec<usize> = order.iter().map(|p| p.parse().unwrap()).collect();
        // 新順序：rId4, rId2, rId3
        assert!(positions[2] < positions[0], "rId4 應在最前：{xml}");
        assert!(positions[0] < positions[1], "rId2 應在 rId3 前：{xml}");
    }

    #[test]
    fn rejects_bad_order() {
        let bytes = build_presentation(&[0, 1]);
        assert!(reorder(&bytes, &[0, 0]).is_err(), "重複索引應被拒絕");
        assert!(reorder(&bytes, &[0, 1, 2]).is_err(), "長度不符應被拒絕");
        assert!(reorder(&bytes, &[5, 0]).is_err(), "超出範圍應被拒絕");
    }
}
