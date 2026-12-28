// 編譯所有 Rust → WASM 模組。
// 搜尋順序：M 槽可攜工具 → 使用者 cargo bin → PATH。
//
// 每個 crate 輸出到自己的子目錄（core/pkg/<name>），避免互相覆寫
// wasm-pack 產生的 package.json。

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const CRATES = ["textcodec", "mdrender", "docx-text", "odf-read", "xlsx-io", "pptx-text", "epub-read"];

const candidates = [
  "M:\\dev\\tools\\wasm-pack\\wasm-pack.exe",
  path.join(process.env.USERPROFILE ?? "", ".cargo", "bin", "wasm-pack.exe"),
  "wasm-pack",
];

function resolveWasmPack() {
  for (const c of candidates) {
    if (c === "wasm-pack") return c;
    if (existsSync(c)) return c;
  }
  return "wasm-pack";
}

const bin = resolveWasmPack();
let failed = 0;

for (const name of CRATES) {
  const args = [
    "build",
    `crates/${name}`,
    "--target",
    "web",
    "--release",
    "--out-dir",
    `../../pkg/${name}`,
    "--out-name",
    name,
  ];
  console.log(`[wasm] ${bin} ${args.join(" ")}`);
  const r = spawnSync(bin, args, { stdio: "inherit", shell: false });
  if (r.error) {
    console.error(`[wasm] 找不到 wasm-pack，請安裝或放到 M:\\dev\\tools\\wasm-pack\\`);
    console.error(String(r.error));
    process.exit(1);
  }
  if (r.status !== 0) {
    console.error(`[wasm] ${name} 建置失敗（exit ${r.status}）`);
    failed++;
  }
}

process.exit(failed === 0 ? 0 : 1);
