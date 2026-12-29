import { defineConfig, type Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pdfjsWasmDir = fileURLToPath(new URL("./node_modules/pdfjs-dist/wasm", import.meta.url));

// pdf.js 6 的 CCITT／JBIG2 掃描圖需要 WASM 解碼檔；把 pdfjs-dist/wasm 整個資料夾
// 以 /pdfjs-wasm/ 提供（dev 直接讀 node_modules，build 輸出到 dist/pdfjs-wasm/）。
function pdfjsWasmAssets(): Plugin {
  return {
    name: "pdfjs-wasm-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs-wasm", (req, res, next) => {
        let raw: string;
        try {
          raw = decodeURIComponent((req.url ?? "").split("?")[0])
            .replace(/^\/+/, "")
            .replace(/^pdfjs-wasm\//, "");
        } catch {
          next();
          return;
        }
        const name = path.basename(raw);
        if (!name || name !== raw) {
          next();
          return;
        }
        const file = path.join(pdfjsWasmDir, name);
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
          next();
          return;
        }
        res.setHeader(
          "Content-Type",
          name.endsWith(".wasm")
            ? "application/wasm"
            : name.endsWith(".js")
              ? "text/javascript"
              : "application/octet-stream",
        );
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      if (!fs.existsSync(pdfjsWasmDir)) {
        this.warn(`找不到 pdf.js wasm 目錄：${pdfjsWasmDir}（掃描型 PDF 圖片可能無法解碼）`);
        return;
      }
      for (const name of fs.readdirSync(pdfjsWasmDir)) {
        const file = path.join(pdfjsWasmDir, name);
        if (!fs.statSync(file).isFile()) continue;
        this.emitFile({
          type: "asset",
          fileName: `pdfjs-wasm/${name}`,
          source: fs.readFileSync(file),
        });
      }
    },
  };
}

// Tauri 需要固定 port 且不可自動換 port
export default defineConfig({
  clearScreen: false,
  plugins: [pdfjsWasmAssets()],
  server: {
    port: 5173,
    strictPort: true,
    host: "0.0.0.0",
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
  },
});
