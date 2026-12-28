//! EPUB（無 DRM）唯讀解析：書目、目錄、章節 HTML、內嵌圖片轉 data URL。
//! 為什麼不用 XML parser：專案其它 crate 都用字串掃描處理 Office/ODF XML，
//! EPUB 的 OPF/NCX/nav 結構固定，維持零額外相依、WASM 體積小。

use base64::Engine;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Cursor, Read};
use wasm_bindgen::prelude::*;
use zip::ZipArchive;

const MAX_IMAGES: usize = 60;
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct EpubChapter {
    pub index: u32,
    pub title: String,
    pub href: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct EpubMeta {
    pub title: String,
    pub author: String,
    /// 封面圖 data URL；沒有封面時為空字串
    pub cover: String,
    pub chapters: Vec<EpubChapter>,
    /// 巢狀目錄（level 1 起）；空時前端改用 chapters
    pub toc: Vec<EpubTocEntry>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EpubTocEntry {
    pub title: String,
    pub chapter: u32,
    pub level: u8,
    pub fragment: String,
}

#[derive(Debug, Clone)]
struct RawToc {
    title: String,
    path: String,
    fragment: String,
    level: u8,
}

#[derive(Debug, Clone, Serialize)]
pub struct EpubChapterContent {
    pub title: String,
    pub html: String,
}

#[derive(Debug, Clone)]
struct ManifestItem {
    path: String,
    media_type: String,
    properties: String,
}

struct Book {
    /// spine 的章節 zip 路徑（依閱讀順序）
    spine: Vec<String>,
    toc: HashMap<String, String>,
    toc_entries: Vec<RawToc>,
    title: String,
    author: String,
    cover: String,
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let bytes = tag.as_bytes();
    let mut i = 0usize;
    // 略過 "<tagName"
    while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
        i += 1;
    }
    while i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        let start = i;
        while i < bytes.len()
            && !bytes[i].is_ascii_whitespace()
            && bytes[i] != b'='
            && bytes[i] != b'>'
            && bytes[i] != b'/'
        {
            i += 1;
        }
        let key = &tag[start..i];
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == b'=' {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < bytes.len() && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let q = bytes[i];
                i += 1;
                let vs = i;
                while i < bytes.len() && bytes[i] != q {
                    i += 1;
                }
                let val = &tag[vs..i.min(tag.len())];
                if i < bytes.len() {
                    i += 1;
                }
                if key.eq_ignore_ascii_case(name) {
                    return Some(unescape(val));
                }
                continue;
            }
        }
        if i < bytes.len() && bytes[i] == b'>' {
            break;
        }
        if i < bytes.len() && bytes[i] == b'/' {
            i += 1;
        }
        if i == start {
            i += 1;
        }
    }
    None
}

/// 找出所有 `<name ...>` 開頭標籤（要求 name 後是空白、`>` 或 `/`）。
fn find_tags<'a>(xml: &'a str, name: &str) -> Vec<&'a str> {
    let needle = format!("<{name}");
    let bytes = xml.as_bytes();
    let mut out = Vec::new();
    let mut i = 0usize;
    while let Some(rel) = xml[i..].find(&needle) {
        let start = i + rel;
        let after = start + needle.len();
        if after >= bytes.len() {
            break;
        }
        let c = bytes[after];
        if !(c.is_ascii_whitespace() || c == b'>' || c == b'/') {
            i = after;
            continue;
        }
        let end = match xml[after..].find('>') {
            Some(e) => after + e + 1,
            None => bytes.len(),
        };
        out.push(&xml[start..end]);
        i = end;
    }
    out
}

fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        if c != '&' {
            out.push(c);
            continue;
        }
        if let Some(rest) = s.get(i..) {
            if let Some(semi) = rest[..rest.len().min(12)].find(';') {
                let ent = &rest[1..semi];
                let decoded = match ent {
                    "amp" => Some('&'),
                    "lt" => Some('<'),
                    "gt" => Some('>'),
                    "quot" => Some('"'),
                    "apos" => Some('\''),
                    _ => {
                        if let Some(hex) = ent.strip_prefix("#x").or_else(|| ent.strip_prefix("#X")) {
                            u32::from_str_radix(hex, 16).ok().and_then(char::from_u32)
                        } else if let Some(dec) = ent.strip_prefix('#') {
                            dec.parse::<u32>().ok().and_then(char::from_u32)
                        } else {
                            None
                        }
                    }
                };
                if let Some(ch) = decoded {
                    out.push(ch);
                    for _ in 0..(semi) {
                        chars.next();
                    }
                    continue;
                }
            }
        }
        out.push('&');
    }
    out
}

fn strip_tags(s: &str) -> String {
    let mut out = String::new();
    let mut in_tag = false;
    let mut last_space = false;
    for c in s.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if in_tag => {}
            ' ' | '\t' | '\n' | '\r' => {
                if !last_space && !out.is_empty() {
                    out.push(' ');
                    last_space = true;
                }
            }
            _ => {
                out.push(c);
                last_space = false;
            }
        }
    }
    out.trim_end().to_string()
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0usize;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn dir_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(i) => &path[..i],
        None => "",
    }
}

fn resolve_path(base_dir: &str, href: &str) -> String {
    let href = href.split('#').next().unwrap_or("");
    let href = href.split('?').next().unwrap_or("");
    let href = percent_decode(href);
    let mut parts: Vec<&str> = Vec::new();
    if !href.starts_with('/') {
        for p in base_dir.split('/') {
            if !p.is_empty() {
                parts.push(p);
            }
        }
    }
    for p in href.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

fn element_text(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let start = xml.find(&open)?;
    let after = start + open.len();
    let c = xml.as_bytes().get(after).copied()?;
    if !(c.is_ascii_whitespace() || c == b'>') {
        return None;
    }
    let gt = after + xml[after..].find('>')?;
    let close = format!("</{tag}>");
    let end = xml[gt..].find(&close)? + gt;
    let text = unescape(&xml[gt + 1..end]);
    let text = text.trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text)
    }
}

fn read_str(zip: &mut ZipArchive<Cursor<&[u8]>>, name: &str) -> Result<String, String> {
    let mut f = zip
        .by_name(name)
        .map_err(|_| format!("EPUB 缺少檔案：{name}"))?;
    let mut s = String::new();
    f.read_to_string(&mut s)
        .map_err(|e| format!("讀取 {name} 失敗：{e}"))?;
    Ok(s)
}

fn read_bytes(zip: &mut ZipArchive<Cursor<&[u8]>>, name: &str) -> Option<Vec<u8>> {
    let mut f = zip.by_name(name).ok()?;
    if f.size() as usize > MAX_IMAGE_BYTES {
        return None;
    }
    let mut buf = Vec::with_capacity(f.size() as usize);
    f.read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn image_mime(path: &str) -> &'static str {
    let p = path.to_ascii_lowercase();
    if p.ends_with(".png") {
        "image/png"
    } else if p.ends_with(".jpg") || p.ends_with(".jpeg") {
        "image/jpeg"
    } else if p.ends_with(".gif") {
        "image/gif"
    } else if p.ends_with(".webp") {
        "image/webp"
    } else if p.ends_with(".svg") {
        "image/svg+xml"
    } else if p.ends_with(".bmp") {
        "image/bmp"
    } else {
        "application/octet-stream"
    }
}

fn parse_book(bytes: &[u8]) -> Result<Book, String> {
    let mut zip =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 EPUB（ZIP）：{e}"))?;

    let container = read_str(&mut zip, "META-INF/container.xml")?;
    let rootfile = find_tags(&container, "rootfile")
        .into_iter()
        .find_map(|t| attr(t, "full-path"))
        .ok_or_else(|| "EPUB 缺少 rootfile".to_string())?;
    let opf_path = resolve_path("", &rootfile);
    let opf_dir = dir_of(&opf_path).to_string();
    let opf = read_str(&mut zip, &opf_path)?;

    let title = element_text(&opf, "dc:title").unwrap_or_else(|| "未命名書籍".to_string());
    let author = element_text(&opf, "dc:creator").unwrap_or_default();

    let mut cover_prop_path: Option<String> = None;
    let mut cover_meta_id: Option<String> = None;
    for tag in find_tags(&opf, "meta") {
        if attr(tag, "name").as_deref() == Some("cover") {
            cover_meta_id = attr(tag, "content");
        }
    }
    let mut manifest = HashMap::new();
    for tag in find_tags(&opf, "item") {
        let (Some(id), Some(href)) = (attr(tag, "id"), attr(tag, "href")) else {
            continue;
        };
        let media_type = attr(tag, "media-type").unwrap_or_default();
        let properties = attr(tag, "properties").unwrap_or_default();
        let path = resolve_path(&opf_dir, &href);
        if properties.split_whitespace().any(|p| p == "cover-image") {
            cover_prop_path = Some(path.clone());
        }
        manifest.insert(
            id,
            ManifestItem {
                path,
                media_type,
                properties,
            },
        );
    }
    let cover_path = cover_prop_path.or_else(|| {
        cover_meta_id.and_then(|id| manifest.get(&id).map(|m| m.path.clone()))
    }).or_else(|| {
        manifest
            .values()
            .find(|m| {
                m.media_type.starts_with("image/")
                    && m.path.to_ascii_lowercase().contains("cover")
            })
            .map(|m| m.path.clone())
    });
    let cover = match cover_path {
        Some(path) => match read_bytes(&mut zip, &path) {
            Some(data) if data.len() <= 2 * 1024 * 1024 => {
                let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
                format!("data:{};base64,{b64}", image_mime(&path))
            }
            _ => String::new(),
        },
        None => String::new(),
    };

    let spine_tag = find_tags(&opf, "spine").into_iter().next().unwrap_or("");
    let toc_id = attr(spine_tag, "toc");
    let mut spine = Vec::new();
    for tag in find_tags(&opf, "itemref") {
        if let Some(idref) = attr(tag, "idref") {
            if let Some(item) = manifest.get(&idref) {
                spine.push(item.path.clone());
            }
        }
    }
    if spine.is_empty() {
        return Err("EPUB 沒有可閱讀的章節（spine 為空）".to_string());
    }

    // 目錄：優先 EPUB3 nav，其次 EPUB2 NCX
    let mut toc: HashMap<String, String> = HashMap::new();
    let mut toc_entries: Vec<RawToc> = Vec::new();
    let nav_item = manifest
        .values()
        .find(|m| m.properties.split_whitespace().any(|p| p == "nav"))
        .map(|m| m.path.clone());
    if let Some(nav_path) = nav_item {
        if let Ok(nav) = read_str(&mut zip, &nav_path) {
            parse_nav(&nav, &nav_path, &mut toc, &mut toc_entries);
        }
    }
    if toc.is_empty() {
        let ncx_path = toc_id
            .and_then(|id| manifest.get(&id).map(|m| m.path.clone()))
            .or_else(|| {
                manifest
                    .values()
                    .find(|m| m.media_type == "application/x-dtbncx+xml")
                    .map(|m| m.path.clone())
            });
        if let Some(ncx_path) = ncx_path {
            if let Ok(ncx) = read_str(&mut zip, &ncx_path) {
                parse_ncx(&ncx, &ncx_path, &mut toc, &mut toc_entries);
            }
        }
    }

    // 不在目錄中的章節：以「第 N 章」顯示（epub_meta 再組合）
    Ok(Book {
        spine,
        toc,
        toc_entries,
        title,
        author,
        cover,
    })
}

fn split_href(href: &str) -> (String, String) {
    let mut parts = href.splitn(2, '#');
    let path = parts.next().unwrap_or("").to_string();
    let frag = parts.next().unwrap_or("").to_string();
    (path, frag)
}

fn parse_nav(
    nav: &str,
    nav_path: &str,
    toc: &mut HashMap<String, String>,
    entries: &mut Vec<RawToc>,
) {
    let lower = nav.to_ascii_lowercase();
    let nav_tags = find_tags(nav, "nav");
    let chosen = nav_tags
        .iter()
        .copied()
        .find(|t| attr(t, "epub:type").as_deref() == Some("toc"))
        .or_else(|| nav_tags.first().copied());
    let Some(nav_open) = chosen else { return };
    let Some(open_pos) = nav.find(nav_open) else { return };
    let Some(gt) = nav[open_pos..].find('>') else { return };
    let body_start = open_pos + gt + 1;
    let body_end = lower[body_start..]
        .find("</nav>")
        .map(|i| body_start + i)
        .unwrap_or(nav.len());
    let section = &nav[body_start..body_end.min(nav.len())];
    let lowers = section.to_ascii_lowercase();
    let base = dir_of(nav_path);
    let mut pos = 0usize;
    let mut depth: u8 = 0;
    while pos < lowers.len() {
        let Some(rel) = lowers[pos..].find('<') else { break };
        let start = pos + rel;
        let Some(gt_rel) = lowers[start..].find('>') else { break };
        let end = start + gt_rel + 1;
        if lowers[start..].starts_with("</") {
            let name = lowers[start + 2..end - 1].trim();
            if name == "ol" || name == "ul" {
                depth = depth.saturating_sub(1);
            }
            pos = end;
            continue;
        }
        let self_closing = lowers[start..end].ends_with("/>");
        let name_start = start + 1;
        let name_end = lowers[name_start..end]
            .find(|c: char| c.is_ascii_whitespace() || c == '/' || c == '>')
            .map(|i| name_start + i)
            .unwrap_or(end - 1);
        let name = &lowers[name_start..name_end];
        if (name == "ol" || name == "ul") && !self_closing {
            depth = depth.saturating_add(1);
            pos = end;
            continue;
        }
        if name == "a" && !self_closing {
            let tag = &section[start..end];
            if let Some(href) = attr(tag, "href") {
                let text_end = lowers[end..]
                    .find("</a>")
                    .map(|p| end + p)
                    .unwrap_or(section.len());
                let label = strip_tags(&section[end..text_end]);
                if !label.is_empty() {
                    let (path, frag) = split_href(&href);
                    let full = resolve_path(base, &path);
                    toc.entry(full.clone()).or_insert_with(|| label.clone());
                    entries.push(RawToc {
                        title: label,
                        path: full,
                        fragment: percent_decode(&frag),
                        level: depth.max(1),
                    });
                }
                pos = (text_end + 4).min(section.len());
                continue;
            }
        }
        pos = end;
    }
}

fn parse_ncx(
    ncx: &str,
    ncx_path: &str,
    toc: &mut HashMap<String, String>,
    entries: &mut Vec<RawToc>,
) {
    let base = dir_of(ncx_path);
    let lower = ncx.to_ascii_lowercase();
    let mut i = 0usize;
    let mut pending: Option<String> = None;
    let mut depth: u8 = 0;
    loop {
        let cands = [("<navpoint", 9usize, 0u8), ("</navpoint", 10, 1), ("<text", 5, 2), ("<content", 8, 3)];
        let mut best: Option<(usize, usize, u8)> = None;
        for (pat, len, kind) in cands {
            if let Some(p) = lower[i..].find(pat).map(|p| i + p) {
                if best.map(|(bp, _, _)| p < bp).unwrap_or(true) {
                    best = Some((p, len, kind));
                }
            }
        }
        let Some((pos, plen, kind)) = best else { break };
        let after = pos + plen;
        let c = lower.as_bytes().get(after).copied().unwrap_or(b'>');
        if !(c.is_ascii_whitespace() || c == b'>' || c == b'/') {
            i = pos + 1;
            continue;
        }
        let Some(gt_rel) = lower[pos..].find('>') else { break };
        let tag_end = pos + gt_rel;
        match kind {
            0 => {
                depth = depth.saturating_add(1);
                i = tag_end + 1;
            }
            1 => {
                depth = depth.saturating_sub(1);
                i = tag_end + 1;
            }
            2 => {
                let close = lower[tag_end..]
                    .find("</text>")
                    .map(|p| tag_end + p)
                    .unwrap_or(ncx.len());
                let label = strip_tags(&unescape(&ncx[tag_end + 1..close]));
                pending = if label.is_empty() { None } else { Some(label) };
                i = close + 1;
            }
            _ => {
                let tag = &ncx[pos..=tag_end];
                if let Some(src) = attr(tag, "src") {
                    if let Some(label) = pending.take() {
                        let (path, frag) = split_href(&src);
                        let full = resolve_path(base, &path);
                        toc.entry(full.clone()).or_insert_with(|| label.clone());
                        entries.push(RawToc {
                            title: label,
                            path: full,
                            fragment: percent_decode(&frag),
                            level: depth.max(1),
                        });
                    }
                }
                i = tag_end + 1;
            }
        }
    }
}

fn strip_block(html: &str, tag: &str) -> String {
    let lower = html.to_ascii_lowercase();
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    while let Some(rel) = lower[i..].find(&open) {
        let start = i + rel;
        let next = lower.as_bytes().get(start + open.len()).copied().unwrap_or(b'>');
        if !(next.is_ascii_whitespace() || next == b'>') {
            out.push_str(&html[i..start + open.len()]);
            i = start + open.len();
            continue;
        }
        out.push_str(&html[i..start]);
        if let Some(close_rel) = lower[start..].find(&close) {
            i = start + close_rel + close.len();
        } else {
            i = html.len();
        }
    }
    out.push_str(&html[i..]);
    out
}

/// 把章節裡的相對圖片路徑換成 data URL，並移除 script 區塊。
fn resolve_chapter_images(
    html: &str,
    chapter_path: &str,
    zip: &mut ZipArchive<Cursor<&[u8]>>,
) -> String {
    let base = dir_of(chapter_path);
    let mut out = String::with_capacity(html.len());
    let mut i = 0usize;
    let mut count = 0usize;
    while i < html.len() {
        let rest = &html[i..];
        let candidates = ["src=\"", "src='", "xlink:href=\"", "xlink:href='"];
        let mut found: Option<(usize, usize)> = None;
        for pat in candidates {
            if let Some(p) = rest.find(pat) {
                if found.map(|(fp, _)| p < fp).unwrap_or(true) {
                    found = Some((p, pat.len()));
                }
            }
        }
        let Some((pos, plen)) = found else {
            out.push_str(rest);
            break;
        };
        if count >= MAX_IMAGES {
            out.push_str(rest);
            break;
        }
        let quote = rest.as_bytes()[pos + plen - 1];
        let vs = pos + plen;
        let Some(ve_rel) = rest[vs..].find(quote as char) else {
            out.push_str(rest);
            break;
        };
        let ve = vs + ve_rel;
        let raw = &rest[vs..ve];
        let value = unescape(raw);
        let lower_val = value.to_ascii_lowercase();
        let is_remote = lower_val.starts_with("data:")
            || lower_val.starts_with("http:")
            || lower_val.starts_with("https:")
            || lower_val.starts_with("mailto:");
        let mut replacement = None;
        if !is_remote && !value.is_empty() {
            let path = resolve_path(base, &value);
            if let Some(data) = read_bytes(zip, &path) {
                let mime = image_mime(&path);
                let b64 = base64::engine::general_purpose::STANDARD.encode(&data);
                replacement = Some(format!("data:{mime};base64,{b64}"));
                count += 1;
            }
        }
        out.push_str(&rest[..vs]);
        match replacement {
            Some(uri) => out.push_str(&uri),
            None => out.push_str(raw),
        }
        i += ve;
    }
    out
}

pub fn epub_meta(bytes: &[u8]) -> Result<EpubMeta, String> {
    let book = parse_book(bytes)?;
    let mut chapters = Vec::with_capacity(book.spine.len());
    for (i, path) in book.spine.iter().enumerate() {
        chapters.push(EpubChapter {
            index: i as u32,
            title: book
                .toc
                .get(path)
                .cloned()
                .unwrap_or_else(|| format!("第 {} 章", i + 1)),
            href: path.clone(),
        });
    }
    let spine_index: HashMap<&str, u32> = book
        .spine
        .iter()
        .enumerate()
        .map(|(i, p)| (p.as_str(), i as u32))
        .collect();
    let mut toc: Vec<EpubTocEntry> = book
        .toc_entries
        .iter()
        .filter_map(|e| {
            let chapter = *spine_index.get(e.path.as_str())?;
            Some(EpubTocEntry {
                title: e.title.clone(),
                chapter,
                level: e.level.clamp(1, 6),
                fragment: e.fragment.clone(),
            })
        })
        .collect();
    if toc.is_empty() {
        toc = chapters
            .iter()
            .map(|c| EpubTocEntry {
                title: c.title.clone(),
                chapter: c.index,
                level: 1,
                fragment: String::new(),
            })
            .collect();
    }
    Ok(EpubMeta {
        title: book.title,
        author: book.author,
        cover: book.cover,
        chapters,
        toc,
    })
}

pub fn epub_chapter(bytes: &[u8], index: u32) -> Result<EpubChapterContent, String> {
    let mut zip =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("不是有效的 EPUB（ZIP）：{e}"))?;
    let book = {
        // parse_book 需要同一個 Cursor，先借用後立刻歸還
        parse_book(bytes)?
    };
    let path = book
        .spine
        .get(index as usize)
        .ok_or_else(|| format!("章節索引超出範圍：{index}"))?
        .clone();
    let title = book
        .toc
        .get(&path)
        .cloned()
        .unwrap_or_else(|| format!("第 {} 章", index + 1));
    let xhtml = read_str(&mut zip, &path)?;
    let lower = xhtml.to_ascii_lowercase();
    let inner = if let Some(body_pos) = lower.find("<body") {
        if let Some(gt) = xhtml[body_pos..].find('>') {
            let start = body_pos + gt + 1;
            let end = lower[start..]
                .find("</body>")
                .map(|p| start + p)
                .unwrap_or(xhtml.len());
            &xhtml[start..end]
        } else {
            &xhtml[..]
        }
    } else {
        &xhtml[..]
    };
    let cleaned = strip_block(&strip_block(inner, "script"), "style");
    let html = resolve_chapter_images(&cleaned, &path, &mut zip);
    Ok(EpubChapterContent { title, html })
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[wasm_bindgen]
pub fn epub_meta_js(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let meta = epub_meta(bytes).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&meta).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn epub_chapter_js(bytes: &[u8], index: u32) -> Result<JsValue, JsValue> {
    let content = epub_chapter(bytes, index).map_err(|e| JsValue::from_str(&e))?;
    serde_wasm_bindgen::to_value(&content).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn build_epub() -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(Cursor::new(&mut buf));
            let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            let deflated = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            zw.start_file("mimetype", stored).unwrap();
            zw.write_all(b"application/epub+zip").unwrap();
            zw.start_file("META-INF/container.xml", deflated).unwrap();
            zw.write_all(r#"<?xml version="1.0"?><container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#.as_bytes()).unwrap();
            zw.start_file("OEBPS/content.opf", deflated).unwrap();
            zw.write_all(r#"<?xml version="1.0"?><package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>測試書本</dc:title><dc:creator>作者甲</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/><item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/></manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>"#.as_bytes()).unwrap();
            zw.start_file("OEBPS/nav.xhtml", deflated).unwrap();
            zw.write_all(r#"<?xml version="1.0"?><html><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">第一章　開始</a><ol><li><a href="text/ch2.xhtml#s1">第二章　結束</a></li></ol></li></ol></nav></body></html>"#.as_bytes()).unwrap();
            zw.start_file("OEBPS/text/ch1.xhtml", deflated).unwrap();
            zw.write_all(r#"<?xml version="1.0"?><html><head><style>p{color:red}</style></head><body><h1>第一章</h1><p>這是第一章的內容。</p><script>alert(1)</script><img src="../images/pic.png" alt="圖"/></body></html>"#.as_bytes()).unwrap();
            zw.start_file("OEBPS/text/ch2.xhtml", deflated).unwrap();
            zw.write_all(r#"<?xml version="1.0"?><html><body><h1 id="s1">第二章</h1><p>第二章內容。</p></body></html>"#.as_bytes()).unwrap();
            zw.start_file("OEBPS/images/pic.png", deflated).unwrap();
            zw.write_all(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).unwrap();
            zw.start_file("OEBPS/images/cover.png", deflated).unwrap();
            zw.write_all(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b]).unwrap();
            zw.finish().unwrap();
        }
        buf
    }

    #[test]
    fn meta_title_author_and_toc() {
        let bytes = build_epub();
        let meta = epub_meta(&bytes).unwrap();
        assert_eq!(meta.title, "測試書本");
        assert_eq!(meta.author, "作者甲");
        assert_eq!(meta.chapters.len(), 2);
        assert_eq!(meta.chapters[0].title, "第一章　開始");
        assert_eq!(meta.chapters[1].title, "第二章　結束");
        assert_eq!(meta.chapters[1].href, "OEBPS/text/ch2.xhtml");
        assert!(meta.cover.starts_with("data:image/png;base64,"));
        assert_eq!(meta.toc.len(), 2);
        assert_eq!(meta.toc[0].level, 1);
        assert_eq!(meta.toc[0].chapter, 0);
        assert_eq!(meta.toc[1].level, 2);
        assert_eq!(meta.toc[1].chapter, 1);
        assert_eq!(meta.toc[1].fragment, "s1");
    }

    #[test]
    fn chapter_extracts_body_resolves_image_strips_scripts() {
        let bytes = build_epub();
        let ch = epub_chapter(&bytes, 0).unwrap();
        assert_eq!(ch.title, "第一章　開始");
        assert!(ch.html.contains("這是第一章的內容。"));
        assert!(ch.html.contains("data:image/png;base64,"));
        assert!(!ch.html.contains("alert(1)"));
        assert!(!ch.html.contains("color:red"));
        assert!(!ch.html.contains("<body"));
    }

    #[test]
    fn chapter_out_of_range_errors() {
        let bytes = build_epub();
        assert!(epub_chapter(&bytes, 9).is_err());
    }

    #[test]
    fn ncx_fallback_toc() {
        let mut buf = Vec::new();
        {
            let mut zw = zip::ZipWriter::new(Cursor::new(&mut buf));
            let opt = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
            zw.start_file("mimetype", opt).unwrap();
            zw.write_all(b"application/epub+zip").unwrap();
            zw.start_file("META-INF/container.xml", opt).unwrap();
            zw.write_all(r#"<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>"#.as_bytes()).unwrap();
            zw.start_file("content.opf", opt).unwrap();
            zw.write_all(r#"<package><metadata><dc:title>舊書</dc:title></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="a"/></spine></package>"#.as_bytes()).unwrap();
            zw.start_file("toc.ncx", opt).unwrap();
            zw.write_all(r#"<ncx><navMap><navPoint id="p1"><navLabel><text>封面章</text></navLabel><content src="a.xhtml"/></navPoint></navMap></ncx>"#.as_bytes()).unwrap();
            zw.start_file("a.xhtml", opt).unwrap();
            zw.write_all(r#"<html><body><p>內容</p></body></html>"#.as_bytes()).unwrap();
            zw.finish().unwrap();
        }
        let meta = epub_meta(&buf).unwrap();
        assert_eq!(meta.title, "舊書");
        assert_eq!(meta.chapters[0].title, "封面章");
    }
}
