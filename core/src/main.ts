// DocReader spike：Tauri 外殼（Windows / Android）+ Rust WASM 核心。
//
// 支援：
// - TXT：編碼偵測（UTF-8 / Big5 / GB18030）、BOM 與換行保留
// - MD：編輯 + 即時預覽（Rust pulldown-cmark，raw HTML 轉義）
// - PDF：唯讀閱讀（PDF.js，連續／單頁、縮放、頁碼）

import initTextcodec, {
  detect_and_decode,
  encode_with,
  version as textcodecVersion,
} from "../pkg/textcodec/textcodec";
import initMdrender, {
  render_markdown,
  version as mdrenderVersion,
} from "../pkg/mdrender/mdrender";
import initDocx, {
  list_paragraphs,
  replace_paragraph_text,
  version as docxVersion,
} from "../pkg/docx-text/docx-text";
import initOdf, {
  odf_kind,
  odt_paragraphs_js,
  ods_sheets_js,
  odp_slides_js,
  version as odfVersion,
} from "../pkg/odf-read/odf-read";
import { confirmOpen, createGateway, displayName } from "./io/gateway";
import {
  contextFor,
  createId,
  loadAnnotations,
  saveAnnotations,
  type AnnotContext,
  type Annotation,
  type HighlightAnnot,
  type NoteAnnot,
  type Rect,
} from "./annotations/annotations";
import type { PdfMode, PdfViewer } from "./viewers/pdf";

type DocKind = "txt" | "md" | "pdf" | "docx" | "odf";
type ViewMode = "edit" | "preview";

interface DocxParagraph {
  index: number;
  text: string;
  original: string;
}

/** PDF 超過這個大小就先提醒使用者 */
const LARGE_PDF_BYTES = 100 * 1024 * 1024;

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
const pdfView = $<HTMLElement>("pdf-view");
const docxView = $<HTMLElement>("docx-view");
const odfView = $<HTMLElement>("odf-view");
const pdfControls = $<HTMLElement>("pdf-controls");
const pdfPageInput = $<HTMLInputElement>("pdf-page-input");
const pdfPageTotal = $<HTMLElement>("pdf-page-total");
const pdfZoomLabel = $<HTMLElement>("pdf-zoom-label");
const btnOpen = $<HTMLButtonElement>("btn-open");
const btnSave = $<HTMLButtonElement>("btn-save");
const btnSaveAs = $<HTMLButtonElement>("btn-saveas");
const btnTest = $<HTMLButtonElement>("btn-test");
const logEl = $<HTMLElement>("log");

const gateway = createGateway();
let viewer: PdfViewer | null = null;
let autoFit = true;

/** DOCX：原始位元組與段落模型 */
let docxBytes: Uint8Array | null = null;
let docxParagraphs: DocxParagraph[] = [];

/** PDF 標註 */
let annotCtx: AnnotContext | null = null;
let annotations: Annotation[] = [];
let noteMode = false;
let highlightMode = false;
let dragStart: { page: number; x: number; y: number } | null = null;
let dragEl: HTMLElement | null = null;
let editingNoteId: string | null = null;
let pendingNotePos: { page: number; x: number; y: number } | null = null;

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

function detectKind(name: string): DocKind {
  if (/\.pdf$/i.test(name)) return "pdf";
  if (/\.docx$/i.test(name)) return "docx";
  if (/\.(odt|ott|ods|ots|odp|otp)$/i.test(name)) return "odf";
  if (/\.(md|markdown|mdown|mkd)$/i.test(name)) return "md";
  return "txt";
}

function refreshInfo(): void {
  const label =
    state.kind === "pdf"
      ? "PDF"
      : state.kind === "docx"
        ? "Word 文件"
        : state.kind === "odf"
          ? "LibreOffice"
          : state.kind === "md"
            ? "Markdown"
            : "純文字";
  const plain = state.kind === "txt" || state.kind === "md";
  $("info-name").textContent = state.name || "尚未開啟檔案";
  $("info-kind").textContent = state.name ? label : "";
  $("info-encoding").textContent =
    !state.name || !plain
      ? ""
      : `${state.encoding}${state.bom ? " (BOM)" : ""}`;
  $("info-eol").textContent = state.name && plain ? state.eol : "";
  const extra =
    state.kind === "docx" && docxParagraphs.length
      ? ` · ${docxParagraphs.length} 段`
      : "";
  $("info-size").textContent = state.name
    ? `${fmtSize(state.size)}${extra}${state.dirty ? " → 已修改" : ""}`
    : "";
  $("info-dirty").textContent = state.dirty ? "●" : "";
  btnSave.disabled = !state.name || state.kind === "pdf" || state.kind === "odf";
  btnSaveAs.disabled = !state.name;
  document.title = `${state.dirty ? "*" : ""}${state.name || "DocReader Editor"}`;
}

function setKind(kind: DocKind): void {
  const previous = state.kind;
  state.kind = kind;
  workspace.dataset.mode = kind;
  viewToggle.hidden = kind !== "md";
  pdfControls.hidden = kind !== "pdf";

  if (kind !== "pdf" && previous === "pdf") {
    viewer?.destroy();
    viewer = null;
  }

  if (kind === "md") {
    setView("edit");
    renderPreview();
  } else {
    preview.replaceChildren();
  }

  if (kind !== "docx") {
    docxBytes = null;
    docxParagraphs = [];
  }
  if (kind !== "odf") {
    odfView.replaceChildren();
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

function updatePdfControls(page: number, total: number, scale: number): void {
  pdfPageInput.value = String(page);
  pdfPageTotal.textContent = String(total);
  pdfZoomLabel.textContent = `${Math.round(scale * 100)}%`;
  $<HTMLButtonElement>("pdf-prev").disabled = page <= 1;
  $<HTMLButtonElement>("pdf-next").disabled = page >= total;
}

async function openPdf(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  if (file.bytes.length >= LARGE_PDF_BYTES) {
    const mb = (file.bytes.length / 1024 / 1024).toFixed(0);
    const ok = await confirmOpen(
      `這個 PDF 有 ${mb} MB，開啟後可能佔用大量記憶體並讓裝置變慢。要繼續嗎？`,
    );
    if (!ok) {
      log(`已取消開啟 ${file.name}（${mb} MB）`);
      return;
    }
  }

  state.path = file.path || null;
  state.name = file.name;
  state.size = file.bytes.length;
  state.dirty = false;
  setKind("pdf");
  refreshInfo();
  pdfSearch.value = "";
  pdfSearchCount.textContent = "";

  const started = performance.now();
  try {
    if (!viewer) {
      const { PdfViewer } = await import("./viewers/pdf");
      viewer = new PdfViewer(pdfView, {
        onTotal: (total) => updatePdfControls(1, total, viewer?.zoom ?? 1),
        onPageChange: (page) =>
          updatePdfControls(page, viewer?.total ?? 0, viewer?.zoom ?? 1),
        onScale: (scale) =>
          updatePdfControls(viewer?.page ?? 1, viewer?.total ?? 0, scale),
        onError: (message) => log(message, "err"),
        onPageRendered: (page, container) => renderAnnotLayer(page, container),
        // 診斷輸出：僅在網址帶 #debug 時顯示，避免一般使用被洗版
        onDebug: (message) => {
          if (location.hash === "#debug") log(`[pdf] ${message}`);
        },
      });
    }
    await viewer.load(file.bytes);
    autoFit = true;
    lastPdfWidth = pdfView.clientWidth;
    viewer.setMode("scroll");
    updatePdfControls(1, viewer.total, viewer.zoom);

    annotCtx = contextFor(file);
    annotations = await loadAnnotations(annotCtx);
    updateAnnotCount();
    setNoteMode(false);
    setHighlightMode(false);
    if (annotations.length) {
      for (let p = 1; p <= viewer.total; p++) repaintPage(p);
    }
    const ms = Math.round(performance.now() - started);
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}，共 ${viewer.total} 頁（${ms} ms）`,
      "ok",
    );
    if (location.hash === "#debug") {
      log(
        `[layout] vw=${window.innerWidth} dpr=${window.devicePixelRatio} body=${document.body.scrollWidth} ctl=${Math.round($("pdf-controls").getBoundingClientRect().width)}`,
      );
    }
  } catch (e) {
    log(`PDF 開啟失敗：${String(e)}`, "err");
  }
}

// ---------- DOCX ----------

function renderDocxList(editing: number | null = null): void {
  const hint = document.createElement("div");
  hint.className = "docx-hint";
  hint.textContent = `共 ${docxParagraphs.length} 段；點段落即可編輯，套用後要記得存檔。`;

  const frag = document.createDocumentFragment();
  frag.appendChild(hint);

  for (const p of docxParagraphs) {
    const item = document.createElement("div");
    item.className = `docx-item${editing === p.index ? " editing" : ""}`;
    item.dataset.index = String(p.index);

    const idx = document.createElement("span");
    idx.className = "docx-idx";
    idx.textContent = String(p.index + 1);
    item.appendChild(idx);

    if (editing === p.index) {
      const ta = document.createElement("textarea");
      ta.className = "docx-input";
      ta.value = p.text;
      ta.spellcheck = false;
      item.appendChild(ta);

      const actions = document.createElement("div");
      actions.className = "docx-actions";
      const apply = document.createElement("button");
      apply.type = "button";
      apply.className = "primary";
      apply.dataset.act = "apply";
      apply.textContent = "套用";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.dataset.act = "cancel";
      cancel.textContent = "取消";
      actions.append(apply, cancel);
      item.appendChild(actions);

      queueMicrotask(() => {
        ta.focus();
        ta.setSelectionRange(ta.value.length, ta.value.length);
      });
    } else {
      const text = document.createElement("div");
      text.className = "docx-text";
      text.textContent = p.text;
      item.appendChild(text);
    }

    frag.appendChild(item);
  }

  docxView.replaceChildren(frag);
}

function docxHasChanges(): boolean {
  return docxParagraphs.some((p) => p.text !== p.original);
}

async function openDocx(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  try {
    const list = list_paragraphs(file.bytes);
    docxBytes = file.bytes;
    docxParagraphs = (list as DocxParagraph[]).map((p) => ({
      index: p.index,
      text: p.text,
      original: p.text,
    }));
    state.path = file.path || null;
    state.name = file.name;
    state.size = file.bytes.length;
    state.dirty = false;
    setKind("docx");
    renderDocxList();
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}，共 ${list.length} 段`,
      "ok",
    );
  } catch (e) {
    log(`DOCX 開啟失敗：${String(e)}`, "err");
  }
}

async function saveDocx(forceAs: boolean): Promise<void> {
  if (!docxBytes) return;
  try {
    let bytes = docxBytes;
    let applied = 0;
    for (const p of docxParagraphs) {
      if (p.text !== p.original) {
        bytes = replace_paragraph_text(bytes, p.index, p.text);
        applied++;
      }
    }
    if (applied === 0 && !forceAs) {
      log("沒有變更，未寫入檔案");
      return;
    }
    const target = await gateway.save(state.path, state.name, bytes, forceAs);
    if (target === null) {
      log("已取消存檔");
      return;
    }
    if (target) {
      state.path = target;
      if (forceAs) state.name = displayName(target);
    }
    docxBytes = bytes;
    for (const p of docxParagraphs) p.original = p.text;
    state.size = bytes.length;
    state.dirty = false;
    refreshInfo();
    log(
      `已存檔 ${state.name} — ${fmtSize(bytes.length)}，更新 ${applied} 段${gateway.kind === "browser" ? "（瀏覽器僅能下載副本）" : ""}`,
      "ok",
    );
  } catch (e) {
    log(`存檔失敗：${String(e)}`, "err");
  }
}

docxView.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const item = target.closest(".docx-item") as HTMLElement | null;
  if (!item) return;
  const index = Number(item.dataset.index);
  const act = target.dataset.act;

  if (act === "apply") {
    const ta = item.querySelector("textarea");
    const p = docxParagraphs.find((x) => x.index === index);
    if (ta && p) {
      p.text = ta.value;
      state.dirty = docxHasChanges();
      refreshInfo();
    }
    renderDocxList();
    return;
  }

  if (act === "cancel") {
    renderDocxList();
    return;
  }

  if (!item.classList.contains("editing")) {
    renderDocxList(index);
  }
});

docxView.addEventListener("keydown", (e) => {
  const ta = e.target as HTMLElement;
  if (!ta.classList.contains("docx-input")) return;
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    const item = ta.closest(".docx-item") as HTMLElement | null;
    const apply = item?.querySelector<HTMLButtonElement>('[data-act="apply"]');
    apply?.click();
  } else if (e.key === "Escape") {
    e.preventDefault();
    const item = ta.closest(".docx-item") as HTMLElement | null;
    const cancel = item?.querySelector<HTMLButtonElement>('[data-act="cancel"]');
    cancel?.click();
  }
});

// ---------- PDF 標註 ----------

function updateAnnotCount(): void {
  const el = $("annot-count");
  el.textContent = annotations.length ? `${annotations.length} 個標註` : "";
}

function renderAnnotLayer(page: number, container: HTMLElement): void {
  container
    .querySelectorAll(".pdf-annot-layer")
    .forEach((n) => n.remove());
  const items = annotations.filter((a) => a.page === page);
  if (!items.length) return;

  const layer = document.createElement("div");
  layer.className = "pdf-annot-layer";

  for (const a of items) {
    if (a.type === "highlight") {
      for (const r of a.rects) {
        const d = document.createElement("div");
        d.className = `pdf-annot-highlight${a.color === "yellow" ? "" : ` ${a.color}`}`;
        d.style.left = `${r.x * 100}%`;
        d.style.top = `${r.y * 100}%`;
        d.style.width = `${r.w * 100}%`;
        d.style.height = `${r.h * 100}%`;
        d.dataset.id = a.id;
        d.title = a.text.slice(0, 120);
        layer.appendChild(d);
      }
    } else {
      const d = document.createElement("div");
      d.className = "pdf-annot-note";
      d.textContent = "✎";
      d.style.left = `${a.x * 100}%`;
      d.style.top = `${a.y * 100}%`;
      d.dataset.id = a.id;
      d.title = a.text.slice(0, 120);
      layer.appendChild(d);
    }
  }

  container.appendChild(layer);
}

function repaintPage(page: number): void {
  const container = pdfView.querySelector(
    `.pdf-page[data-page="${page}"]`,
  ) as HTMLElement | null;
  if (container && container.querySelector("canvas")) {
    renderAnnotLayer(page, container);
  }
}

async function persistAnnotations(): Promise<void> {
  if (!annotCtx) return;
  const target = await saveAnnotations(annotCtx, annotations);
  if (target === "failed") {
    log("標註儲存失敗", "err");
  } else if (target === "local") {
    log(`標註已存在本機（${annotations.length} 個）`);
  }
}

/** 從文字層取出被矩形覆蓋的文字（錨定摘要用） */
function textInside(pageEl: HTMLElement, rect: Rect): string {
  const box = pageEl.getBoundingClientRect();
  const abs = {
    left: box.left + rect.x * box.width,
    top: box.top + rect.y * box.height,
    right: box.left + (rect.x + rect.w) * box.width,
    bottom: box.top + (rect.y + rect.h) * box.height,
  };
  const parts: string[] = [];
  for (const span of pageEl.querySelectorAll(".textLayer span")) {
    const r = span.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const covered =
      Math.max(0, Math.min(r.right, abs.right) - Math.max(r.left, abs.left)) *
      Math.max(0, Math.min(r.bottom, abs.bottom) - Math.max(r.top, abs.top));
    if (covered > r.width * r.height * 0.35) {
      parts.push(span.textContent ?? "");
    }
  }
  return parts.join("").slice(0, 500);
}

function closeNoteModal(): void {
  $("annot-modal").hidden = true;
  editingNoteId = null;
  pendingNotePos = null;
}

function openNoteModal(
  page: number,
  x: number,
  y: number,
  existing?: NoteAnnot,
): void {
  editingNoteId = existing?.id ?? null;
  pendingNotePos = existing ? null : { page, x, y };
  $("annot-title").textContent = existing ? "編輯備註" : "新增備註";
  $<HTMLTextAreaElement>("annot-input").value = existing?.text ?? "";
  $("annot-delete").hidden = !existing;
  $("annot-modal").hidden = false;
  $<HTMLTextAreaElement>("annot-input").focus();
}

async function onAnnotClick(id: string): Promise<void> {
  const annot = annotations.find((a) => a.id === id);
  if (!annot) return;

  if (annot.type === "highlight") {
    const ok = await confirmOpen(`刪除這個螢光標註？\n\n${annot.text.slice(0, 120)}`);
    if (!ok) return;
    annotations = annotations.filter((a) => a.id !== id);
    await persistAnnotations();
    repaintPage(annot.page);
    updateAnnotCount();
    return;
  }

  openNoteModal(annot.page, annot.x, annot.y, annot);
}

function setNoteMode(on: boolean): void {
  noteMode = on;
  workspace.classList.toggle("note-mode", on);
  $("btn-annot-note").classList.toggle("active", on);
}

// ---------- ODF（LibreOffice，唯讀） ----------

interface OdtPara {
  index: number;
  text: string;
  level: number;
}

interface OdsCell {
  text: string;
  value_type: string;
}

interface OdsSheet {
  name: string;
  rows: OdsCell[][];
}

interface OdpSlide {
  index: number;
  name: string;
  texts: string[];
}

async function openOdf(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  try {
    const kindName = odf_kind(file.bytes);
    state.path = file.path || null;
    state.name = file.name;
    state.size = file.bytes.length;
    state.dirty = false;
    setKind("odf");
    renderOdf(kindName, file.bytes);
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}（${kindName === "text" ? "ODT" : kindName === "spreadsheet" ? "ODS" : kindName === "presentation" ? "ODP" : "未知"}，唯讀）`,
      "ok",
    );
  } catch (e) {
    log(`ODF 開啟失敗：${String(e)}`, "err");
  }
}

function renderOdf(kindName: string, bytes: Uint8Array): void {
  if (kindName === "text") {
    const paras = odt_paragraphs_js(bytes) as OdtPara[];
    const frag = document.createDocumentFragment();
    for (const p of paras) {
      const el = document.createElement("div");
      el.className = "odf-para" + (p.level ? ` odf-h${Math.min(p.level, 4)}` : "");
      el.textContent = p.text || " ";
      frag.appendChild(el);
    }
    odfView.replaceChildren(frag);
    return;
  }

  if (kindName === "spreadsheet") {
    const sheets = ods_sheets_js(bytes) as OdsSheet[];
    if (!sheets.length) {
      odfView.textContent = "（沒有工作表）";
      return;
    }
    const frag = document.createDocumentFragment();

    if (sheets.length > 1) {
      const tabs = document.createElement("div");
      tabs.className = "odf-tabs";
      sheets.forEach((s, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "odf-tab" + (i === 0 ? " active" : "");
        b.dataset.sheet = String(i);
        b.textContent = s.name;
        tabs.appendChild(b);
      });
      frag.appendChild(tabs);
    }

    const holder = document.createElement("div");
    holder.id = "odf-sheet-holder";
    const renderSheet = (idx: number) => {
      const sheet = sheets[idx];
      const table = document.createElement("table");
      table.className = "odf-table";
      for (const row of sheet.rows) {
        const tr = document.createElement("tr");
        for (const cell of row) {
          const td = document.createElement("td");
          if (cell.value_type === "float" || cell.value_type === "percentage" || cell.value_type === "currency") {
            td.className = "num";
          }
          td.textContent = cell.text;
          tr.appendChild(td);
        }
        table.appendChild(tr);
      }
      holder.replaceChildren(table);
    };
    renderSheet(0);
    frag.appendChild(holder);
    odfView.replaceChildren(frag);

    frag.querySelector(".odf-tabs")?.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest(".odf-tab") as HTMLElement | null;
      if (!btn) return;
      const idx = Number(btn.dataset.sheet);
      for (const b of odfView.querySelectorAll(".odf-tab")) {
        b.classList.toggle("active", b === btn);
      }
      renderSheet(idx);
    });
    return;
  }

  if (kindName === "presentation") {
    const slides = odp_slides_js(bytes) as OdpSlide[];
    const frag = document.createDocumentFragment();
    for (const s of slides) {
      const card = document.createElement("div");
      card.className = "odf-slide";
      const title = document.createElement("div");
      title.className = "odf-slide-title";
      title.textContent = `${s.index + 1}. ${s.name}`;
      card.appendChild(title);
      for (const text of s.texts) {
        const p = document.createElement("p");
        p.textContent = text;
        card.appendChild(p);
      }
      frag.appendChild(card);
    }
    odfView.replaceChildren(frag);
    return;
  }

  odfView.textContent = "（不支援的 OpenDocument 類型）";
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function openFile(): Promise<void> {
  try {
    const file = await gateway.openFile();
    if (!file) return;
    await handleOpenedFile(file);
  } catch (e) {
    log(`開啟失敗：${String(e)}`, "err");
  }
}

/** 依副檔名分派給對應的檢視器 */
async function handleOpenedFile(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  const kind = detectKind(file.name);
  if (kind === "pdf") {
    await openPdf(file);
    return;
  }
  if (kind === "docx") {
    await openDocx(file);
    return;
  }
  if (kind === "odf") {
    await openOdf(file);
    return;
  }

  const result = detect_and_decode(file.bytes);
  editor.value = result.text;
  state.path = file.path || null;
  state.name = file.name;
  state.encoding = result.encoding;
  state.bom = result.bom;
  state.eol = result.eol;
  state.size = file.bytes.length;
  state.dirty = false;
  setKind(kind);
  refreshInfo();
  log(
    `開啟 ${file.name} — ${fmtSize(file.bytes.length)}, 編碼 ${result.encoding}` +
      `${result.bom ? "(BOM)" : ""}, 換行 ${result.eol}` +
      `${result.lossy ? `, 解碼異常 ${result.lossy} 字元` : ""}`,
    result.lossy ? "err" : "ok",
  );
}

async function saveFile(forceAs: boolean): Promise<void> {
  if (!state.name || state.kind === "pdf" || state.kind === "odf") return;
  if (state.kind === "docx") {
    await saveDocx(forceAs);
    return;
  }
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
    must: ['type="checkbox"', "checked"],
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

$("pdf-mode").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest("button");
  const mode = btn?.dataset.pdfMode as PdfMode | undefined;
  if (!mode || !viewer) return;
  for (const b of $("pdf-mode").querySelectorAll("button")) {
    b.classList.toggle("active", (b as HTMLElement).dataset.pdfMode === mode);
  }
  viewer.setMode(mode);
});

$("pdf-prev").addEventListener("click", () => {
  if (viewer) viewer.goToPage(viewer.page - 1);
});

$("pdf-next").addEventListener("click", () => {
  if (viewer) viewer.goToPage(viewer.page + 1);
});

pdfPageInput.addEventListener("change", () => {
  const n = Number.parseInt(pdfPageInput.value, 10);
  if (viewer && Number.isFinite(n)) viewer.goToPage(n);
});

$("pdf-zoom-in").addEventListener("click", () => {
  if (!viewer) return;
  autoFit = false;
  viewer.zoomBy(1.25);
});

$("pdf-zoom-out").addEventListener("click", () => {
  if (!viewer) return;
  autoFit = false;
  viewer.zoomBy(0.8);
});

$("pdf-zoom-fit").addEventListener("click", () => {
  if (!viewer) return;
  autoFit = true;
  viewer.fitWidth();
});

// ---------- PDF 搜尋 ----------

const pdfSearch = $<HTMLInputElement>("pdf-search");
const pdfSearchCount = $<HTMLElement>("pdf-search-count");
let searchTimer: number | undefined;

function updateSearchCount(): void {
  if (!viewer || !viewer.hitCount) return;
  pdfSearchCount.textContent = `${viewer.hitPosition} / ${viewer.hitCount}`;
}

async function runPdfSearch(jump: boolean): Promise<void> {
  if (!viewer) return;
  const query = pdfSearch.value;
  if (!query.trim()) {
    viewer.clearSearch();
    pdfSearchCount.textContent = "";
    return;
  }
  try {
    const total = await viewer.search(query);
    if (!total) {
      pdfSearchCount.textContent = "無結果";
      return;
    }
    pdfSearchCount.textContent = `0 / ${total}`;
    if (jump) {
      await viewer.moveHit(1);
      updateSearchCount();
    }
  } catch (e) {
    log(`搜尋失敗：${String(e)}`, "err");
  }
}

pdfSearch.addEventListener("input", () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(() => void runPdfSearch(true), 300);
});

pdfSearch.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  window.clearTimeout(searchTimer);
  if (e.shiftKey) {
    void viewer?.moveHit(-1).then(updateSearchCount);
  } else if (viewer && viewer.hitCount) {
    void viewer.moveHit(1).then(updateSearchCount);
  } else {
    void runPdfSearch(true);
  }
});

$("pdf-search-next").addEventListener("click", () => {
  void viewer?.moveHit(1).then(updateSearchCount);
});

$("pdf-search-prev").addEventListener("click", () => {
  void viewer?.moveHit(-1).then(updateSearchCount);
});

// ---------- 標註事件 ----------

function setHighlightMode(on: boolean): void {
  highlightMode = on;
  workspace.classList.toggle("highlight-mode", on);
  $("btn-annot-highlight").classList.toggle("active", on);
  if (on) setNoteMode(false);
}

$("btn-annot-highlight").addEventListener("click", () => {
  setHighlightMode(!highlightMode);
});

// 螢光筆：拖曳框選（比系統文字選取在 WebView 上可靠）
let dragRect: Rect | null = null;

pdfView.addEventListener("pointerdown", (e) => {
  if (!highlightMode) return;
  const page = (e.target as HTMLElement).closest(
    ".pdf-page",
  ) as HTMLElement | null;
  if (!page) return;
  e.preventDefault();
  const box = page.getBoundingClientRect();
  dragStart = {
    page: Number(page.dataset.page),
    x: (e.clientX - box.left) / box.width,
    y: (e.clientY - box.top) / box.height,
  };
  dragRect = { x: dragStart.x, y: dragStart.y, w: 0, h: 0 };
  dragEl?.remove();
  dragEl = document.createElement("div");
  dragEl.className = "pdf-drag-rect";
  page.appendChild(dragEl);
});

pdfView.addEventListener("pointermove", (e) => {
  if (!dragStart || !dragEl || !dragRect) return;
  const page = dragEl.parentElement as HTMLElement | null;
  if (!page) return;
  const box = page.getBoundingClientRect();
  const x = (e.clientX - box.left) / box.width;
  const y = (e.clientY - box.top) / box.height;
  dragRect = {
    x: Math.min(dragStart.x, x),
    y: Math.min(dragStart.y, y),
    w: Math.abs(x - dragStart.x),
    h: Math.abs(y - dragStart.y),
  };
  dragEl.style.left = `${dragRect.x * 100}%`;
  dragEl.style.top = `${dragRect.y * 100}%`;
  dragEl.style.width = `${dragRect.w * 100}%`;
  dragEl.style.height = `${dragRect.h * 100}%`;
});

pdfView.addEventListener("pointerup", () => {
  if (!dragStart || !dragEl || !dragRect) {
    dragEl?.remove();
    dragEl = null;
    return;
  }
  const pageEl = dragEl.parentElement as HTMLElement | null;
  const page = dragStart.page;
  const rect = dragRect;
  dragEl.remove();
  dragEl = null;
  dragStart = null;
  dragRect = null;
  if (!pageEl) return;
  if (rect.w < 0.01 || rect.h < 0.005) return; // 太小視為誤觸

  const h: HighlightAnnot = {
    id: createId(),
    type: "highlight",
    page,
    color: "yellow",
    rects: [rect],
    text: textInside(pageEl, rect),
    createdAt: Date.now(),
  };
  annotations.push(h);
  renderAnnotLayer(page, pageEl);
  updateAnnotCount();
  void persistAnnotations();
  log(`新增螢光標註（第 ${page} 頁）`, "ok");
});

pdfView.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const annotEl = target.closest("[data-id]") as HTMLElement | null;
  if (annotEl?.dataset.id) {
    void onAnnotClick(annotEl.dataset.id);
    return;
  }
  if (!noteMode) return;
  const page = target.closest(".pdf-page") as HTMLElement | null;
  if (!page) return;
  const box = page.getBoundingClientRect();
  openNoteModal(
    Number(page.dataset.page),
    (e.clientX - box.left) / box.width,
    (e.clientY - box.top) / box.height,
  );
});

$("btn-annot-note").addEventListener("click", () => {
  if (!noteMode) setHighlightMode(false);
  setNoteMode(!noteMode);
});

$("annot-save").addEventListener("click", () => {
  const text = $<HTMLTextAreaElement>("annot-input").value.trim();
  if (!text) {
    closeNoteModal();
    return;
  }
  if (editingNoteId) {
    const note = annotations.find((a) => a.id === editingNoteId);
    if (note && note.type === "note") {
      note.text = text;
      repaintPage(note.page);
    }
  } else if (pendingNotePos) {
    const note: NoteAnnot = {
      id: createId(),
      type: "note",
      page: pendingNotePos.page,
      x: pendingNotePos.x,
      y: pendingNotePos.y,
      text,
      createdAt: Date.now(),
    };
    annotations.push(note);
    repaintPage(note.page);
  }
  closeNoteModal();
  void persistAnnotations();
  updateAnnotCount();
});

$("annot-cancel").addEventListener("click", closeNoteModal);

$("annot-delete").addEventListener("click", async () => {
  if (!editingNoteId) return;
  const note = annotations.find((a) => a.id === editingNoteId);
  annotations = annotations.filter((a) => a.id !== editingNoteId);
  closeNoteModal();
  await persistAnnotations();
  if (note) repaintPage(note.page);
  updateAnnotCount();
});

let resizeTimer: number | undefined;
let lastPdfWidth = 0;
window.addEventListener("resize", () => {
  if (state.kind !== "pdf" || !viewer || !autoFit) return;
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    // 只有寬度變了才需要重新排版；鍵盤開關只改高度，重繪會造成空白競態
    const width = pdfView.clientWidth;
    if (Math.abs(width - lastPdfWidth) < 2) return;
    lastPdfWidth = width;
    viewer?.fitWidth();
  }, 200);
});

btnOpen.addEventListener("click", () => void openFile());
btnSave.addEventListener("click", () => void saveFile(false));
btnSaveAs.addEventListener("click", () => void saveFile(true));
btnTest.addEventListener("click", runSelfTest);

$("btn-log").addEventListener("click", () => {
  document.body.classList.toggle("log-hidden");
});

window.addEventListener("beforeunload", (e) => {
  if (state.dirty) e.preventDefault();
});

async function boot(): Promise<void> {
  refreshInfo();
  setKind("txt");
  try {
    await initTextcodec();
    await initMdrender();
    await initDocx();
    await initOdf();
    log(
      `WASM 核心載入完成（textcodec v${textcodecVersion()}、mdrender v${mdrenderVersion()}、docx v${docxVersion()}、odf v${odfVersion()}）`,
      "ok",
    );
  } catch (e) {
    log(`WASM 載入失敗：${String(e)}`, "err");
  }
  log(`外殼：${gateway.kind}（可用「自我測試」驗證核心）`);
  runSelfTest();
  await openStartupFile();
}

/** 命令列 / 檔案關聯帶進來的檔案 */
async function openStartupFile(): Promise<void> {
  if (!("__TAURI_INTERNALS__" in window)) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const path = await invoke<string | null>("startup_file");
    if (path) {
      const file = await gateway.openPath(path);
      if (!file) {
        log(`無法讀取啟動檔案：${path}`, "err");
      } else {
        await handleOpenedFile(file);
      }
    }
    if (await invoke<boolean>("annot_selftest")) {
      await runAnnotSelfTest();
    }
  } catch (e) {
    log(`啟動檔案開啟失敗：${String(e)}`, "err");
  }
}

/**
 * sidecar 寫入自我測試（命令列加 `--annot-selftest`）。
 *
 * 走的是正式流程：contextFor → saveAnnotations → 再讀回來，
 * 用來驗證桌面端的 fs scope 與路徑組合是否正確。
 */
async function runAnnotSelfTest(): Promise<void> {
  try {
    const probe = await gateway.openPath(
      (await (
        await import("@tauri-apps/api/core")
      ).invoke<string | null>("startup_file")) ?? "",
    );
    if (!probe) {
      log("[selftest] 沒有啟動檔案，略過", "err");
      return;
    }
    const ctx = contextFor(probe);
    const sample: HighlightAnnot = {
      id: createId(),
      type: "highlight",
      page: 1,
      color: "yellow",
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.02 }],
      text: "sidecar self-test",
      createdAt: Date.now(),
    };
    const target = await saveAnnotations(ctx, [sample]);
    const readBack = await loadAnnotations(ctx);
    log(
      `[selftest] target=${target} sidecar=${ctx.sidecarPath ?? "(none)"} read=${readBack.length}`,
      target === "sidecar" ? "ok" : "err",
    );
  } catch (e) {
    log(`[selftest] 失敗：${String(e)}`, "err");
  }
}

void boot();
