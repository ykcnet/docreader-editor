//! 純文字編碼核心。
//!
//! 設計原則（對應規格書「不破壞原檔」）：
//! - 解碼時記住原始編碼、是否帶 BOM、原始換行風格。
//! - 編碼回去時完全沿用這三項，確保「開檔 → 只改一個字 → 存檔」
//!   在位元組層面只有被改動的段落不同。
//!
//! 這個 crate 編成 WASM，由前端 core 直接呼叫；不碰檔案系統。

use encoding_rs::{Encoding, BIG5, GB18030, UTF_8};
use serde::Serialize;
use wasm_bindgen::prelude::*;

const BOM_UTF8: [u8; 3] = [0xEF, 0xBB, 0xBF];

/// 換行風格
#[derive(Debug, Serialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Eol {
    Lf,
    Crlf,
    Cr,
    Mixed,
}

impl Eol {
    fn as_str(&self) -> &'static str {
        match self {
            Eol::Lf => "LF",
            Eol::Crlf => "CRLF",
            Eol::Cr => "CR",
            Eol::Mixed => "MIXED",
        }
    }
}

#[derive(Serialize)]
pub struct DecodeResult {
    /// 解碼後文字（換行維持原樣，不做正規化）
    pub text: String,
    /// 實際採用的編碼標籤，例如 "UTF-8" / "Big5" / "GB18030"
    pub encoding: String,
    /// 原檔是否帶 UTF-8 BOM
    pub bom: bool,
    /// 主要換行風格："LF" / "CRLF" / "CR" / "MIXED"
    pub eol: String,
    /// 解碼時出現 U+FFFD 的次數（>0 代表可能是猜錯編碼）
    pub lossy: usize,
}

/// 統計換行風格
fn detect_eol(text: &str) -> Eol {
    let bytes = text.as_bytes();
    let mut crlf = 0usize;
    let mut lf = 0usize;
    let mut cr = 0usize;
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'\r' => {
                if i + 1 < bytes.len() && bytes[i + 1] == b'\n' {
                    crlf += 1;
                    i += 2;
                    continue;
                }
                cr += 1;
            }
            b'\n' => lf += 1,
            _ => {}
        }
        i += 1;
    }
    let kinds = (crlf > 0) as u8 + (lf > 0) as u8 + (cr > 0) as u8;
    if kinds == 0 {
        return Eol::Lf;
    }
    if kinds > 1 {
        return Eol::Mixed;
    }
    if crlf > 0 {
        Eol::Crlf
    } else if cr > 0 {
        Eol::Cr
    } else {
        Eol::Lf
    }
}

fn count_replacement(s: &str) -> usize {
    s.chars().filter(|c| *c == '\u{FFFD}').count()
}

/// 用指定編碼解碼，回傳（文字, 錯誤數）
fn decode_with(enc: &'static Encoding, bytes: &[u8]) -> (String, usize, bool) {
    let (cow, _, had_errors) = enc.decode(bytes);
    (cow.into_owned(), usize::from(had_errors), had_errors)
}

/// 偵測編碼並解碼。
///
/// 判斷順序：
/// 1. UTF-8 BOM → UTF-8
/// 2. 嚴格 UTF-8 驗證通過 → UTF-8
/// 3. Big5 / GB18030 各解一次，取 U+FFFD 較少者（同分則 Big5）
pub fn detect(bytes: &[u8]) -> DecodeResult {
    // 1. BOM
    if bytes.starts_with(&BOM_UTF8) {
        let (text, lossy, _) = decode_with(UTF_8, &bytes[3..]);
        return DecodeResult {
            eol: detect_eol(&text).as_str().to_string(),
            text,
            encoding: "UTF-8".into(),
            bom: true,
            lossy,
        };
    }

    // 2. 嚴格 UTF-8
    if let Ok(s) = std::str::from_utf8(bytes) {
        return DecodeResult {
            text: s.to_string(),
            encoding: "UTF-8".into(),
            bom: false,
            eol: detect_eol(s).as_str().to_string(),
            lossy: 0,
        };
    }

    // 3. Big5 vs GB18030
    let (big5_text, big5_bad, _) = decode_with(BIG5, bytes);
    let (gb_text, gb_bad, _) = decode_with(GB18030, bytes);
    let big5_score = big5_bad * 100 + count_replacement(&big5_text);
    let gb_score = gb_bad * 100 + count_replacement(&gb_text);

    let (text, encoding) = if big5_score <= gb_score {
        (big5_text, "Big5")
    } else {
        (gb_text, "GB18030")
    };
    let lossy = count_replacement(&text);

    DecodeResult {
        eol: detect_eol(&text).as_str().to_string(),
        text,
        encoding: encoding.into(),
        bom: false,
        lossy,
    }
}

fn encoding_for(label: &str) -> &'static Encoding {
    match label.to_ascii_lowercase().as_str() {
        "big5" | "big-5" | "cp950" | "ms950" => BIG5,
        "gb18030" | "gbk" | "gb2312" => GB18030,
        _ => UTF_8,
    }
}

/// 依原檔參數編碼回位元組。
///
/// - `text`：目前編輯中的文字（可為任意換行風格）
/// - `encoding`：`detect` 回傳的編碼標籤
/// - `bom`：原檔是否有 BOM
/// - `eol`：`detect` 回傳的換行風格；`MIXED` 會被當成 CRLF 處理
pub fn encode(text: &str, encoding: &str, bom: bool, eol: &str) -> Vec<u8> {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let want_crlf = match eol {
        "CRLF" | "MIXED" => true,
        "CR" => true,
        _ => false,
    };
    let body = if eol == "CR" {
        normalized.replace('\n', "\r")
    } else if want_crlf {
        normalized.replace('\n', "\r\n")
    } else {
        normalized
    };

    let enc = encoding_for(encoding);
    let (bytes, _, _) = enc.encode(&body);
    let mut out = Vec::with_capacity(bytes.len() + 3);
    if bom && enc == UTF_8 {
        out.extend_from_slice(&BOM_UTF8);
    }
    out.extend_from_slice(&bytes);
    out
}

#[wasm_bindgen]
pub fn detect_and_decode(bytes: &[u8]) -> Result<JsValue, JsValue> {
    let result = detect(bytes);
    serde_wasm_bindgen::to_value(&result).map_err(|e| JsValue::from_str(&e.to_string()))
}

#[wasm_bindgen]
pub fn encode_with(text: &str, encoding: &str, bom: bool, eol: &str) -> Vec<u8> {
    encode(text, encoding, bom, eol)
}

#[wasm_bindgen]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_passthrough() {
        let src = "第一行\n第二行\n";
        let r = detect(src.as_bytes());
        assert_eq!(r.encoding, "UTF-8");
        assert_eq!(r.eol, "LF");
        assert_eq!(r.text, src);
        assert_eq!(encode(&r.text, &r.encoding, r.bom, &r.eol), src.as_bytes());
    }

    #[test]
    fn crlf_preserved() {
        let src = "a\r\nb\r\n";
        let r = detect(src.as_bytes());
        assert_eq!(r.eol, "CRLF");
        assert_eq!(encode(&r.text, &r.encoding, r.bom, &r.eol), src.as_bytes());
    }

    #[test]
    fn bom_preserved() {
        let mut src = vec![0xEF, 0xBB, 0xBF];
        src.extend_from_slice("中文".as_bytes());
        let r = detect(&src);
        assert!(r.bom);
        assert_eq!(encode(&r.text, &r.encoding, true, &r.eol), src);
    }

    #[test]
    fn big5_roundtrip() {
        // 「中文測試」的 Big5 位元組
        let src: Vec<u8> = vec![0xA4, 0xA4, 0xA4, 0xE5, 0xB4, 0xFA, 0xB8, 0xD5];
        let r = detect(&src);
        assert_eq!(r.encoding, "Big5");
        assert!(r.lossy == 0);
        assert_eq!(r.text, "中文測試");
        assert_eq!(encode(&r.text, &r.encoding, r.bom, &r.eol), src);
    }

    #[test]
    fn eol_detection() {
        assert_eq!(detect_eol("a\nb"), Eol::Lf);
        assert_eq!(detect_eol("a\r\nb"), Eol::Crlf);
        assert_eq!(detect_eol("a\rb"), Eol::Cr);
        assert_eq!(detect_eol("a\r\nb\nc"), Eol::Mixed);
        assert_eq!(detect_eol("no newline"), Eol::Lf);
    }
}
