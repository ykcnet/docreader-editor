//! XLSX 讀取與儲存格就地修改。
//!
//! 設計原則（與 DOCX 一致）：
//! - 讀取用 `calamine`（成熟、MIT），取得各工作表的可見字串
//! - 寫入只動「被修改的儲存格」：把那一個 `<c>` 元素換成 inlineStr 或數值，
//!   其餘 XML（樣式、公式、其他工作表）原封不動
//! - 重建 ZIP 時只重新壓縮，成員內容不變
//!
//! 不處理：公式重算（寫入值會覆蓋公式）、圖表、樞紐、條件格式。

use calamine::{open_workbook_from_rs, Data, Reader, Xlsx};
use serde::Serialize;
use std::io::{Cursor, Read, Write};
use wasm_bindgen::prelude::*;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAX_ROWS: usize = 500;
const MAX_COLS: usize = 60;

#[derive(Debug, Clone, Serialize)]
pub struct Cell {
    pub text: String,
    /// "string" / "number" / "bool" / "date" / "empty"
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<Cell>>,
}

fn data_to_cell(d: &Data) -> Cell {
    match d {
        Data::Empty => Cell {
            text: String::new(),
            kind: "empty".into(),
        },
        Data::String(s) => Cell {
            text: s.clone(),
            kind: "string".into(),
        },
        Data::Float(f) => Cell {
            text: format_number(*f),
            kind: "number".into(),
        },
        Data::Int(i) => Cell {
            text: i.to_string(),
            kind: "number".into(),
        },
        Data::Bool(b) => Cell {
            text: if *b { "TRUE" } else { "FALSE" }.into(),
            kind: "bool".into(),
        },
        Data::DateTime(dt) => Cell {
            text: dt.to_string(),
            kind: "date".into(),
        },
        other => Cell {
            text: format!("{other:?}"),
            kind: "other".into(),
        },
    }
}

fn format_number(f: f64) -> String {
    if f.fract() == 0.0 && f.abs() < 1e15 {
        format!("{}", f as i64)
    } else {
        let s = format!("{f}");
        s
    }
}

pub fn read_sheets(bytes: &[u8]) -> Result<Vec<Sheet>, String> {
    let cursor = Cursor::new(bytes.to_vec());
    let mut wb: Xlsx<_> =
        open_workbook_from_rs(cursor).map_err(|e| format!("無法開啟 XLSX：{e}"))?;

    let mut out = Vec::new();
    for name in wb.sheet_names().to_owned() {
        let range = match wb.worksheet_range(&name) {
            Ok(r) => r,
            Err(_) => continue,
        };
        let mut rows = Vec::new();
        for (r, row) in range.rows().enumerate() {
            if r >= MAX_ROWS {
                break;
            }
            let cells: Vec<Cell> = row.iter().take(MAX_COLS).map(data_to_cell).collect();
            rows.push(cells);
        }
        // 去掉尾端整列空白，避免小檔案顯示一大片空白
        while rows
            .last()
            .map(|r| r.iter().all(|c| c.text.is_empty()))
            .unwrap_or(false)
        {
            rows.pop();
        }
        out.push(Sheet { name, rows });
    }
    Ok(out)
}

// ---------- 寫入 ----------

fn col_letter(mut col: usize) -> String {
    // 0 -> A
    let mut s = String::new();
    loop {
        s.push((b'A' + (col % 26) as u8) as char);
        if col < 26 {
            break;
        }
        col = col / 26 - 1;
    }
    s.chars().rev().collect()
}

fn cell_ref(row: usize, col: usize) -> String {
    format!("{}{}", col_letter(col), row + 1)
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

fn attr_value(tag: &str, name: &str) -> Option<String> {
    let needle = format!("{name}=\"");
    let idx = tag.find(&needle)? + needle.len();
    let rest = &tag[idx..];
    Some(rest[..rest.find('"')?].to_string())
}

/// 由 workbook.xml + rels 找出工作表名稱對應的 XML 路徑。
fn sheet_path(bytes: &[u8], sheet_name: &str) -> Result<String, String> {
    let workbook = read_entry(bytes, "xl/workbook.xml")?;
    let rels = read_entry(bytes, "xl/_rels/workbook.xml.rels")?;

    let mut rid: Option<String> = None;
    let mut i = 0usize;
    while let Some(rel) = workbook[i..].find("<sheet ") {
        let start = i + rel;
        let end = find_tag_end(&workbook, start);
        let tag = &workbook[start..end];
        if attr_value(tag, "name").as_deref() == Some(sheet_name) {
            rid = attr_value(tag, "r:id");
            break;
        }
        i = end;
    }
    let rid = rid.ok_or_else(|| format!("找不到工作表「{sheet_name}」"))?;

    let mut i = 0usize;
    while let Some(rel) = rels[i..].find("<Relationship ") {
        let start = i + rel;
        let end = find_tag_end(&rels, start);
        let tag = &rels[start..end];
        if attr_value(tag, "Id").as_deref() == Some(rid.as_str()) {
            let target = attr_value(tag, "Target")
                .ok_or_else(|| "Relationship 缺 Target".to_string())?;
            let path = if target.starts_with('/') {
                target.trim_start_matches('/').to_string()
            } else if target.starts_with("xl/") {
                target
            } else {
                format!("xl/{}", target)
            };
            return Ok(path);
        }
        i = end;
    }
    Err(format!("找不到 {rid} 對應的路徑"))
}

/// 把 `<c>` 的內容換成新值（保留 `s` 樣式屬性）。
fn replace_cell(sheet_xml: &str, row: usize, col: usize, value: &str) -> String {
    let reference = cell_ref(row, col);
    let is_number = value.trim().parse::<f64>().is_ok();

    // 1) 找現有儲存格
    let needle = format!("<c r=\"{reference}\"");
    if let Some(pos) = sheet_xml.find(&needle) {
        let tag_end = find_tag_end(sheet_xml, pos);
        let tag = &sheet_xml[pos..tag_end];
        let style = attr_value(tag, "s")
            .map(|s| format!(" s=\"{s}\""))
            .unwrap_or_default();
        let self_closing = tag.trim_end().ends_with("/>");
        let end = if self_closing {
            tag_end
        } else {
            match sheet_xml[tag_end..].find("</c>") {
                Some(rel) => tag_end + rel + "</c>".len(),
                None => tag_end,
            }
        };
        let new_cell = if is_number {
            format!("<c r=\"{reference}\"{style}><v>{}</v></c>", value.trim())
        } else {
            format!(
                "<c r=\"{reference}\"{style} t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>",
                escape_xml(value)
            )
        };
        let mut out = String::with_capacity(sheet_xml.len() + new_cell.len());
        out.push_str(&sheet_xml[..pos]);
        out.push_str(&new_cell);
        out.push_str(&sheet_xml[end..]);
        return out;
    }

    // 2) 儲存格不存在：插進對應的 <row>，找不到 row 就插在 </sheetData> 前
    let new_cell = if is_number {
        format!("<c r=\"{reference}\"><v>{}</v></c>", value.trim())
    } else {
        format!(
            "<c r=\"{reference}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{}</t></is></c>",
            escape_xml(value)
        )
    };

    let row_tag = format!("<row r=\"{}\"", row + 1);
    if let Some(pos) = sheet_xml.find(&row_tag) {
        let tag_end = find_tag_end(sheet_xml, pos);
        if sheet_xml[pos..tag_end].trim_end().ends_with("/>") {
            // 空列：把自我閉合改成開合並放入儲存格
            let replacement = format!("<row r=\"{}\">{new_cell}</row>", row + 1);
            let mut out = String::with_capacity(sheet_xml.len() + replacement.len());
            out.push_str(&sheet_xml[..pos]);
            out.push_str(&replacement);
            out.push_str(&sheet_xml[tag_end..]);
            return out;
        }
        if let Some(close_rel) = sheet_xml[tag_end..].find("</row>") {
            let at = tag_end + close_rel;
            let mut out = String::with_capacity(sheet_xml.len() + new_cell.len());
            out.push_str(&sheet_xml[..at]);
            out.push_str(&new_cell);
            out.push_str(&sheet_xml[at..]);
            return out;
        }
    }

    if let Some(pos) = sheet_xml.find("</sheetData>") {
        let new_row = format!("<row r=\"{}\">{new_cell}</row>", row + 1);
        let mut out = String::with_capacity(sheet_xml.len() + new_row.len());
        out.push_str(&sheet_xml[..pos]);
        out.push_str(&new_row);
        out.push_str(&sheet_xml[pos..]);
        return out;
    }

    sheet_xml.to_string()
}

fn read_entry(bytes: &[u8], name: &str) -> Result<String, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 ZIP：{e}"))?;
    let mut out = String::new();
    archive
        .by_name(name)
        .map_err(|_| format!("找不到 {name}（可能不是 .xlsx）"))?
        .read_to_string(&mut out)
        .map_err(|e| format!("讀取 {name} 失敗：{e}"))?;
    Ok(out)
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

/// 設定某個儲存格的值（row / col 由 0 起算）。
pub fn set_cell(
    bytes: &[u8],
    sheet_name: &str,
    row: usize,
    col: usize,
    value: &str,
) -> Result<Vec<u8>, String> {
    let path = sheet_path(bytes, sheet_name)?;
    let xml = read_entry(bytes, &path)?;
    let updated = replace_cell(&xml, row, col, value);
    rebuild_zip(bytes, &path, &updated)
}

// ---------- WASM ----------

#[wasm_bindgen]
pub fn xlsx_sheets(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let sheets = read_sheets(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&sheets).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn xlsx_set_cell(
    bytes: &[u8],
    sheet: &str,
    row: u32,
    col: u32,
    value: &str,
) -> Result<Vec<u8>, JsValue> {
    set_cell(bytes, sheet, row as usize, col as usize, value)
        .map_err(|e| JsValue::from_str(&e))
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn col_letters() {
        assert_eq!(col_letter(0), "A");
        assert_eq!(col_letter(25), "Z");
        assert_eq!(col_letter(26), "AA");
        assert_eq!(col_letter(27), "AB");
        assert_eq!(cell_ref(0, 2), "C1");
    }

    #[test]
    fn replaces_existing_cell() {
        let xml = r#"<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="2"><v>5</v></c></row></sheetData>"#;
        let out = replace_cell(xml, 0, 1, "hello");
        assert!(out.contains(r#"<c r="B1" s="2" t="inlineStr">"#), "{out}");
        assert!(out.contains("hello"), "{out}");
        assert!(out.contains(r#"<c r="A1""#), "A1 不該受影響");
    }

    #[test]
    fn writes_number_without_string_type() {
        let xml = r#"<sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData>"#;
        let out = replace_cell(xml, 0, 0, "42");
        assert!(out.contains("<v>42</v>"), "{out}");
        assert!(!out.contains("inlineStr"), "{out}");
    }

    #[test]
    fn inserts_cell_into_existing_row() {
        let xml = r#"<sheetData><row r="3"><c r="A3"><v>1</v></c></row></sheetData>"#;
        let out = replace_cell(xml, 2, 2, "x");
        assert!(out.contains(r#"<c r="C3""#), "{out}");
        assert!(out.contains(r#"</row>"#), "{out}");
    }

    #[test]
    fn adds_row_when_missing() {
        let xml = r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>"#;
        let out = replace_cell(xml, 5, 1, "y");
        assert!(out.contains(r#"<row r="6"><c r="B6""#), "{out}");
    }

    #[test]
    fn escapes_special_chars() {
        let xml = r#"<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>"#;
        let out = replace_cell(xml, 0, 0, "a<b&c");
        assert!(out.contains("a&lt;b&amp;c"), "{out}");
    }
}
