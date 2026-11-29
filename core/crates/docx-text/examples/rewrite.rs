// 最小驗證：讀入 Word 產生的 docx，替換一段，輸出成新檔。
//
// 執行：cargo run --example rewrite
// 輸出：docs/evidence/sample-edited.docx（路徑相對於專案根目錄）

use std::fs;
use std::path::Path;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let input = root.join("docs/fixtures/sample.docx");
    let output = root.join("docs/evidence/sample-edited.docx");

    let bytes = fs::read(&input)?;
    println!("輸入：{} （{} bytes）", input.display(), bytes.len());

    let before = docx_text::paragraphs(&bytes)?;
    println!("共 {} 段：", before.len());
    for p in &before {
        println!("  [{}] {}", p.index, p.text);
    }

    // 只改第 1 段（0 起算）的第二段，其餘段落不應變動
    let updated = docx_text::replace_paragraph(&bytes, 1, "這一行是替換後的第二段：中文與 English 混排。")?;
    fs::write(&output, &updated)?;

    let after = docx_text::paragraphs(&updated)?;
    println!("\n輸出：{} （{} bytes）", output.display(), updated.len());
    for p in &after {
        println!("  [{}] {}", p.index, p.text);
    }

    let changed: Vec<u32> = before
        .iter()
        .zip(after.iter())
        .filter(|(a, b)| a.text != b.text)
        .map(|(a, _)| a.index)
        .collect();
    println!("\n有變動的段落：{:?}", changed);
    Ok(())
}
