// DocReader spike：驗證 Tauri 外殼（含 Android SAF）+ Rust WASM 核心。
//
// 目前支援：
// - TXT：編碼偵測（UTF-8 / Big5 / GB18030）、BOM 與換行保留
// - MD：編輯 + 即時預覽（Rust pulldown-cmark，raw HTML 轉義）

import initTextcodec, {
  detect_and_decode,
  encode_with,
  version as textcodecVersion,
} from "../pkg/textcodec/textcodec";
import initMdrender, {
  render_markdown,
  version as mdrenderVersion,
} from "../pkg/mdrender/mdrender";
import { createGateway, displayName } from "./io/gateway";

type DocKind = "txt" | "md";
type ViewMode = "edit" | "preview";

interface DocState {
  path: string | null;
  name: string;
  kind: DocKind;
  encoding: string;
  bom: boolean;
  eol: string;
  size: number;
  dirty: boolean;
}

const state: DocState = {
  path: null,
  name: "",
  kind: "txt",
  encoding: "UTF-8",
  bom: false,
  eol: "LF",
  size: 0,
  dirty: false,
};

const $ = <T extends HTMLElement>(id: string): T =>
  document.getElementById(id) as T;

const editor = $<HTMLTextAreaElement>("editor");
const preview = $<HTMLElement>("preview");
const workspace = $<HTMLElement>("workspace");
const viewToggle = $<HTMLElement>("view-toggle");
const btnOpen = $<HTMLButtonElement>("btn-open");
const btnSave = $<HTMLButtonElement>("btn-save");
const btnSaveAs = $<HTMLButtonElement>("btn-saveas");
const btnTest = $<HTMLButtonElement>("btn-test");
const logEl = $<HTMLElement>("log");

const gateway = createGateway();

function log(msg: string, kind: "ok" | "err" | "" = ""): void {
  const line = document.createElement("div");
  if (kind) line.className = kind;
  line.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
  logEl.prepend(line);
  console.log(msg);
}

function fmtSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function isMarkdownName(name: string): boolean {
  return /\.(md|markdown|mdown|mkd)$/i.test(name);
}

function refreshInfo(): void {
  $("info-name").textContent = state.name || "尚未開啟檔案";
  $("info-kind").textContent = state.name
    ? state.kind === "md"
      ? "Markdown"
      : "純文字"
    : "";
  $("info-encoding").textContent = state.name
    ? `${state.encoding}${state.bom ? " (BOM)" : ""}`
    : "";
  $("info-eol").textContent = state.name ? state.eol : "";
  $("info-size").textContent = state.name
    ? `${fmtSize(state.size)}${state.dirty ? " → 已修改" : ""}`
    : "";
  $("info-dirty").textContent = state.dirty ? "●" : "";
  btnSave.disabled = !state.name;
  btnSaveAs.disabled = !state.name;
  document.title = `${state.dirty ? "*" : ""}${state.name || "DocReader Editor"}`;
}

function setKind(kind: DocKind): void {
  state.kind = kind;
  workspace.dataset.mode = kind;
  viewToggle.hidden = kind !== "md";
  if (kind === "md") {
    setView("edit");
    renderPreview();
  } else {
    preview.replaceChildren();
  }
}

function setView(view: ViewMode): void {
  workspace.dataset.view = view;
  for (const btn of viewToggle.querySelectorAll("button")) {
    btn.classList.toggle("active", btn.dataset.view === view);
  }
  if (view === "preview") renderPreview();
}

let previewTimer: number | undefined;

function schedulePreview(): void {
  if (state.kind !== "md") return;
  window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(renderPreview, 150);
}

function renderPreview(): void {
  if (state.kind !== "md") return;
  try {
    preview.innerHTML = render_markdown(editor.value);
  } catch (e) {
    log(`預覽渲染失敗：${String(e)}`, "err");
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function openFile(): Promise<void> {
  try {
    const file = await gateway.openText();
    if (!file) return;
    const result = detect_and_decode(file.bytes);
    editor.value = result.text;
    state.path = file.path || null;
    state.name = file.name;
    state.encoding = result.encoding;
    state.bom = result.bom;
    state.eol = result.eol;
    state.size = file.bytes.length;
    state.dirty = false;
    setKind(isMarkdownName(file.name) ? "md" : "txt");
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}, 編碼 ${result.encoding}` +
        `${result.bom ? "(BOM)" : ""}, 換行 ${result.eol}` +
        `${result.lossy ? `, 解碼異常 ${result.lossy} 字元` : ""}`,
      result.lossy ? "err" : "ok",
    );
  } catch (e) {
    log(`開啟失敗：${String(e)}`, "err");
  }
}

async function saveFile(forceAs: boolean): Promise<void> {
  if (!state.name) return;
  try {
    const bytes = encode_with(editor.value, state.encoding, state.bom, state.eol);
    const target = await gateway.save(state.path, state.name, bytes, forceAs);
    if (target === null) {
      log("已取消存檔");
      return;
    }
    if (target) {
      state.path = target;
      // 只在「另存新檔」時更新檔名：
      // Android 的 content:// URI 取不到真實檔名，重算會把 plugin 提供的
      // DISPLAY_NAME 蓋成 document id（例：1000040345）。
      if (forceAs) state.name = displayName(target);
    }
    state.size = bytes.length;
    state.dirty = false;
    refreshInfo();
    log(
      `已存檔 ${state.name} — ${fmtSize(bytes.length)}${gateway.kind === "browser" ? "（瀏覽器僅能下載副本）" : ""}`,
      "ok",
    );
  } catch (e) {
    log(`存檔失敗：${String(e)}`, "err");
  }
}

interface CodecCase {
  label: string;
  bytes: number[];
  expectText: string;
  expectEncoding: string;
  expectEol: string;
  expectBom: boolean;
}

// Big5：「中文測試\r\n第二行」的位元組
const BIG5_SAMPLE = [0xa4, 0xa4, 0xa4, 0xe5, 0xb4, 0xfa, 0xb8, 0xd5, 0x0d, 0x0a, 0xb2, 0xc4, 0xa4, 0x47, 0xa6, 0xe6];

const CODEC_CASES: CodecCase[] = [
  {
    label: "UTF-8 / LF",
    bytes: [...new TextEncoder().encode("第一行\n第二行\n")],
    expectText: "第一行\n第二行\n",
    expectEncoding: "UTF-8",
    expectEol: "LF",
    expectBom: false,
  },
  {
    label: "UTF-8 / CRLF",
    bytes: [...new TextEncoder().encode("第一行\r\n第二行\r\n")],
    expectText: "第一行\r\n第二行\r\n",
    expectEncoding: "UTF-8",
    expectEol: "CRLF",
    expectBom: false,
  },
  {
    label: "UTF-8 / BOM",
    bytes: [0xef, 0xbb, 0xbf, ...new TextEncoder().encode("含 BOM 的中文")],
    expectText: "含 BOM 的中文",
    expectEncoding: "UTF-8",
    expectEol: "LF",
    expectBom: true,
  },
  {
    label: "Big5 / CRLF",
    bytes: BIG5_SAMPLE,
    expectText: "中文測試\r\n第二行",
    expectEncoding: "Big5",
    expectEol: "CRLF",
    expectBom: false,
  },
];

interface MarkdownCase {
  label: string;
  src: string;
  must: string[];
  mustNot: string[];
}

const MARKDOWN_CASES: MarkdownCase[] = [
  {
    label: "標題與段落",
    src: "# 標題\n\n內文",
    must: ["<h1>標題</h1>", "<p>內文</p>"],
    mustNot: [],
  },
  {
    label: "表格",
    src: "| a | b |\n|---|---|\n| 1 | 2 |",
    must: ["<table>", "<td>1</td>"],
    mustNot: [],
  },
  {
    label: "任務清單",
    src: "- [x] 完成\n- [ ] 未完成",
    must: ["type=\"checkbox\"", "checked"],
    mustNot: [],
  },
  {
    label: "raw HTML 轉義",
    src: "<script>alert(1)</script>",
    must: ["&lt;script&gt;"],
    mustNot: ["<script"],
  },
];

function runSelfTest(): void {
  log(
    `WASM textcodec v${textcodecVersion()} / mdrender v${mdrenderVersion()}，外殼 ${gateway.kind}`,
  );

  let pass = 0;
  for (const c of CODEC_CASES) {
    const src = new Uint8Array(c.bytes);
    try {
      const r = detect_and_decode(src);
      const problems: string[] = [];
      if (r.text !== c.expectText) {
        problems.push(`文字不符(${JSON.stringify(r.text).slice(0, 40)})`);
      }
      if (r.encoding !== c.expectEncoding) problems.push(`編碼=${r.encoding}`);
      if (r.eol !== c.expectEol) problems.push(`換行=${r.eol}`);
      if (r.bom !== c.expectBom) problems.push(`BOM=${r.bom}`);

      const back = encode_with(r.text, r.encoding, r.bom, r.eol);
      if (!bytesEqual(back, src)) {
        problems.push(`回存位元組不符(${back.length}/${src.length})`);
      }

      if (problems.length === 0) {
        pass++;
        log(`  ✔ 編碼 ${c.label}`, "ok");
      } else {
        log(`  ✘ 編碼 ${c.label} — ${problems.join(", ")}`, "err");
      }
    } catch (e) {
      log(`  ✘ 編碼 ${c.label} — 例外：${String(e)}`, "err");
    }
  }

  for (const c of MARKDOWN_CASES) {
    try {
      const html = render_markdown(c.src);
      const missing = c.must.filter((m) => !html.includes(m));
      const leaked = c.mustNot.filter((m) => html.includes(m));
      if (missing.length === 0 && leaked.length === 0) {
        pass++;
        log(`  ✔ Markdown ${c.label}`, "ok");
      } else {
        const detail = [
          missing.length ? `缺少 ${missing.join("/")}` : "",
          leaked.length ? `不該出現 ${leaked.join("/")}` : "",
        ]
          .filter(Boolean)
          .join(", ");
        log(`  ✘ Markdown ${c.label} — ${detail}`, "err");
      }
    } catch (e) {
      log(`  ✘ Markdown ${c.label} — 例外：${String(e)}`, "err");
    }
  }

  const total = CODEC_CASES.length + MARKDOWN_CASES.length;
  log(`自我測試 ${pass}/${total} 通過`, pass === total ? "ok" : "err");
}

editor.addEventListener("input", () => {
  if (!state.dirty) {
    state.dirty = true;
    refreshInfo();
  }
  schedulePreview();
});

viewToggle.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest("button");
  const view = btn?.dataset.view as ViewMode | undefined;
  if (view) setView(view);
});

btnOpen.addEventListener("click", () => void openFile());
btnSave.addEventListener("click", () => void saveFile(false));
btnSaveAs.addEventListener("click", () => void saveFile(true));
btnTest.addEventListener("click", runSelfTest);

window.addEventListener("beforeunload", (e) => {
  if (state.dirty) e.preventDefault();
});

async function boot(): Promise<void> {
  refreshInfo();
  setKind("txt");
  try {
    await initTextcodec();
    await initMdrender();
    log(
      `WASM 核心載入完成（textcodec v${textcodecVersion()}、mdrender v${mdrenderVersion()}）`,
      "ok",
    );
  } catch (e) {
    log(`WASM 載入失敗：${String(e)}`, "err");
  }
  log(`外殼：${gateway.kind}（可用「自我測試」驗證核心）`);
  runSelfTest();
}

void boot();
