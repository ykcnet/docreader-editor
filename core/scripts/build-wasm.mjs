// 找得到 wasm-pack 就編譯 Rust → WASM。
// 搜尋順序：PATH → M 槽可攜工具 → 常見 cargo bin。

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const candidates = [
  "wasm-pack",
  "M:\\dev\\tools\\wasm-pack\\wasm-pack.exe",
  path.join(process.env.USERPROFILE ?? "", ".cargo", "bin", "wasm-pack.exe"),
];

function resolveWasmPack() {
  for (const c of candidates) {
    if (c === "wasm-pack") continue;
    if (existsSync(c)) return c;
  }
  return "wasm-pack"; // 交給 PATH，失敗時會有明確錯誤
}

const bin = resolveWasmPack();
const args = [
  "build",
  "crates/textcodec",
  "--target",
  "web",
  "--release",
  "--out-dir",
  "../../pkg",
  "--out-name",
  "textcodec",
];

console.log(`[wasm] ${bin} ${args.join(" ")}`);
const r = spawnSync(bin, args, { stdio: "inherit", shell: false });
if (r.error) {
  console.error("[wasm] 找不到 wasm-pack，請安裝或放到 M:\\dev\\tools\\wasm-pack\\");
  console.error(String(r.error));
  process.exit(1);
}
process.exit(r.status ?? 1);
