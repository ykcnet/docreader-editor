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
  doc_paragraphs_js,
  docx_images_js,
  list_paragraphs,
  replace_paragraph_text,
  version as docxVersion,
} from "../pkg/docx-text/docx-text";
import initOdf, {
  odf_kind,
  odt_paragraphs_js,
  odt_images_js,
  odt_replace_paragraph_js,
  ods_sheets_js,
  ods_replace_cell_js,
  odp_slides_js,
  odp_replace_text_js,
  version as odfVersion,
} from "../pkg/odf-read/odf-read";
import initPptx, {
  pptx_slides,
  pptx_images_js,
  pptx_replace_text,
  pptx_reorder_js,
  version as pptxVersion,
} from "../pkg/pptx-text/pptx-text";
import initEpub, {
  epub_meta_js,
  epub_chapter_js,
  version as epubVersion,
} from "../pkg/epub-read/epub-read";
import initXlsx, {
  xlsx_sheets,
  xlsx_set_cell,
  version as xlsxVersion,
} from "../pkg/xlsx-io/xlsx-io";
import { confirmOpen, createGateway, displayName, isTauri } from "./io/gateway";
import {
  contextFor,
  createId,
  loadAnnotations,
  parseAnnotationFile,
  saveAnnotations,
  type AnnotContext,
  type Annotation,
  type AnnotationColor,
  type HighlightAnnot,
  type NoteAnnot,
  type Rect,
} from "./annotations/annotations";
import { renderPdfToImages, type PdfMode, type PdfViewer } from "./viewers/pdf";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

type DocKind = "txt" | "md" | "pdf" | "docx" | "doc" | "odf" | "xlsx" | "pptx" | "epub";
type ViewMode = "edit" | "preview" | "split" | "side";

interface DocxParagraph {
  index: number;
  text: string;
  original: string;
}

interface DocxImage {
  paragraph: number;
  mime: string;
  data: string;
}

interface OdtImage {
  paragraph: number;
  mime: string;
  data: string;
}

interface SlideImage {
  slide: number;
  mime: string;
  data: string;
}

/** 所有內嵌圖片的 Blob URL（關檔／切檔時統一 revoke） */
let imageUrls: string[] = [];

/** DOCX／ODT 內嵌圖片：段落索引 → Blob URL（EMF/WMF 以 unsupported 標記） */
let docxImagesByPara = new Map<number, { url: string; unsupported: boolean }[]>();
/** PPTX 內嵌圖片：投影片索引 → Blob URL */
let pptxImagesBySlide = new Map<number, { url: string; unsupported: boolean }[]>();

function clearImages(): void {
  for (const url of imageUrls) {
    if (url) URL.revokeObjectURL(url);
  }
  imageUrls = [];
  docxImagesByPara = new Map();
  pptxImagesBySlide = new Map();
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** 把一張 base64 圖片轉成 Blob URL 並掛到指定 key（EMF/WMF 標記為 unsupported） */
function pushImage(
  map: Map<number, { url: string; unsupported: boolean }[]>,
  key: number,
  mime: string,
  data: string,
): void {
  const arr = map.get(key) ?? [];
  if (mime === "image/x-emf") {
    arr.push({ url: "", unsupported: true });
  } else {
    const url = URL.createObjectURL(
      new Blob([base64ToBytes(data) as BlobPart], { type: mime }),
    );
    imageUrls.push(url);
    arr.push({ url, unsupported: false });
  }
  map.set(key, arr);
}

function loadDocxImages(bytes: Uint8Array): void {
  try {
    const list = docx_images_js(bytes) as DocxImage[];
    for (const im of list) pushImage(docxImagesByPara, im.paragraph, im.mime, im.data);
  } catch (e) {
    // 圖片解析失敗不影響文字閱讀
    console.warn("DOCX 圖片載入失敗", e);
  }
}

function loadOdtImages(bytes: Uint8Array): void {
  try {
    const list = odt_images_js(bytes) as OdtImage[];
    for (const im of list) pushImage(docxImagesByPara, im.paragraph, im.mime, im.data);
  } catch (e) {
    // 圖片解析失敗不影響文字閱讀
    console.warn("ODT 圖片載入失敗", e);
  }
}

function loadPptxImages(bytes: Uint8Array): void {
  try {
    const list = pptx_images_js(bytes) as SlideImage[];
    for (const im of list) pushImage(pptxImagesBySlide, im.slide, im.mime, im.data);
  } catch (e) {
    // 圖片解析失敗不影響文字閱讀
    console.warn("PPTX 圖片載入失敗", e);
  }
}

/** PDF 超過這個大小就先提醒使用者 */
const LARGE_PDF_BYTES = 100 * 1024 * 1024;

/** 純文字超過這個大小就先提醒（避免一次解碼／排版造成卡頓） */
const LARGE_TEXT_BYTES = 20 * 1024 * 1024;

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
const xlsxView = $<HTMLElement>("xlsx-view");
const epubView = $<HTMLElement>("epub-view");
const pdfControls = $<HTMLElement>("pdf-controls");
const pdfPageInput = $<HTMLInputElement>("pdf-page-input");
const pdfPageTotal = $<HTMLElement>("pdf-page-total");
const pdfZoomLabel = $<HTMLElement>("pdf-zoom-label");
const btnOpen = $<HTMLButtonElement>("btn-open");
const btnSave = $<HTMLButtonElement>("btn-save");
const btnSaveAs = $<HTMLButtonElement>("btn-saveas");
const btnTest = $<HTMLButtonElement>("btn-test");
const logEl = $<HTMLElement>("log");

// ---------- 墨水屏模式（護眼） ----------

const EINK_KEY = "docreader-eink";

function applyEinkMode(on: boolean): void {
  document.body.classList.toggle("eink", on);
  $("btn-eink").textContent = `墨水屏模式：${on ? "開" : "關"}`;
}

let einkMode = false;
try {
  einkMode = localStorage.getItem(EINK_KEY) === "1";
} catch {
  einkMode = false;
}
applyEinkMode(einkMode);

$("btn-eink").addEventListener("click", () => {
  einkMode = !einkMode;
  applyEinkMode(einkMode);
  try {
    localStorage.setItem(EINK_KEY, einkMode ? "1" : "0");
  } catch {
    // 無法寫入時仍套用本次切換
  }
  log(`墨水屏模式：${einkMode ? "開" : "關"}`);
});

// ---------- 亮度（應用內調暗，列印不受影響） ----------

const BRIGHT_KEY = "docreader-brightness";
let dimLayer: HTMLDivElement | null = null;

function applyBrightness(percent: number): void {
  const p = Math.max(35, Math.min(100, Math.round(percent / 5) * 5));
  if (!dimLayer) {
    dimLayer = document.createElement("div");
    dimLayer.id = "dim-layer";
    document.body.append(dimLayer);
  }
  dimLayer.hidden = p >= 100;
  dimLayer.style.opacity = String((100 - p) / 100);
  $<HTMLInputElement>("brightness-range").value = String(p);
  $("brightness-value").textContent = `${p}%`;
}

let brightnessPercent = 100;
try {
  const saved = Number(localStorage.getItem(BRIGHT_KEY));
  if (Number.isFinite(saved) && saved >= 35 && saved <= 100) brightnessPercent = saved;
} catch {
  brightnessPercent = 100;
}
applyBrightness(brightnessPercent);

$<HTMLInputElement>("brightness-range").addEventListener("input", (e) => {
  brightnessPercent = Number((e.target as HTMLInputElement).value);
  applyBrightness(brightnessPercent);
  try {
    localStorage.setItem(BRIGHT_KEY, String(brightnessPercent));
  } catch {
    // 無法寫入時仍套用本次調整
  }
});

const gateway = createGateway();
let viewer: PdfViewer | null = null;
let autoFit = true;

/** DOCX：原始位元組與段落模型 */
let docxBytes: Uint8Array | null = null;
let docxParagraphs: DocxParagraph[] = [];
/** PDF：原始位元組（列印算圖用） */
let pdfBytes: Uint8Array | null = null;
/** ODF 子類型（text=ODT／spreadsheet=ODS／presentation=ODP） */
let odfKind: "text" | "spreadsheet" | "presentation" | null = null;

/** ODT 段落編輯（沿用 DOCX 的段落 UI） */
let odfBytes: Uint8Array | null = null;
let paragraphDocKind: "docx" | "odt" = "docx";

/** XLSX：原始位元組與儲存格模型 */interface XCell {
  text: string;
  kind: string;
  original: string;
}
interface XSheet {
  name: string;
  rows: XCell[][];
}
let xlsxBytes: Uint8Array | null = null;
let xlsxSheets: XSheet[] = [];
let activeSheet = 0;
/** 目前表格是 XLSX 還是 ODS（決定存檔要走哪個寫回函式） */
let sheetFormat: "xlsx" | "ods" = "xlsx";
let cellEdit: { sheet: number; row: number; col: number } | null = null;

/** 投影片（ODP / PPTX）文字編輯 */
interface SlideText {
  text: string;
  original: string;
}
interface SlideModel {
  index: number;
  name: string;
  texts: SlideText[];
}
let slideKind: "odp" | "pptx" | null = null;
let slideBytes: Uint8Array | null = null;

/** EPUB 電子書 */
interface EpubMeta {
  title: string;
  author: string;
  cover: string;
  chapters: { index: number; title: string; href: string }[];
  toc?: { title: string; chapter: number; level: number; fragment: string }[];
}
interface EpubRecent {
  name: string;
  path: string;
  size: number;
  title: string;
  author: string;
  cover: string;
  chapter: number;
  ratio: number;
  total: number;
  updatedAt: number;
}
interface EpubBookmark {
  chapter: number;
  ratio: number;
  label: string;
  at: number;
}
const EPUB_RECENT_KEY = "docreader-epub-recent";
const EPUB_BM_KEY = "docreader-epub-bookmarks";
let epubBmStore: Record<string, EpubBookmark[]> = {};
try {
  const rawBm = JSON.parse(localStorage.getItem(EPUB_BM_KEY) || "{}") as unknown;
  if (rawBm && typeof rawBm === "object" && !Array.isArray(rawBm)) {
    epubBmStore = rawBm as Record<string, EpubBookmark[]>;
  }
} catch {
  epubBmStore = {};
}
let epubRecent: EpubRecent[] = [];
try {
  const parsed = JSON.parse(localStorage.getItem(EPUB_RECENT_KEY) || "[]") as unknown;
  if (Array.isArray(parsed)) {
    epubRecent = parsed
      .filter(
        (x): x is Record<string, unknown> =>
          !!x && typeof x === "object" && typeof (x as { name?: unknown }).name === "string",
      )
      .map((x) => ({
        name: String(x.name),
        path: typeof x.path === "string" ? x.path : "",
        size: Number(x.size) || 0,
        title: typeof x.title === "string" ? x.title : String(x.name),
        author: typeof x.author === "string" ? x.author : "",
        cover: typeof x.cover === "string" ? x.cover : "",
        chapter: Math.max(0, Math.floor(Number(x.chapter) || 0)),
        ratio: Math.max(0, Math.min(1, Number(x.ratio) || 0)),
        total: Math.max(0, Math.floor(Number(x.total) || 0)),
        updatedAt: Number(x.updatedAt) || 0,
      }));
  }
} catch {
  epubRecent = [];
}
let epubBytes: Uint8Array | null = null;
let epubMeta: EpubMeta | null = null;
let epubCurrentCover = "";
let epubChapter = 0;
let epubFontSize = 18;
let epubSaveTimer: number | undefined;
let epubPaged = false;
let epubLineHeight = 1.85;
let epubSerif = false;
let epubPage = 1;
let epubPageCount = 1;
let epubPendingAnchor = "";
let epubPendingText = "";
let epubWheelLock = false;
let epubSearchTimer: number | undefined;
let epubSearchToken = 0;
let epubImmersive = false;
let epubToolbarTimer: number | undefined;
let slideModel: SlideModel[] = [];
let slideEdit: { slide: number; text: number } | null = null;
/** PPTX 頁序（元素為原本的投影片索引） */
let pptxOrder: number[] = [];

/** PDF 標註 */
let annotCtx: AnnotContext | null = null;
let annotations: Annotation[] = [];
/** 批次改色用：被勾選的螢光 id */
const selectedAnnots = new Set<string>();
let noteMode = false;
let highlightMode = false;
let annotColor: AnnotationColor = "yellow";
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
  if (/\.epub$/i.test(name)) return "epub";
  if (/\.pdf$/i.test(name)) return "pdf";
  if (/\.docx$/i.test(name)) return "docx";
  if (/\.doc$/i.test(name)) return "doc";
  if (/\.pptx$/i.test(name)) return "pptx";
  if (/\.(xlsx|xlsm)$/i.test(name)) return "xlsx";
  if (/\.(odt|ott|ods|ots|odp|otp)$/i.test(name)) return "odf";
  if (/\.(md|markdown|mdown|mkd)$/i.test(name)) return "md";
  return "txt";
}

function refreshInfo(): void {
  const label =
    state.kind === "pdf"
      ? "PDF"
      : state.kind === "doc"
        ? "Word 舊版（唯讀）"
        : state.kind === "docx"
          ? "Word 文件"
          : state.kind === "odf"
            ? "LibreOffice"
            : state.kind === "xlsx"
              ? "Excel"
              : state.kind === "pptx"
                ? "PowerPoint"
                : state.kind === "epub"
                  ? "EPUB 電子書"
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
    (state.kind === "docx" || state.kind === "doc") && docxParagraphs.length
      ? ` · ${docxParagraphs.length} 段`
      : state.kind === "epub" && epubMeta
        ? ` · ${epubMeta.chapters.length} 章`
        : "";
  $("info-size").textContent = state.name
    ? `${fmtSize(state.size)}${extra}${state.dirty ? " → 已修改" : ""}`
    : "";
  $("info-dirty").textContent = state.dirty ? "●" : "";
  editor.placeholder = state.name
    ? "開始輸入內容…"
    : "按「開啟」選擇檔案（.txt / .md / .pdf）";
  btnSave.disabled =
    !state.name ||
    state.kind === "pdf" ||
    state.kind === "doc" ||
    state.kind === "epub" ||
    (state.kind === "odf" &&
      paragraphDocKind !== "odt" &&
      slideKind !== "odp" &&
      !(sheetFormat === "ods" && xlsxSheets.length > 0));
  btnSaveAs.disabled = !state.name || state.kind === "doc";
  $<HTMLButtonElement>("btn-close").disabled = !state.name;
  document.title = `${state.dirty ? "*" : ""}${state.name || "DocReader Editor"}`;
}

function setKind(kind: DocKind, render: DocKind = kind): void {
  const previous = state.kind;
  state.kind = kind;
  workspace.dataset.mode = render;
  viewToggle.hidden = render !== "md";
  pdfControls.hidden = render !== "pdf";

  if (render !== "pdf" && previous === "pdf") {
    closePdfAnnotMenu();
    viewer?.destroy();
    viewer = null;
  }

  if (render === "md") {
    // 桌機預設左右並排，窄螢幕預設純編輯（setView 會順便算好預覽）
    setView(
      window.matchMedia("(min-width: 900px)").matches ? "side" : "edit",
    );
  } else {
    preview.replaceChildren();
  }

  if (render !== "docx") {
    docxBytes = null;
    docxParagraphs = [];
  }
  if (render !== "odf") {
    odfView.replaceChildren();
  }
  if (render !== "xlsx") {
    xlsxBytes = null;
    xlsxSheets = [];
    xlsxView.replaceChildren();
  }
  if (render !== "epub") {
    cleanupEpubImmersive();
    epubBytes = null;
    epubMeta = null;
    epubCurrentCover = "";
    epubView.replaceChildren();
  }
}

function setView(view: ViewMode): void {
  workspace.dataset.view = view;
  for (const btn of viewToggle.querySelectorAll("button")) {
    btn.classList.toggle("active", btn.dataset.view === view);
  }
  if (view === "preview" || view === "split" || view === "side") {
    renderPreview();
  }
  if (view === "split" || view === "side") syncPreviewScroll();
}

/**
 * 上下／並排模式：編輯與預覽互相連動（按比例，不是逐像素對齊）。
 *
 * 兩邊都會觸發 scroll，因此用「鎖」避免互相回饋：
 * 程式移動哪一邊，就吃掉那一邊緊接著的那次 scroll 事件。
 */
const SYNC_LOCK_MS = 120;
let previewLock = false;
let editorLock = false;

function syncedView(): boolean {
  const view = workspace.dataset.view;
  return state.kind === "md" && (view === "split" || view === "side");
}

function scrollByRatio(from: HTMLElement, to: HTMLElement): void {
  const maxFrom = from.scrollHeight - from.clientHeight;
  const maxTo = to.scrollHeight - to.clientHeight;
  if (maxTo <= 0) return;
  const ratio = maxFrom > 0 ? from.scrollTop / maxFrom : 0;
  to.scrollTop = ratio * maxTo;
}

/** 編輯 → 預覽（重新渲染後也用它把預覽對回原位）。 */
function syncPreviewScroll(): void {
  if (!syncedView()) return;
  previewLock = true;
  scrollByRatio(editor, preview);
  window.setTimeout(() => {
    previewLock = false;
  }, SYNC_LOCK_MS);
}

/** 預覽 → 編輯。 */
function syncEditorScroll(): void {
  if (!syncedView()) return;
  editorLock = true;
  scrollByRatio(preview, editor);
  window.setTimeout(() => {
    editorLock = false;
  }, SYNC_LOCK_MS);
}

editor.addEventListener("scroll", () => {
  if (editorLock) {
    editorLock = false;
    return;
  }
  syncPreviewScroll();
});

preview.addEventListener("scroll", () => {
  if (previewLock) {
    previewLock = false;
    return;
  }
  syncEditorScroll();
});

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
    // 上下／並排模式：重新渲染後把預覽對回編輯目前的位置
    if (syncedView()) syncPreviewScroll();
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

  pdfBytes = file.bytes;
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
    const loaded = await viewer.load(file.bytes);
    if (!loaded) return;
    autoFit = true;
    lastPdfWidth = pdfView.clientWidth;
    viewer.setMode("scroll");
    updatePdfControls(1, viewer.total, viewer.zoom);

    annotCtx = contextFor(file);
    annotations = await loadAnnotations(annotCtx);
    selectedAnnots.clear();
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
    if (viewer.isRepaired) {
      log(`PDF 結構損壞，已自動修復並重建頁面索引（可顯示 ${viewer.total} 頁）`);
    }
    if (viewer.damagedCount > 0) {
      log(`有 ${viewer.damagedCount} 頁無法顯示，已以「此頁無法顯示」標示`, "err");
    }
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
  const readOnly = state.kind === "doc";
  const hint = document.createElement("div");
  hint.className = "docx-hint";
  hint.textContent = readOnly
    ? `共 ${docxParagraphs.length} 段（舊版 .doc，唯讀；表格內容以 Tab 分隔）`
    : `共 ${docxParagraphs.length} 段；點段落即可編輯，套用後要記得存檔。`;

  const frag = document.createDocumentFragment();
  frag.appendChild(hint);

  for (const p of docxParagraphs) {
    const item = document.createElement("div");
    item.className = `docx-item${editing === p.index ? " editing" : ""}${
      readOnly ? " readonly" : ""
    }`;
    item.dataset.index = String(p.index);

    const idx = document.createElement("span");
    idx.className = "docx-idx";
    idx.textContent = String(p.index + 1);
    item.appendChild(idx);

    if (!readOnly && editing === p.index) {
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

      const imgs = docxImagesByPara.get(p.index);
      if (imgs?.length) {
        for (const im of imgs) {
          if (im.unsupported) {
            const note = document.createElement("div");
            note.className = "docx-img-unsupported";
            note.textContent = "（此圖片格式 EMF／WMF 無法在 App 內預覽）";
            text.appendChild(note);
            continue;
          }
          const img = document.createElement("img");
          img.className = "docx-img";
          img.src = im.url;
          img.loading = "lazy";
          img.alt = "文件圖片";
          img.addEventListener("click", (e) => {
            // 不要冒泡到段落，否則會同時進入編輯並跳出鍵盤
            e.stopPropagation();
            showImage(im.url);
          });
          text.appendChild(img);
        }
      }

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
    paragraphDocKind = "docx";
    docxParagraphs = (list as DocxParagraph[]).map((p) => ({
      index: p.index,
      text: p.text,
      original: p.text,
    }));
    loadDocxImages(file.bytes);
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

async function openDoc(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  try {
    const list = doc_paragraphs_js(file.bytes) as DocxParagraph[];
    clearImages();
    docxBytes = null;
    docxParagraphs = list.map((p) => ({
      index: p.index,
      text: p.text,
      original: p.text,
    }));
    state.path = file.path || null;
    state.name = file.name;
    state.size = file.bytes.length;
    state.dirty = false;
    setKind("doc", "docx");
    renderDocxList();
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}，共 ${list.length} 段` +
        `（舊版 .doc，唯讀）`,
      "ok",
    );
  } catch (e) {
    log(`舊版 Word 開啟失敗：${String(e)}`, "err");
    document.body.classList.remove("log-hidden");
  }
}

async function saveOdt(forceAs: boolean): Promise<void> {
  if (!odfBytes) return;
  try {
    let bytes = odfBytes;
    let applied = 0;
    for (const p of docxParagraphs) {
      if (p.text !== p.original) {
        bytes = odt_replace_paragraph_js(bytes, p.index, p.text);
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
    odfBytes = bytes;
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

async function saveDocx(forceAs: boolean): Promise<void> {
  if (paragraphDocKind === "odt") {
    await saveOdt(forceAs);
    return;
  }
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
  // 舊版 .doc 唯讀：不進入編輯
  if (state.kind === "doc") return;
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
  renderAnnotList();
}

/** 標註列表：頁碼 + 摘要，點擊跳到該頁；每列可改色、改文字 */
const ANNOT_COLOR_ORDER: AnnotationColor[] = ["yellow", "green", "pink"];

function nextAnnotationColor(c: AnnotationColor): AnnotationColor {
  const i = ANNOT_COLOR_ORDER.indexOf(c);
  return ANNOT_COLOR_ORDER[(i + 1) % ANNOT_COLOR_ORDER.length];
}

function renderAnnotList(): void {
  const host = $("annot-list");
  if (host.hidden) return;
  if (!annotations.length) {
    host.textContent = "尚無標註";
    return;
  }

  // 清掉已不存在的選取（刪除標註後不會留下幽靈 id）
  const highlights = annotations.filter((a) => a.type === "highlight");
  const alive = new Set(highlights.map((a) => a.id));
  for (const id of [...selectedAnnots]) {
    if (!alive.has(id)) selectedAnnots.delete(id);
  }

  const frag = document.createDocumentFragment();

  // 批次列：僅在有效果可言（有螢光）時出現
  if (highlights.length) {
    const bar = document.createElement("div");
    bar.className = "annot-batch";

    const label = document.createElement("span");
    label.className = "annot-batch-label";
    label.textContent = selectedAnnots.size
      ? `已選 ${selectedAnnots.size} 個`
      : "批次改色";
    bar.appendChild(label);

    for (const color of ANNOT_COLOR_ORDER) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `swatch ${color}`;
      btn.dataset.act = "batch-color";
      btn.dataset.color = color;
      btn.title = `套用${color === "yellow" ? "黃色" : color === "green" ? "綠色" : "粉紅"}`;
      btn.disabled = selectedAnnots.size === 0;
      bar.appendChild(btn);
    }

    if (selectedAnnots.size) {
      const all = document.createElement("button");
      all.type = "button";
      all.dataset.act = "batch-all";
      all.textContent =
        selectedAnnots.size === highlights.length ? "取消全選" : "全選";
      bar.appendChild(all);
    }

    frag.appendChild(bar);
  }

  for (const a of annotations) {
    const row = document.createElement("div");
    row.className = "annot-row";
    row.dataset.id = a.id;

    if (a.type === "highlight") {
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.dataset.act = "select";
      cb.checked = selectedAnnots.has(a.id);
      cb.title = "選取以批次改色";
      row.appendChild(cb);
    }

    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = a.type === "highlight" ? `🖍 p${a.page}` : `✎ p${a.page}`;

    const body = document.createElement("span");
    body.className = "body";
    body.textContent = a.text ? a.text.slice(0, 80) : `（第 ${a.page} 頁）`;

    const acts = document.createElement("span");
    acts.className = "acts";

    if (a.type === "highlight") {
      const colorBtn = document.createElement("button");
      colorBtn.type = "button";
      colorBtn.dataset.act = "color";
      colorBtn.title = "切換顏色（黃→綠→粉紅）";
      colorBtn.textContent = "改色";
      acts.appendChild(colorBtn);
    }

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.dataset.act = "edit";
    editBtn.title = a.type === "highlight" ? "編輯錨定文字" : "編輯備註";
    editBtn.textContent = "編輯";
    acts.appendChild(editBtn);

    row.append(tag, body, acts);
    frag.appendChild(row);
  }
  host.replaceChildren(frag);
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
  $<HTMLTextAreaElement>("annot-input").select();
}

/** 編輯螢光的錨定文字（沿用同一個 modal，只是換標題與目標） */
function openHighlightTextModal(existing: HighlightAnnot): void {
  editingNoteId = existing.id;
  pendingNotePos = null;
  $("annot-title").textContent = "編輯螢光文字";
  $<HTMLTextAreaElement>("annot-input").value = existing.text;
  $("annot-delete").hidden = false;
  $("annot-modal").hidden = false;
  $<HTMLTextAreaElement>("annot-input").focus();
  $<HTMLTextAreaElement>("annot-input").select();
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

    if (kindName === "text") {
      odfKind = "text";
      // ODT：借用 DOCX 的段落編輯 UI（可改段落文字）
      const paras = odt_paragraphs_js(file.bytes) as OdtPara[];
      slideKind = null;
      slideModel = [];
      pptxOrder = [];
      setKind("odf", "docx");
      odfBytes = file.bytes;
      paragraphDocKind = "odt";
      docxParagraphs = paras.map((p) => ({
        index: p.index,
        text: p.text,
        original: p.text,
      }));
      loadOdtImages(file.bytes);
      renderDocxList();
      refreshInfo();
      log(
        `開啟 ${file.name} — ${fmtSize(file.bytes.length)}（ODT，共 ${paras.length} 段，可編輯段落）`,
        "ok",
      );
      return;
    }

    if (kindName === "presentation") {
      odfKind = "presentation";
      // ODP：投影片文字可編輯
      const slides = odp_slides_js(file.bytes) as OdpSlide[];
      setKind("odf", "odf");
      slideKind = "odp";
      slideBytes = file.bytes;
      slideModel = slides.map((s) => ({
        index: s.index,
        name: s.name,
        texts: s.texts.map((t) => ({ text: t, original: t })),
      }));
      renderSlides();
      refreshInfo();
      log(
        `開啟 ${file.name} — ${fmtSize(file.bytes.length)}（ODP，共 ${slides.length} 張，可編輯文字）`,
        "ok",
      );
      return;
    }

    if (kindName === "spreadsheet") {
      odfKind = "spreadsheet";
      await openOds(file);
      return;
    }

    setKind("odf");
    renderOdf(kindName, file.bytes);
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}（${kindName === "spreadsheet" ? "ODS" : "未知"}，唯讀）`,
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

// ---------- XLSX ----------

async function openOds(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  try {
    const sheets = ods_sheets_js(file.bytes) as {
      name: string;
      rows: { text: string; value_type: string }[][];
    }[];
    slideKind = null;
    slideModel = [];
    pptxOrder = [];
    xlsxBytes = file.bytes;
    sheetFormat = "ods";
    xlsxSheets = sheets.map((s) => ({
      name: s.name,
      rows: s.rows.map((row) =>
        row.map((c) => ({
          text: c.text,
          kind:
            c.value_type === "float" ||
            c.value_type === "percentage" ||
            c.value_type === "currency"
              ? "number"
              : "string",
          original: c.text,
        })),
      ),
    }));
    activeSheet = 0;
    state.path = file.path || null;
    state.name = file.name;
    state.size = file.bytes.length;
    state.dirty = false;
    setKind("odf", "xlsx");
    renderXlsx();
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}，${xlsxSheets.length} 個工作表（ODS，可編輯儲存格）`,
      "ok",
    );
  } catch (e) {
    log(`ODS 開啟失敗：${String(e)}`, "err");
  }
}

async function openXlsx(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  try {
    const sheets = xlsx_sheets(file.bytes) as XSheet[];
    slideKind = null;
    slideModel = [];
    pptxOrder = [];
    xlsxBytes = file.bytes;
    sheetFormat = "xlsx";
    xlsxSheets = sheets.map((s) => ({
      name: s.name,
      rows: s.rows.map((row) =>
        row.map((c) => ({ text: c.text, kind: c.kind, original: c.text })),
      ),
    }));
    activeSheet = 0;
    state.path = file.path || null;
    state.name = file.name;
    state.size = file.bytes.length;
    state.dirty = false;
    setKind("xlsx");
    renderXlsx();
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}，${xlsxSheets.length} 個工作表（可編輯儲存格）`,
      "ok",
    );
  } catch (e) {
    log(`XLSX 開啟失敗：${String(e)}`, "err");
  }
}

function renderXlsx(): void {
  const frag = document.createDocumentFragment();

  if (xlsxSheets.length > 1) {
    const tabs = document.createElement("div");
    tabs.className = "odf-tabs";
    xlsxSheets.forEach((s, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "odf-tab" + (i === activeSheet ? " active" : "");
      b.dataset.sheet = String(i);
      b.textContent = s.name;
      tabs.appendChild(b);
    });
    frag.appendChild(tabs);
  }

  const holder = document.createElement("div");
  const sheet = xlsxSheets[activeSheet];
  if (!sheet || !sheet.rows.length) {
    holder.textContent = "（空白工作表）";
    xlsxView.replaceChildren(frag, holder);
    return;
  }

  const table = document.createElement("table");
  table.className = "odf-table";
  sheet.rows.forEach((row, r) => {
    const tr = document.createElement("tr");
    row.forEach((cell, c) => {
      const td = document.createElement("td");
      td.className = "editable";
      if (cell.kind === "number") td.classList.add("num");
      if (cell.text !== cell.original) td.classList.add("changed");
      td.dataset.sheet = String(activeSheet);
      td.dataset.row = String(r);
      td.dataset.col = String(c);
      td.textContent = cell.text;
      tr.appendChild(td);
    });
    table.appendChild(tr);
  });
  holder.appendChild(table);
  frag.appendChild(holder);
  xlsxView.replaceChildren(frag);
}

function openCellEditor(sheet: number, row: number, col: number): void {
  const cell = xlsxSheets[sheet]?.rows[row]?.[col];
  if (!cell) return;
  cellEdit = { sheet, row, col };
  const a1 = `${String.fromCharCode(65 + (col % 26))}${row + 1}`;
  $("cell-title").textContent = `編輯儲存格 ${a1}（${xlsxSheets[sheet].name}）`;
  $<HTMLInputElement>("cell-input").value = cell.text;
  $("cell-modal").hidden = false;
  const input = $<HTMLInputElement>("cell-input");
  input.focus();
  input.select();
}

function closeCellEditor(): void {
  $("cell-modal").hidden = true;
  cellEdit = null;
}

async function saveXlsx(forceAs: boolean): Promise<void> {
  if (!xlsxBytes) return;
  try {
    let bytes = xlsxBytes;
    let applied = 0;
    for (const sheet of xlsxSheets) {
      for (let r = 0; r < sheet.rows.length; r++) {
        for (let c = 0; c < sheet.rows[r].length; c++) {
          const cell = sheet.rows[r][c];
          if (cell.text !== cell.original) {
            bytes =
              sheetFormat === "ods"
                ? ods_replace_cell_js(bytes, sheet.name, r, c, cell.text)
                : xlsx_set_cell(bytes, sheet.name, r, c, cell.text);
            applied++;
          }
        }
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
    xlsxBytes = bytes;
    for (const sheet of xlsxSheets) {
      for (const row of sheet.rows) {
        for (const cell of row) cell.original = cell.text;
      }
    }
    state.size = bytes.length;
    state.dirty = false;
    refreshInfo();
    renderXlsx();
    log(
      `已存檔 ${state.name} — ${fmtSize(bytes.length)}，更新 ${applied} 個儲存格${gateway.kind === "browser" ? "（瀏覽器僅能下載副本）" : ""}`,
      "ok",
    );
  } catch (e) {
    log(`存檔失敗：${String(e)}`, "err");
  }
}

odfView.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;

  const move = target.closest("[data-move]") as HTMLElement | null;
  if (move && slideKind === "pptx") {
    const pos = Number(move.dataset.pos);
    const to = move.dataset.move === "up" ? pos - 1 : pos + 1;
    if (to >= 0 && to < pptxOrder.length) {
      const [item] = pptxOrder.splice(pos, 1);
      pptxOrder.splice(to, 0, item);
      state.dirty = true;
      refreshInfo();
      renderSlides();
    }
    return;
  }

  const el = target.closest(".editable-text") as HTMLElement | null;
  if (el) {
    openSlideEditor(Number(el.dataset.slide), Number(el.dataset.text));
  }
});
xlsxView.addEventListener("click", (e) => {  const target = e.target as HTMLElement;
  const tab = target.closest(".odf-tab") as HTMLElement | null;
  if (tab) {
    activeSheet = Number(tab.dataset.sheet);
    renderXlsx();
    return;
  }
  const td = target.closest("td[data-row]") as HTMLElement | null;
  if (td) {
    openCellEditor(
      Number(td.dataset.sheet),
      Number(td.dataset.row),
      Number(td.dataset.col),
    );
  }
});

$("cell-save").addEventListener("click", () => {
  const value = $<HTMLInputElement>("cell-input").value;

  if (slideEdit) {
    const item = slideModel[slideEdit.slide]?.texts[slideEdit.text];
    if (item) item.text = value;
    state.dirty = slideModel.some((s) =>
      s.texts.some((t) => t.text !== t.original),
    );
    slideEdit = null;
    closeCellEditor();
    refreshInfo();
    renderSlides();
    return;
  }

  if (!cellEdit) {
    closeCellEditor();
    return;
  }
  const cell = xlsxSheets[cellEdit.sheet]?.rows[cellEdit.row]?.[cellEdit.col];
  if (cell) {
    cell.text = value;
    cell.kind = /^-?\d+(\.\d+)?$/.test(value.trim()) ? "number" : "string";
  }
  state.dirty = xlsxSheets.some((s) =>
    s.rows.some((row) => row.some((c) => c.text !== c.original)),
  );
  closeCellEditor();
  refreshInfo();
  renderXlsx();
});

$("cell-cancel").addEventListener("click", () => {
  slideEdit = null;
  closeCellEditor();
});
$<HTMLInputElement>("cell-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    $("cell-save").click();
  } else if (e.key === "Escape") {
    e.preventDefault();
    closeCellEditor();
  }
});

// ---------- 投影片（ODP / PPTX）文字編輯 ----------

function renderSlides(): void {
  const frag = document.createDocumentFragment();
  const order =
    slideKind === "pptx" && pptxOrder.length
      ? pptxOrder
      : slideModel.map((s) => s.index);

  order.forEach((slideIndex, position) => {
    const slide = slideModel[slideIndex];
    if (!slide) return;

    const card = document.createElement("div");
    card.className = "odf-slide";

    const title = document.createElement("div");
    title.className = "odf-slide-title";
    const label = document.createElement("span");
    label.textContent = `${position + 1}. ${slide.name}`;
    title.appendChild(label);

    if (slideKind === "pptx") {
      const actions = document.createElement("span");
      actions.className = "slide-actions";
      const up = document.createElement("button");
      up.type = "button";
      up.dataset.move = "up";
      up.dataset.pos = String(position);
      up.textContent = "↑";
      up.disabled = position === 0;
      const down = document.createElement("button");
      down.type = "button";
      down.dataset.move = "down";
      down.dataset.pos = String(position);
      down.textContent = "↓";
      down.disabled = position === order.length - 1;
      actions.append(up, down);
      title.appendChild(actions);
    }
    card.appendChild(title);

    slide.texts.forEach((t, ti) => {
      const p = document.createElement("p");
      p.className = "editable-text";
      p.dataset.slide = String(slide.index);
      p.dataset.text = String(ti);
      if (t.text !== t.original) p.classList.add("changed");
      p.textContent = t.text || "（空白）";
      card.appendChild(p);
    });

    // 文字清單下方顯示投影片內嵌圖片
    const imgs = pptxImagesBySlide.get(slide.index);
    if (imgs?.length) {
      for (const im of imgs) {
        if (im.unsupported) {
          const note = document.createElement("div");
          note.className = "docx-img-unsupported";
          note.textContent = "（此圖片格式 EMF／WMF 無法在 App 內預覽）";
          card.appendChild(note);
          continue;
        }
        const img = document.createElement("img");
        img.className = "docx-img";
        img.src = im.url;
        img.loading = "lazy";
        img.alt = "投影片圖片";
        img.addEventListener("click", (e) => {
          // 不要冒泡到投影片，否則可能誤觸文字編輯
          e.stopPropagation();
          showImage(im.url);
        });
        card.appendChild(img);
      }
    }

    frag.appendChild(card);
  });

  odfView.replaceChildren(frag);
}

function openSlideEditor(slide: number, text: number): void {
  const item = slideModel[slide]?.texts[text];
  if (!item) return;
  slideEdit = { slide, text };
  $("cell-title").textContent = `編輯第 ${slide + 1} 張投影片的文字`;
  $<HTMLInputElement>("cell-input").value = item.text;
  $("cell-modal").hidden = false;
  const input = $<HTMLInputElement>("cell-input");
  input.focus();
  input.select();
}

async function saveSlides(forceAs: boolean): Promise<void> {
  if (!slideBytes || !slideKind) return;
  try {
    let bytes = slideBytes;
    let applied = 0;

    // 先套用頁序（只影響 presentation.xml）
    if (slideKind === "pptx" && pptxOrder.length) {
      const identity = pptxOrder.every((v, i) => v === i);
      if (!identity) {
        bytes = pptx_reorder_js(bytes, Uint32Array.from(pptxOrder));
        applied++;
      }
    }

    for (const slide of slideModel) {
      for (let t = 0; t < slide.texts.length; t++) {
        const item = slide.texts[t];
        if (item.text !== item.original) {
          bytes =
            slideKind === "odp"
              ? odp_replace_text_js(bytes, slide.index, t, item.text)
              : pptx_replace_text(bytes, slide.index, t, item.text);
          applied++;
        }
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
    slideBytes = bytes;
    for (const slide of slideModel) {
      for (const item of slide.texts) item.original = item.text;
    }
    state.size = bytes.length;
    state.dirty = false;
    refreshInfo();
    renderSlides();
    log(
      `已存檔 ${state.name} — ${fmtSize(bytes.length)}，更新 ${applied} 段文字${gateway.kind === "browser" ? "（瀏覽器僅能下載副本）" : ""}`,
      "ok",
    );
  } catch (e) {
    log(`存檔失敗：${String(e)}`, "err");
  }
}

async function openPptx(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  try {
    const list = pptx_slides(file.bytes) as {
      index: number;
      path: string;
      texts: string[];
    }[];
    setKind("pptx", "odf");
    slideKind = "pptx";
    slideBytes = file.bytes;
    slideModel = list.map((s) => ({
      index: s.index,
      name: `投影片 ${s.index + 1}`,
      texts: s.texts.map((t) => ({ text: t, original: t })),
    }));
    pptxOrder = slideModel.map((s) => s.index);
    state.path = file.path || null;
    state.name = file.name;
    state.size = file.bytes.length;
    state.dirty = false;
    loadPptxImages(file.bytes);
    renderSlides();
    refreshInfo();
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}，共 ${list.length} 張（可編輯文字）`,
      "ok",
    );
  } catch (e) {
    log(`PPTX 開啟失敗：${String(e)}`, "err");
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function openFile(): Promise<void> {
  try {
    await flushAutoSave();
    const file = await gateway.openFile();
    if (!file) return;
    await handleOpenedFile(file);
  } catch (e) {
    log(`開啟失敗：${String(e)}`, "err");
  }
}

/** OLE2 複合檔標頭（舊版 .doc／.xls／.ppt 都是這種容器） */
function hasOleMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  );
}

/** 依副檔名分派給對應的檢視器 */
// ---------- EPUB 電子書 ----------

const EPUB_FONT_KEY = "docreader-epub-font";
const EPUB_MODE_KEY = "docreader-epub-mode";
const EPUB_LINE_KEY = "docreader-epub-line";
const EPUB_FAMILY_KEY = "docreader-epub-family";
try {
  const savedFont = Number(localStorage.getItem(EPUB_FONT_KEY));
  if (Number.isFinite(savedFont) && savedFont >= 14 && savedFont <= 26) {
    epubFontSize = Math.round(savedFont);
  }
  epubPaged = localStorage.getItem(EPUB_MODE_KEY) === "paged";
  const savedLine = Number(localStorage.getItem(EPUB_LINE_KEY));
  if ([1.6, 1.85, 2.1].includes(savedLine)) epubLineHeight = savedLine;
  epubSerif = localStorage.getItem(EPUB_FAMILY_KEY) === "serif";
} catch {
  epubFontSize = 18;
}

/** 以 DOMParser 清理章節 HTML：去 script／樣式與事件屬性，擋 javascript: 連結。 */
function sanitizeEpubHtml(raw: string): string {
  const doc = new DOMParser().parseFromString(`<div id="__epub_root">${raw}</div>`, "text/html");
  const root = doc.getElementById("__epub_root");
  if (!root) return "";
  root
    .querySelectorAll("script,style,link,meta,iframe,object,embed,form,input,button,textarea,select")
    .forEach((el) => el.remove());
  for (const el of Array.from(root.querySelectorAll("*"))) {
    for (const a of Array.from(el.attributes)) {
      const name = a.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") {
        el.removeAttribute(a.name);
      } else if (
        (name === "href" || name === "src" || name === "xlink:href") &&
        /^\s*javascript:/i.test(a.value)
      ) {
        el.removeAttribute(a.name);
      }
    }
  }
  return root.innerHTML;
}

function epubPosKey(): string {
  return `docreader-epub-pos:${state.name}:${state.size}`;
}

function loadEpubPos(): { chapter: number; ratio: number } | null {
  if (!epubMeta) return null;
  try {
    const raw = localStorage.getItem(epubPosKey());
    if (!raw) return null;
    const value = JSON.parse(raw) as { chapter?: number; ratio?: number };
    if (typeof value.chapter !== "number") return null;
    const chapter = Math.floor(value.chapter);
    if (chapter < 0 || chapter >= epubMeta.chapters.length) return null;
    const ratio = Math.max(0, Math.min(1, Number(value.ratio) || 0));
    return { chapter, ratio };
  } catch {
    return null;
  }
}

function saveEpubRecent(): void {
  try {
    localStorage.setItem(EPUB_RECENT_KEY, JSON.stringify(epubRecent.slice(0, 12)));
  } catch {
    // 額度不足或不可寫時略過
  }
}

function upsertEpubRecent(entry: EpubRecent): void {
  epubRecent = [
    entry,
    ...epubRecent.filter((x) => !(x.name === entry.name && x.size === entry.size)),
  ].slice(0, 12);
  saveEpubRecent();
}

function updateEpubRecentProgress(chapter: number, ratio: number): void {
  if (!state.name) return;
  const record = epubRecent.find((x) => x.name === state.name && x.size === state.size);
  if (!record) return;
  const r = Math.max(0, Math.min(1, ratio));
  if (record.chapter === chapter && Math.abs(record.ratio - r) < 0.01) return;
  record.chapter = chapter;
  record.ratio = r;
  record.updatedAt = Date.now();
  saveEpubRecent();
}

async function makeEpubThumb(cover: string): Promise<string> {
  if (!cover) return "";
  try {
    const img = new Image();
    img.src = cover;
    await img.decode();
    const maxW = 160;
    const scale = Math.min(1, maxW / (img.naturalWidth || maxW));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((img.naturalWidth || maxW) * scale));
    canvas.height = Math.max(1, Math.round((img.naturalHeight || 240) * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch {
    return "";
  }
}

function saveEpubPos(chapter = epubChapter, ratio?: number): void {
  if (!epubMeta || !state.name) return;
  let r = ratio;
  if (r === undefined) r = epubCurrentRatio();
  const clamped = Math.max(0, Math.min(1, r));
  try {
    localStorage.setItem(epubPosKey(), JSON.stringify({ chapter, ratio: clamped }));
  } catch {
    // 無法寫入時不影響閱讀
  }
  updateEpubRecentProgress(chapter, clamped);
}

const EPUB_PAGE_GAP = 36;

function epubCurrentRatio(): number {
  const scroller = document.getElementById("epub-scroll");
  if (!scroller) return 0;
  if (epubPaged) {
    const max = scroller.scrollWidth - scroller.clientWidth;
    return max > 0 ? Math.max(0, Math.min(1, scroller.scrollLeft / max)) : 0;
  }
  const max = scroller.scrollHeight - scroller.clientHeight;
  return max > 0 ? Math.max(0, Math.min(1, scroller.scrollTop / max)) : 0;
}

function applyEpubTypography(): void {
  const article = document.getElementById("epub-content");
  if (article) {
    article.style.fontSize = `${epubFontSize}px`;
    article.style.lineHeight = String(epubLineHeight);
    article.style.fontFamily = epubSerif
      ? '"Noto Serif TC", "PMingLiU", "Songti TC", "SimSun", serif'
      : "";
  }
  const lineBtn = document.getElementById("epub-line");
  if (lineBtn) lineBtn.textContent = `行距 ${epubLineHeight.toFixed(2).replace(/0$/, "")}`;
  const familyBtn = document.getElementById("epub-family");
  if (familyBtn) familyBtn.textContent = epubSerif ? "明體" : "黑體";
  const modeBtn = document.getElementById("epub-mode");
  if (modeBtn) modeBtn.textContent = epubPaged ? "捲動" : "分頁";
}

function findEpubAnchor(fragment: string): HTMLElement | null {
  const article = document.getElementById("epub-content");
  if (!article || !fragment) return null;
  try {
    return article.querySelector(`#${CSS.escape(fragment)}`) as HTMLElement | null;
  } catch {
    return null;
  }
}

function updateEpubPageIndicator(): void {
  if (!epubPaged) return;
  const scroller = document.getElementById("epub-scroll");
  if (!scroller) return;
  const step = Math.max(1, scroller.clientWidth);
  epubPageCount = Math.max(
    1,
    Math.round((scroller.scrollWidth - scroller.clientWidth) / step) + 1,
  );
  epubPage = Math.max(
    1,
    Math.min(epubPageCount, Math.round(scroller.scrollLeft / step) + 1),
  );
  const pos = document.getElementById("epub-page-pos");
  if (pos) pos.textContent = `${epubPage} / ${epubPageCount}`;
  const prev = document.getElementById("epub-page-prev") as HTMLButtonElement | null;
  const next = document.getElementById("epub-page-next") as HTMLButtonElement | null;
  if (prev) prev.disabled = epubPage <= 1;
  if (next) next.disabled = epubPage >= epubPageCount;
  updateEpubFabPos();
}

function layoutEpubContent(ratio = 0, anchor = ""): void {
  const scroller = document.getElementById("epub-scroll");
  const content = document.getElementById("epub-content");
  if (!scroller || !content) return;
  if (epubPaged) {
    const cs = getComputedStyle(scroller);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const w = Math.max(200, scroller.clientWidth - padX);
    const h = Math.max(120, scroller.clientHeight - padY);
    content.style.width = `${w}px`;
    content.style.height = `${h}px`;
    content.style.columnWidth = `${w}px`;
    content.style.columnGap = `${EPUB_PAGE_GAP}px`;
    content.style.columnFill = "auto";
    content.style.maxWidth = "none";
    content.style.margin = "0";
    scroller.scrollLeft = 0;
    const step = w + EPUB_PAGE_GAP;
    const maxLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    epubPageCount = Math.max(1, Math.round(maxLeft / step) + 1);
    let page = Math.round(ratio * (epubPageCount - 1));
    if (anchor) {
      const el = findEpubAnchor(anchor);
      if (el) {
        const rect = el.getBoundingClientRect();
        const scrollerRect = scroller.getBoundingClientRect();
        const absLeft = rect.left - scrollerRect.left + scroller.scrollLeft;
        page = Math.floor(absLeft / step);
      }
    }
    scroller.scrollLeft = Math.max(0, Math.min(epubPageCount - 1, page)) * step;
    updateEpubPageIndicator();
  } else {
    content.style.width = "";
    content.style.height = "";
    content.style.columnWidth = "";
    content.style.columnGap = "";
    content.style.columnFill = "";
    content.style.maxWidth = "";
    content.style.margin = "";
    scroller.scrollLeft = 0;
    const applyScroll = () => {
      if (anchor) {
        const el = findEpubAnchor(anchor);
        if (el) {
          scroller.scrollTop = Math.max(0, el.offsetTop - 12);
          return;
        }
      }
      const max = scroller.scrollHeight - scroller.clientHeight;
      scroller.scrollTop = max > 0 ? ratio * max : 0;
    };
    applyScroll();
    requestAnimationFrame(applyScroll);
  }
}

function turnEpubPage(delta: number): void {
  if (!epubPaged) return;
  const scroller = document.getElementById("epub-scroll");
  if (!scroller) return;
  const step = Math.max(1, scroller.clientWidth);
  const current = Math.round(scroller.scrollLeft / step);
  const target = Math.max(0, Math.min(epubPageCount - 1, current + delta));
  scroller.scrollLeft = target * step;
  updateEpubPageIndicator();
  saveEpubPos();
}

function setEpubMode(paged: boolean): void {
  if (epubPaged === paged) return;
  const scroller = document.getElementById("epub-scroll");
  if (!scroller) return;
  const ratio = epubCurrentRatio();
  epubPaged = paged;
  try {
    localStorage.setItem(EPUB_MODE_KEY, paged ? "paged" : "scroll");
  } catch {
    // 僅本次生效
  }
  scroller.classList.toggle("paged", paged);
  const pager = document.getElementById("epub-pager");
  if (pager) pager.hidden = !paged;
  layoutEpubContent(ratio);
  applyEpubTypography();
  updateEpubFabPos();
}

function reflowEpub(): void {
  const ratio = epubCurrentRatio();
  applyEpubTypography();
  layoutEpubContent(ratio);
}

// ---------- EPUB 全螢幕閱讀 ----------

function updateEpubFabPos(): void {
  const pos = document.getElementById("epub-fab-pos");
  if (!pos) return;
  if (epubPaged) pos.textContent = `${epubPage} / ${epubPageCount}`;
  else if (epubMeta) pos.textContent = `${epubChapter + 1} / ${epubMeta.chapters.length} 章`;
}

function clearEpubToolbarTimer(): void {
  if (epubToolbarTimer !== undefined) {
    window.clearTimeout(epubToolbarTimer);
    epubToolbarTimer = undefined;
  }
}

function hideEpubToolbar(): void {
  document.body.classList.remove("epub-toolbar-shown");
  clearEpubToolbarTimer();
}

function showEpubToolbar(autoHideMs = 4500): void {
  if (!epubImmersive) return;
  document.body.classList.add("epub-toolbar-shown");
  clearEpubToolbarTimer();
  if (autoHideMs > 0) {
    epubToolbarTimer = window.setTimeout(() => hideEpubToolbar(), autoHideMs);
  }
}

function updateEpubFullscreenButton(): void {
  const btn = document.getElementById("epub-fullscreen");
  if (!btn) return;
  btn.textContent = epubImmersive ? "退出全屏" : "全屏";
  btn.title = epubImmersive ? "退出全屏（Esc）" : "全螢幕閱讀";
}

async function applySystemFullscreen(on: boolean): Promise<void> {
  if (isTauri()) {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().setFullscreen(on);
    } catch (e) {
      log(`切換全螢幕失敗：${String(e)}`, "err");
    }
    return;
  }
  try {
    if (on) {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen?.();
    } else if (document.fullscreenElement) {
      await document.exitFullscreen?.();
    }
  } catch {
    // 瀏覽器不允許自動全螢幕時仍保留沉浸式版面
  }
}

function relayoutAfterImmersive(ratio: number): void {
  const run = () => {
    if (state.kind !== "epub" || !epubBytes) return;
    layoutEpubContent(ratio);
    updateEpubFabPos();
  };
  requestAnimationFrame(run);
  window.setTimeout(run, 300);
}

async function setEpubImmersive(on: boolean): Promise<void> {
  if (on) {
    if (state.kind !== "epub" || !epubMeta || epubImmersive) return;
    const ratio = epubCurrentRatio();
    epubImmersive = true;
    document.body.classList.add("epub-immersive");
    hideEpubToolbar();
    updateEpubFullscreenButton();
    relayoutAfterImmersive(ratio);
    await applySystemFullscreen(true);
    relayoutAfterImmersive(ratio);
  } else {
    if (!epubImmersive) return;
    const ratio = epubCurrentRatio();
    epubImmersive = false;
    document.body.classList.remove("epub-immersive");
    hideEpubToolbar();
    updateEpubFullscreenButton();
    await applySystemFullscreen(false);
    relayoutAfterImmersive(ratio);
  }
}

function cleanupEpubImmersive(): void {
  if (!epubImmersive && !document.body.classList.contains("epub-immersive")) return;
  epubImmersive = false;
  document.body.classList.remove("epub-immersive", "epub-toolbar-shown");
  clearEpubToolbarTimer();
  updateEpubFullscreenButton();
  void applySystemFullscreen(false);
}

function epubTurn(delta: number): void {
  if (!epubMeta) return;
  const scroller = document.getElementById("epub-scroll");
  if (!scroller) return;
  const total = epubMeta.chapters.length;
  if (epubPaged) {
    const step = Math.max(1, scroller.clientWidth);
    const current = Math.round(scroller.scrollLeft / step);
    const target = current + delta;
    if (target < 0) {
      if (epubChapter > 0) void showEpubChapter(epubChapter - 1, 1);
      return;
    }
    if (target >= epubPageCount) {
      if (epubChapter < total - 1) void showEpubChapter(epubChapter + 1, 0);
      return;
    }
    turnEpubPage(delta);
    return;
  }
  const max = scroller.scrollHeight - scroller.clientHeight;
  if (delta > 0 && scroller.scrollTop >= max - 2) {
    if (epubChapter < total - 1) void showEpubChapter(epubChapter + 1, 0);
    return;
  }
  if (delta < 0 && scroller.scrollTop <= 2) {
    if (epubChapter > 0) void showEpubChapter(epubChapter - 1, 1);
    return;
  }
  const amount = Math.max(120, Math.round(scroller.clientHeight * 0.85));
  scroller.scrollTop = Math.max(0, Math.min(max, scroller.scrollTop + delta * amount));
  saveEpubPos();
}

async function epubGoHome(): Promise<void> {
  saveEpubPos();
  await setEpubImmersive(false);
  openBookshelf();
}

function epubGoFirstChapter(): void {
  epubPendingAnchor = "";
  epubPendingText = "";
  void showEpubChapter(0, 0);
}

function resolveEpubPath(baseDir: string, href: string): string {
  const clean = href.split("?")[0];
  const parts = clean.startsWith("/") ? [] : baseDir.split("/").filter(Boolean);
  for (const seg of clean.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") parts.pop();
    else parts.push(seg);
  }
  return parts.join("/");
}

function epubFragmentScroll(fragment: string): void {
  if (!fragment) return;
  layoutEpubContent(epubCurrentRatio(), fragment);
}

async function handleEpubLink(href: string): Promise<void> {
  if (!epubMeta) return;
  if (/^https?:/i.test(href)) {
    try {
      if (isTauri()) await openUrl(href);
      else window.open(href, "_blank", "noopener,noreferrer");
    } catch (e) {
      log(`無法開啟連結：${String(e)}`, "err");
    }
    return;
  }
  if (/^(mailto|tel):/i.test(href)) {
    try {
      if (isTauri()) await openUrl(href);
      else window.open(href, "_blank");
    } catch {
      // 忽略無法開啟的外部連結
    }
    return;
  }
  const hashIdx = href.indexOf("#");
  const rawPath = hashIdx >= 0 ? href.slice(0, hashIdx) : href;
  const rawFrag = hashIdx >= 0 ? href.slice(hashIdx + 1) : "";
  let fragment = rawFrag;
  try {
    fragment = decodeURIComponent(rawFrag);
  } catch {
    // 保留原始片段
  }
  const currentPath = epubMeta.chapters[epubChapter]?.href || "";
  const baseDir = currentPath.includes("/") ? currentPath.slice(0, currentPath.lastIndexOf("/")) : "";
  let decodedPath = rawPath;
  try {
    decodedPath = decodeURIComponent(rawPath);
  } catch {
    // 保留原始路徑
  }
  const resolved = rawPath ? resolveEpubPath(baseDir, decodedPath) : currentPath;
  const idx = epubMeta.chapters.findIndex((c) => c.href === resolved);
  if (idx < 0) return;
  if (idx === epubChapter) {
    if (fragment) epubFragmentScroll(fragment);
    return;
  }
  epubPendingAnchor = fragment;
  epubPendingText = "";
  await showEpubChapter(idx, 0);
}

function scrollToEpubText(needle: string): void {
  const article = document.getElementById("epub-content");
  const scroller = document.getElementById("epub-scroll");
  if (!article || !scroller || !needle) return;
  const lower = needle.toLowerCase();
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node.nodeValue || "";
    const idx = text.toLowerCase().indexOf(lower);
    if (idx < 0) continue;
    try {
      const range = document.createRange();
      range.setStart(node, idx);
      range.setEnd(node, Math.min(text.length, idx + needle.length));
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const scrollerRect = scroller.getBoundingClientRect();
      if (epubPaged) {
        const step = Math.max(1, scroller.clientWidth);
        const absLeft = rect.left - scrollerRect.left + scroller.scrollLeft;
        const page = Math.max(0, Math.floor(absLeft / step));
        scroller.scrollLeft = page * step;
        updateEpubPageIndicator();
      } else {
        scroller.scrollTop += rect.top - scrollerRect.top - 60;
      }
      return;
    } catch {
      continue;
    }
  }
}

function epubBookKey(): string {
  return `${state.name}:${state.size}`;
}

function getEpubBookmarks(): EpubBookmark[] {
  const list = epubBmStore[epubBookKey()];
  return Array.isArray(list) ? list : [];
}

function saveEpubBookmarks(list: EpubBookmark[]): void {
  epubBmStore[epubBookKey()] = list.slice(0, 20);
  try {
    localStorage.setItem(EPUB_BM_KEY, JSON.stringify(epubBmStore));
  } catch {
    // 寫入失敗時僅本次有效
  }
}

function renderEpubBookmarks(): void {
  const box = document.getElementById("epub-bm-list");
  if (!box) return;
  box.replaceChildren();
  const list = getEpubBookmarks();
  if (!list.length) {
    const empty = document.createElement("div");
    empty.className = "epub-bm-empty";
    empty.textContent = "尚無書籤";
    box.append(empty);
    return;
  }
  list.forEach((bm, i) => {
    const row = document.createElement("div");
    row.className = "epub-bm-row";
    const jump = document.createElement("button");
    jump.type = "button";
    jump.className = "epub-bm-jump";
    jump.textContent = bm.label;
    jump.addEventListener("click", () => {
      $("epub-toc-modal").hidden = true;
      epubPendingAnchor = "";
      epubPendingText = "";
      void showEpubChapter(bm.chapter, bm.ratio);
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "epub-bm-del";
    del.textContent = "刪除";
    del.addEventListener("click", () => {
      const next = getEpubBookmarks().filter((_, idx) => idx !== i);
      saveEpubBookmarks(next);
      renderEpubBookmarks();
    });
    row.append(jump, del);
    box.append(row);
  });
}

function addEpubBookmark(): void {
  if (!epubMeta) return;
  const ratio = epubCurrentRatio();
  const title = epubMeta.chapters[epubChapter]?.title || `第 ${epubChapter + 1} 章`;
  const label = `${title} · ${Math.round(ratio * 100)}%`;
  const list = getEpubBookmarks();
  const exists = list.some(
    (x) => x.chapter === epubChapter && Math.abs(x.ratio - ratio) < 0.02,
  );
  if (!exists) {
    list.unshift({ chapter: epubChapter, ratio, label, at: Date.now() });
    saveEpubBookmarks(list);
  }
  renderEpubBookmarks();
}

function renderEpubSearch(query: string): void {
  if (!epubMeta || !epubBytes) return;
  const list = $("epub-toc-list");
  list.replaceChildren();
  const q = query.trim();
  const token = ++epubSearchToken;
  if (!q) {
    $("epub-toc-title").textContent = `目錄（${getEpubTocItems().length}）`;
    renderEpubTocItems();
    return;
  }
  const lower = q.toLowerCase();
  const results: { chapter: number; title: string; snippet: string }[] = [];
  for (const ch of epubMeta.chapters) {
    if (results.length >= 30) break;
    if (token !== epubSearchToken) return;
    try {
      const content = epub_chapter_js(epubBytes, ch.index) as { title: string; html: string };
      const doc = new DOMParser().parseFromString(
        `<div>${sanitizeEpubHtml(content.html)}</div>`,
        "text/html",
      );
      const text = (doc.body.textContent || "").replace(/\s+/g, " ");
      const lowerText = text.toLowerCase();
      let idx = lowerText.indexOf(lower);
      let perChapter = 0;
      while (idx >= 0 && perChapter < 3 && results.length < 30) {
        const start = Math.max(0, idx - 16);
        const end = Math.min(text.length, idx + q.length + 30);
        const snippet =
          `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
        results.push({ chapter: ch.index, title: epubMeta.chapters[ch.index]?.title || ch.title, snippet });
        perChapter++;
        idx = lowerText.indexOf(lower, idx + Math.max(1, q.length));
      }
    } catch {
      // 個別章節解析失敗略過
    }
  }
  if (token !== epubSearchToken) return;
  $("epub-toc-title").textContent = `搜尋結果（${results.length}）`;
  if (!results.length) {
    const empty = document.createElement("div");
    empty.className = "epub-toc-empty";
    empty.textContent = "找不到相符的內容";
    list.append(empty);
    return;
  }
  for (const r of results) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "epub-toc-item epub-search-item";
    const title = document.createElement("span");
    title.className = "epub-search-title";
    title.textContent = r.title;
    const snippet = document.createElement("span");
    snippet.className = "epub-search-snippet";
    snippet.textContent = r.snippet;
    btn.append(title, snippet);
    btn.addEventListener("click", () => {
      $("epub-toc-modal").hidden = true;
      epubPendingAnchor = "";
      epubPendingText = q;
      void showEpubChapter(r.chapter, 0);
    });
    list.append(btn);
  }
}

function getEpubTocItems(): { title: string; chapter: number; level: number; fragment: string }[] {
  if (!epubMeta) return [];
  return epubMeta.toc?.length
    ? epubMeta.toc
    : epubMeta.chapters.map((c) => ({
        title: c.title,
        chapter: c.index,
        level: 1,
        fragment: "",
      }));
}

function renderEpubTocItems(): void {
  const list = document.getElementById("epub-toc-list");
  if (!list || !epubMeta) return;
  list.replaceChildren();
  for (const ch of getEpubTocItems()) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `epub-toc-item${ch.chapter === epubChapter ? " active" : ""}`;
    btn.style.paddingLeft = `${10 + (Math.max(1, ch.level) - 1) * 16}px`;
    btn.textContent = ch.title;
    btn.addEventListener("click", () => {
      $("epub-toc-modal").hidden = true;
      epubPendingAnchor = ch.fragment || "";
      epubPendingText = "";
      void showEpubChapter(ch.chapter, 0);
    });
    list.append(btn);
  }
}

function renderEpubShell(): void {
  epubView.innerHTML = `
    <div class="epub-toolbar" id="epub-toolbar">
      <button id="epub-toc" type="button">目錄</button>
      <button id="epub-prev" type="button">上一章</button>
      <span class="epub-pos" id="epub-pos"></span>
      <button id="epub-next" type="button">下一章</button>
      <span class="spacer"></span>
      <button id="epub-mode" type="button"></button>
      <button id="epub-line" type="button"></button>
      <button id="epub-family" type="button"></button>
      <button id="epub-font-down" type="button" aria-label="縮小字級">A−</button>
      <button id="epub-font-up" type="button" aria-label="放大字級">A+</button>
      <button id="epub-fullscreen" type="button">全屏</button>
    </div>
    <div class="epub-scroll${epubPaged ? " paged" : ""}" id="epub-scroll">
      <article class="epub-content" id="epub-content"></article>
    </div>
    <div class="epub-pager" id="epub-pager"${epubPaged ? "" : " hidden"}>
      <button id="epub-page-prev" type="button">‹ 上一頁</button>
      <span class="epub-page-pos" id="epub-page-pos">1 / 1</span>
      <button id="epub-page-next" type="button">下一頁 ›</button>
    </div>
    <div class="epub-reveal-zone" id="epub-reveal-zone" title="顯示工具列"></div>
    <div class="epub-fab" id="epub-fab">
      <button id="epub-fab-home" type="button">回首頁</button>
      <button id="epub-fab-first" type="button">第一章</button>
      <button id="epub-fab-prev" type="button" aria-label="上一頁">▲ 上一頁</button>
      <span class="epub-fab-pos" id="epub-fab-pos"></span>
      <button id="epub-fab-next" type="button" aria-label="下一頁">▼ 下一頁</button>
      <button id="epub-fab-exit" type="button" aria-label="退出全屏" title="退出全屏">退出</button>
    </div>`;
  $("epub-toc").addEventListener("click", openEpubToc);
  $("epub-prev").addEventListener("click", () => {
    epubPendingAnchor = "";
    epubPendingText = "";
    void showEpubChapter(epubChapter - 1, 0);
  });
  $("epub-next").addEventListener("click", () => {
    epubPendingAnchor = "";
    epubPendingText = "";
    void showEpubChapter(epubChapter + 1, 0);
  });
  $("epub-mode").addEventListener("click", () => setEpubMode(!epubPaged));
  $("epub-line").addEventListener("click", () => {
    const options = [1.6, 1.85, 2.1];
    epubLineHeight = options[(options.indexOf(epubLineHeight) + 1) % 3];
    try {
      localStorage.setItem(EPUB_LINE_KEY, String(epubLineHeight));
    } catch {
      // 僅本次生效
    }
    reflowEpub();
  });
  $("epub-family").addEventListener("click", () => {
    epubSerif = !epubSerif;
    try {
      localStorage.setItem(EPUB_FAMILY_KEY, epubSerif ? "serif" : "sans");
    } catch {
      // 僅本次生效
    }
    reflowEpub();
  });
  $("epub-font-down").addEventListener("click", () => changeEpubFont(-2));
  $("epub-font-up").addEventListener("click", () => changeEpubFont(2));
  $("epub-fullscreen").addEventListener("click", () => void setEpubImmersive(!epubImmersive));
  $("epub-fab-home").addEventListener("click", () => void epubGoHome());
  $("epub-fab-first").addEventListener("click", epubGoFirstChapter);
  $("epub-fab-prev").addEventListener("click", () => epubTurn(-1));
  $("epub-fab-next").addEventListener("click", () => epubTurn(1));
  $("epub-fab-exit").addEventListener("click", () => void setEpubImmersive(false));
  $("epub-page-prev").addEventListener("click", () => epubTurn(-1));
  $("epub-page-next").addEventListener("click", () => epubTurn(1));

  const revealZone = $("epub-reveal-zone");
  let revealStartY = 0;
  revealZone.addEventListener("pointerdown", (e) => {
    revealStartY = e.clientY;
  });
  revealZone.addEventListener("pointerup", (e) => {
    if (e.clientY - revealStartY >= 12) showEpubToolbar();
  });
  revealZone.addEventListener("click", (e) => {
    e.preventDefault();
    showEpubToolbar();
  });
  const toolbar = $("epub-toolbar");
  toolbar.addEventListener("pointerdown", () => {
    if (epubImmersive) showEpubToolbar();
  });
  $("epub-scroll").addEventListener("pointerdown", () => {
    if (epubImmersive) hideEpubToolbar();
  });
  $("epub-scroll").addEventListener("scroll", () => {
    if (epubPaged) updateEpubPageIndicator();
    if (epubImmersive) hideEpubToolbar();
    if (epubSaveTimer) return;
    epubSaveTimer = window.setTimeout(() => {
      epubSaveTimer = undefined;
      saveEpubPos();
    }, 250);
  });
  $("epub-scroll").addEventListener(
    "wheel",
    (e) => {
      if (!epubPaged) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      if (Math.abs(e.deltaY) < 8) return;
      e.preventDefault();
      if (epubWheelLock) return;
      epubWheelLock = true;
      window.setTimeout(() => {
        epubWheelLock = false;
      }, 220);
      turnEpubPage(e.deltaY > 0 ? 1 : -1);
    },
    { passive: false },
  );
  $("epub-content").addEventListener("click", (e) => {
    const target = e.target as HTMLElement | null;
    const link = target?.closest("a") as HTMLAnchorElement | null;
    if (!link) return;
    const href = link.getAttribute("href") || "";
    if (!href) return;
    e.preventDefault();
    void handleEpubLink(href);
  });
  applyEpubTypography();
  updateEpubFullscreenButton();
  updateEpubFabPos();
}

async function showEpubChapter(index: number, ratio = 0): Promise<void> {
  if (!epubBytes || !epubMeta) return;
  const total = epubMeta.chapters.length;
  if (index < 0 || index >= total) return;
  try {
    const content = epub_chapter_js(epubBytes, index) as { title: string; html: string };
    const article = document.getElementById("epub-content");
    if (!article) return;
    epubChapter = index;
    const anchor = epubPendingAnchor;
    const pendingText = epubPendingText;
    epubPendingAnchor = "";
    epubPendingText = "";
    article.innerHTML = sanitizeEpubHtml(content.html);
    $("epub-pos").textContent = `${index + 1} / ${total} · ${epubMeta.chapters[index].title}`;
    $<HTMLButtonElement>("epub-prev").disabled = index <= 0;
    $<HTMLButtonElement>("epub-next").disabled = index >= total - 1;
    applyEpubTypography();
    layoutEpubContent(ratio, anchor);
    updateEpubFabPos();
    if (pendingText) {
      scrollToEpubText(pendingText);
      requestAnimationFrame(() => scrollToEpubText(pendingText));
    }
    if (epubSaveTimer) {
      window.clearTimeout(epubSaveTimer);
      epubSaveTimer = undefined;
    }
    if (anchor) saveEpubPos(index);
    else saveEpubPos(index, ratio);
  } catch (e) {
    log(`EPUB 章節載入失敗：${String(e)}`, "err");
    document.body.classList.remove("log-hidden");
  }
}

function changeEpubFont(delta: number): void {
  epubFontSize = Math.max(14, Math.min(26, epubFontSize + delta));
  try {
    localStorage.setItem(EPUB_FONT_KEY, String(epubFontSize));
  } catch {
    // 僅本次生效
  }
  reflowEpub();
}

window.addEventListener("resize", () => {
  if (state.kind !== "epub" || !epubBytes) return;
  const ratio = epubCurrentRatio();
  requestAnimationFrame(() => layoutEpubContent(ratio));
});

document.addEventListener("keydown", (e) => {
  if (state.kind !== "epub" || !epubMeta) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
  if (e.key === "Escape" && epubImmersive && $("epub-toc-modal").hidden && $("bookshelf-modal").hidden) {
    e.preventDefault();
    void setEpubImmersive(false);
    return;
  }
  if (!$("epub-toc-modal").hidden || !$("bookshelf-modal").hidden) return;
  if (!epubPaged && !epubImmersive) return;
  const forward =
    e.key === "ArrowRight" ||
    e.key === "PageDown" ||
    (epubImmersive && e.key === "ArrowDown");
  const backward =
    e.key === "ArrowLeft" ||
    e.key === "PageUp" ||
    (epubImmersive && e.key === "ArrowUp");
  if (forward) {
    e.preventDefault();
    epubTurn(1);
  } else if (backward) {
    e.preventDefault();
    epubTurn(-1);
  }
});

function openEpubToc(): void {
  if (!epubMeta) return;
  const info = $("epub-book-info");
  info.replaceChildren();
  if (epubCurrentCover) {
    const img = document.createElement("img");
    img.src = epubCurrentCover;
    img.alt = "";
    info.append(img);
  }
  const metaBox = document.createElement("div");
  metaBox.className = "epub-book-meta";
  const bookTitle = document.createElement("strong");
  bookTitle.textContent = epubMeta.title || state.name;
  metaBox.append(bookTitle);
  if (epubMeta.author) {
    const author = document.createElement("span");
    author.textContent = epubMeta.author;
    metaBox.append(author);
  }
  info.append(metaBox);
  $<HTMLInputElement>("epub-search").value = "";
  $("epub-toc-title").textContent = `目錄（${getEpubTocItems().length}）`;
  renderEpubTocItems();
  renderEpubBookmarks();
  $("epub-toc-modal").hidden = false;
}

$("epub-search").addEventListener("input", () => {
  const input = $<HTMLInputElement>("epub-search");
  if (epubSearchTimer) window.clearTimeout(epubSearchTimer);
  epubSearchTimer = window.setTimeout(() => {
    epubSearchTimer = undefined;
    renderEpubSearch(input.value);
  }, 200);
});
$("epub-bm-add").addEventListener("click", addEpubBookmark);
$("epub-toc-close").addEventListener("click", () => {
  $("epub-toc-modal").hidden = true;
});
$("epub-toc-modal").addEventListener("click", (e) => {
  if (e.target === $("epub-toc-modal")) $("epub-toc-modal").hidden = true;
});

async function openEpub(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  try {
    cleanupEpubImmersive();
    const meta = epub_meta_js(file.bytes) as EpubMeta;
    if (!meta.chapters?.length) throw new Error("EPUB 沒有章節");
    epubBytes = file.bytes;
    epubMeta = meta;
    epubChapter = 0;
    epubPendingAnchor = "";
    epubPendingText = "";
    state.path = file.path || null;
    state.name = file.name;
    state.size = file.bytes.length;
    state.dirty = false;
    setKind("epub");
    refreshInfo();
    renderEpubShell();
    const saved = loadEpubPos();
    const startChapter = saved?.chapter ?? 0;
    epubCurrentCover = await makeEpubThumb(meta.cover || "");
    if (file.path) {
      upsertEpubRecent({
        name: file.name,
        path: file.path,
        size: file.bytes.length,
        title: meta.title || file.name,
        author: meta.author || "",
        cover: epubCurrentCover,
        chapter: startChapter,
        ratio: saved?.ratio ?? 0,
        total: meta.chapters.length,
        updatedAt: Date.now(),
      });
    }
    await showEpubChapter(startChapter, saved?.ratio ?? 0);
    const author = meta.author ? `／${meta.author}` : "";
    log(
      `開啟 ${file.name} — ${fmtSize(file.bytes.length)}（EPUB《${meta.title}》${author}，${meta.chapters.length} 章）`,
      "ok",
    );
  } catch (e) {
    log(`EPUB 開啟失敗：${String(e)}`, "err");
    document.body.classList.remove("log-hidden");
  }
}

// ---------- 書櫃（最近閱讀的 EPUB） ----------

function renderBookshelf(): void {
  const list = $("bookshelf-list");
  list.replaceChildren();
  if (!epubRecent.length) {
    const empty = document.createElement("div");
    empty.className = "bookshelf-empty";
    empty.textContent = "尚無最近閱讀的書。開啟 EPUB 後會出現在這裡。";
    list.append(empty);
    return;
  }
  for (const item of epubRecent) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "bookshelf-item";
    if (item.cover) {
      const img = document.createElement("img");
      img.className = "bookshelf-cover";
      img.src = item.cover;
      img.alt = "";
      btn.append(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "bookshelf-cover";
      ph.textContent = "無封面";
      btn.append(ph);
    }
    const title = document.createElement("span");
    title.className = "bookshelf-title";
    title.textContent = item.title || item.name;
    const sub = document.createElement("span");
    sub.className = "bookshelf-sub";
    const pct =
      item.total > 0
        ? Math.min(100, Math.max(0, Math.round(((item.chapter + item.ratio) / item.total) * 100)))
        : 0;
    sub.textContent = `${item.author || "未知作者"}${item.total > 0 ? ` · ${pct}%` : ""}`;
    btn.append(title, sub);
    btn.addEventListener("click", () => void openEpubFromRecent(item));
    list.append(btn);
  }
}

function openBookshelf(): void {
  renderBookshelf();
  $("bookshelf-modal").hidden = false;
}

function closeBookshelf(): void {
  $("bookshelf-modal").hidden = true;
}

async function openEpubFromRecent(item: EpubRecent): Promise<void> {
  if (!item.path) return;
  const file = await gateway.openPath(item.path);
  if (!file) {
    epubRecent = epubRecent.filter((x) => !(x.name === item.name && x.size === item.size));
    saveEpubRecent();
    renderBookshelf();
    $("bookshelf-modal").hidden = false;
    log(`無法開啟書櫃中的《${item.title || item.name}》（檔案已移動或權限失效）`, "err");
    document.body.classList.remove("log-hidden");
    return;
  }
  closeBookshelf();
  await handleOpenedFile({ path: item.path, name: item.name, bytes: file.bytes });
}

$("btn-bookshelf").addEventListener("click", openBookshelf);
$("bookshelf-close").addEventListener("click", closeBookshelf);
$("bookshelf-modal").addEventListener("click", (e) => {
  if (e.target === $("bookshelf-modal")) closeBookshelf();
});

async function handleOpenedFile(file: {
  path: string;
  name: string;
  bytes: Uint8Array;
}): Promise<void> {
  // 切換檔案：清掉上一個檔的圖片 Blob URL
  clearImages();
  pdfBytes = null;
  odfKind = null;

  // 舊版 Excel／PowerPoint 尚未支援，明確拒絕（不要當純文字解碼）
  if (/\.(xls|ppt)$/i.test(file.name)) {
    log(
      `不支援舊版 Office 檔案：${file.name}\n` +
        `請先用 Excel／PowerPoint 另存為 .xlsx／.pptx 再開啟。`,
      "err",
    );
    document.body.classList.remove("log-hidden");
    return;
  }

  const kind = detectKind(file.name);

  // .doc 唯讀；若 .docx 其實是 OLE（改過副檔名）也走 .doc 讀取
  if (kind === "doc" || (kind === "docx" && hasOleMagic(file.bytes))) {
    await openDoc(file);
    return;
  }

  if (hasOleMagic(file.bytes)) {
    log(
      `不支援這個舊版 Office 檔案：${file.name}\n` +
        `目前只支援舊版 Word（.doc）唯讀。`,
      "err",
    );
    document.body.classList.remove("log-hidden");
    return;
  }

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
  if (kind === "xlsx") {
    await openXlsx(file);
    return;
  }
  if (kind === "pptx") {
    await openPptx(file);
    return;
  }
  if (kind === "epub") {
    await openEpub(file);
    return;
  }

  if (file.bytes.length >= LARGE_TEXT_BYTES) {
    const mb = (file.bytes.length / 1024 / 1024).toFixed(0);
    const ok = await confirmOpen(
      `這個文字檔有 ${mb} MB，解碼與顯示可能造成卡頓。要繼續嗎？`,
    );
    if (!ok) {
      log(`已取消開啟 ${file.name}（${mb} MB）`);
      return;
    }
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

async function saveFile(forceAs: boolean, auto = false): Promise<void> {
  if (!state.name || state.kind === "pdf" || state.kind === "doc") return;
  if (
    state.kind === "odf" &&
    paragraphDocKind !== "odt" &&
    slideKind !== "odp" &&
    !(sheetFormat === "ods" && xlsxSheets.length)
  ) {
    return;
  }
  if (state.kind === "docx") {
    await saveDocx(forceAs);
    return;
  }
  // ODT 的段落在 state.kind 仍是 "odf"，必須明確導到段落存檔
  if (state.kind === "odf" && paragraphDocKind === "odt") {
    await saveDocx(forceAs);
    return;
  }
  // ODS 借用 XLSX 的表格 UI，存檔走 ODF 版寫回
  if (state.kind === "odf" && sheetFormat === "ods" && xlsxSheets.length) {
    await saveXlsx(forceAs);
    return;
  }
  if (state.kind === "xlsx") {
    await saveXlsx(forceAs);
    return;
  }
  if (state.kind === "pptx" || slideKind === "odp") {
    await saveSlides(forceAs);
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
      `${auto ? "已自動存檔" : "已存檔"} ${state.name} — ${fmtSize(bytes.length)}${gateway.kind === "browser" ? "（瀏覽器僅能下載副本）" : ""}`,
      "ok",
    );
  } catch (e) {
    log(`存檔失敗：${String(e)}`, "err");
  }
}

// ---------- 新檔與自動存檔 ----------

const newMenu = $("new-menu");

function closeNewMenu(): void {
  newMenu.hidden = true;
}

$("btn-new").addEventListener("click", (e) => {
  e.stopPropagation();
  newMenu.hidden = !newMenu.hidden;
});

newMenu.addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest(
    "[data-ext]",
  ) as HTMLElement | null;
  if (!btn?.dataset.ext) return;
  closeNewMenu();
  void createNewDocument(btn.dataset.ext === "md" ? "md" : "txt");
});

document.addEventListener("click", (e) => {
  if (!newMenu.hidden && !(e.target as HTMLElement).closest(".new-file")) {
    closeNewMenu();
  }
  if (!moreMenu.hidden && !(e.target as HTMLElement).closest(".more")) {
    moreMenu.hidden = true;
  }
});

// ---------- 更多選單（自我測試／檢查更新／記錄）----------

const moreMenu = $("more-menu");

$("btn-more").addEventListener("click", (e) => {
  e.stopPropagation();
  moreMenu.hidden = !moreMenu.hidden;
});

moreMenu.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("button")) moreMenu.hidden = true;
});

async function createNewDocument(kind: "txt" | "md"): Promise<void> {
  try {
    await flushAutoSave();
    clearImages();
    const suggested = kind === "md" ? "未命名.md" : "未命名.txt";
    const picked = await gateway.createFile(
      suggested,
      kind === "md" ? "text/markdown" : "text/plain",
    );
    if (!picked) {
      log("已取消新增");
      return;
    }
    // 寫入空檔只是初始化；失敗（例如 SAF 授權限制）不應阻止進入編輯
    try {
      await gateway.save(picked.path, picked.name, new Uint8Array(0), false);
    } catch (e) {
      log(`警告：初始化檔案失敗（${String(e)}），仍可繼續編輯`, "err");
    }

    const realKind = /\.md$/i.test(picked.name) ? "md" : "txt";
    state.path = picked.path;
    state.name = picked.name;
    state.size = 0;
    state.encoding = "UTF-8";
    state.bom = false;
    state.eol = "LF";
    state.dirty = false;
    docxBytes = null;
    docxParagraphs = [];
    editor.value = "";
    setKind(realKind);
    refreshInfo();
    renderPreview();
    editor.focus();
    log(`已建立 ${picked.name}（${realKind.toUpperCase()}，可直接編輯）`, "ok");
  } catch (e) {
    log(`建立新檔失敗：${String(e)}`, "err");
    // 記錄面板預設關閉，失敗時主動打開讓使用者看到原因
    document.body.classList.remove("log-hidden");
  }
}

/** TXT／MD 停止輸入 1.5 秒後自動存檔；未命名（沒有路徑）不自動存 */
let autoSaveTimer: number | undefined;
let autoSaving = false;

function scheduleAutoSave(): void {
  if (state.kind !== "txt" && state.kind !== "md") return;
  if (!state.path) return;
  window.clearTimeout(autoSaveTimer);
  autoSaveTimer = window.setTimeout(() => void autoSaveNow(), 1500);
}

async function autoSaveNow(): Promise<void> {
  if (autoSaving || !state.dirty || !state.path) return;
  if (state.kind !== "txt" && state.kind !== "md") return;
  autoSaving = true;
  try {
    await saveFile(false, true);
  } finally {
    autoSaving = false;
  }
}

async function flushAutoSave(): Promise<void> {
  window.clearTimeout(autoSaveTimer);
  autoSaveTimer = undefined;
  await autoSaveNow();
}

window.addEventListener("blur", () => void flushAutoSave());

// ---------- 關閉檔案 ----------

/** 圖片全螢幕預覽 */
function showImage(url: string): void {
  $<HTMLImageElement>("img-full").src = url;
  $("img-modal").hidden = false;
}

$("img-modal").addEventListener("click", () => {
  $("img-modal").hidden = true;
  $<HTMLImageElement>("img-full").removeAttribute("src");
});

// ---------- 列印 ----------

interface PrintPrinter {
  name: string;
  isDefault: boolean;
  detail: string;
}

interface PrintSettingsData {
  copies: number;
  pageRanges: string;
  paperSize: string;
  orientation: string;
  duplex: string;
  colorMode: string;
}

const PRINT_CSS = `
.print-doc {
  font-family: "Microsoft JhengHei", "Noto Sans TC", "PingFang TC", sans-serif;
  color: #111;
  background: #fff;
  font-size: 11pt;
  line-height: 1.6;
}
.print-doc h1 { font-size: 20pt; margin: 0.6em 0 0.3em; }
.print-doc h2 { font-size: 16pt; margin: 0.6em 0 0.3em; }
.print-doc h3 { font-size: 14pt; margin: 0.6em 0 0.3em; }
.print-doc h4, .print-doc h5, .print-doc h6 { font-size: 12pt; margin: 0.6em 0 0.3em; }
.print-doc p { margin: 0.35em 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.print-doc pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: "Consolas", "Noto Sans Mono", monospace;
  font-size: 10pt;
  margin: 0;
}
.print-doc code { font-family: "Consolas", "Noto Sans Mono", monospace; font-size: 0.95em; }
.print-doc img { max-width: 100%; height: auto; display: block; margin: 6px 0; }
.print-doc img.pdf-page { width: 100%; height: auto; max-height: 100%; object-fit: contain; margin: 0 auto; }
.print-doc .page-break { break-after: page; page-break-after: always; height: 0; }
.print-doc .sheet-title, .print-doc .slide-title { font-weight: 700; font-size: 13pt; margin: 12px 0 4px; }
.print-doc table { border-collapse: collapse; width: 100%; font-size: 9pt; margin-bottom: 10px; }
.print-doc td, .print-doc th { border: 1px solid #999; padding: 3px 5px; vertical-align: top; overflow-wrap: anywhere; }
.print-doc .slide { break-inside: avoid; page-break-inside: avoid; margin-bottom: 12px; }
.print-doc .markdown-body pre { background: #f3f3f3; padding: 6px 8px; border-radius: 4px; }
.print-doc .markdown-body code { background: #f3f3f3; padding: 0 3px; }
.print-doc .markdown-body blockquote { margin: 6px 0; padding-left: 10px; border-left: 3px solid #bbb; color: #444; }
.print-doc .markdown-body ul, .print-doc .markdown-body ol { margin: 0.35em 0; padding-left: 1.6em; }
`;

function printCss(paperSize: string, orientation: string): string {
  const size = paperSize === "Letter" ? "Letter" : "A4";
  const orient = orientation === "landscape" ? "landscape" : "portrait";
  return `@page { size: ${size} ${orient}; margin: 14mm; }\n${PRINT_CSS}`;
}

type PrintPlatform = "windows" | "android" | "browser";
let printPlatform: PrintPlatform = "browser";
let printPrinters: PrintPrinter[] = [];
let printSelected = "";
let printCleanupTimer: number | undefined;

function printEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

function detectPrintPlatform(): PrintPlatform {
  if (!isTauri()) return "browser";
  return /Android/i.test(navigator.userAgent) ? "android" : "windows";
}

function printInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(`plugin:saf-document|${cmd}`, args);
}

const printCopies = $<HTMLInputElement>("print-copies");
const printPaper = $<HTMLSelectElement>("print-paper");
const printRangeMode = $<HTMLSelectElement>("print-range-mode");
const printRange = $<HTMLInputElement>("print-range");
const printOrientation = $<HTMLSelectElement>("print-orientation");
const printDuplex = $<HTMLSelectElement>("print-duplex");
const printColor = $<HTMLSelectElement>("print-color");

/** 只有 Windows 直接送往清單印表機時，App 內參數才生效 */
function printSettingsApply(): boolean {
  return printPlatform === "windows" && printSelected !== "";
}

function syncPrintSettingsUi(): void {
  const apply = printSettingsApply();
  $("print-settings").classList.toggle("disabled", !apply);
  printCopies.disabled = !apply;
  printPaper.disabled = !apply;
  printRangeMode.disabled = !apply;
  printOrientation.disabled = !apply;
  printDuplex.disabled = !apply;
  printColor.disabled = !apply;
  printRange.disabled = !apply || printRangeMode.value !== "custom";
  $("print-settings-hint").textContent = apply
    ? "套用到所選印表機；變更會記住為下次預設"
    : "份數／頁面範圍等請在系統列印視窗設定";
}

interface PrintDefaults {
  copies: number;
  paper: string;
  rangeMode: "all" | "custom";
  range: string;
  orientation: string;
  duplex: string;
  color: string;
}

const PRINT_DEFAULTS_KEY = "docreader-print-defaults";
let printDefaultsTimer: number | undefined;

function factoryPrintDefaults(): PrintDefaults {
  return {
    copies: 1,
    paper: "A4",
    rangeMode: "all",
    range: "",
    orientation: "portrait",
    duplex: "simplex",
    color: "color",
  };
}

function loadPrintDefaults(): PrintDefaults {
  const d = factoryPrintDefaults();
  try {
    const raw = localStorage.getItem(PRINT_DEFAULTS_KEY);
    if (!raw) return d;
    const v = JSON.parse(raw) as Partial<PrintDefaults>;
    if (typeof v.copies === "number" && Number.isInteger(v.copies) && v.copies >= 1 && v.copies <= 99) {
      d.copies = v.copies;
    }
    if (v.paper === "A4" || v.paper === "Letter") d.paper = v.paper;
    if (v.rangeMode === "all" || v.rangeMode === "custom") d.rangeMode = v.rangeMode;
    if (typeof v.range === "string") d.range = v.range;
    if (v.orientation === "portrait" || v.orientation === "landscape") d.orientation = v.orientation;
    if (v.duplex === "simplex" || v.duplex === "duplexLong") d.duplex = v.duplex;
    if (v.color === "color" || v.color === "monochrome") d.color = v.color;
  } catch {
    // 設定損壞時使用出廠預設
  }
  return d;
}

function applyPrintDefaults(d: PrintDefaults): void {
  printCopies.value = String(d.copies);
  printPaper.value = d.paper;
  printRangeMode.value = d.rangeMode;
  printRange.value = d.range;
  printOrientation.value = d.orientation;
  printDuplex.value = d.duplex;
  printColor.value = d.color;
  syncPrintSettingsUi();
  $("print-preview").classList.toggle("mono", d.color === "monochrome");
  updatePrintPreviewSummary();
}

function savePrintDefaults(): void {
  const copiesRaw = printCopies.value.trim();
  const copies = Number.parseInt(copiesRaw, 10);
  if (!/^\d+$/.test(copiesRaw) || copies < 1 || copies > 99) return;
  const rangeMode = printRangeMode.value === "custom" ? "custom" : "all";
  if (rangeMode === "custom" && !parsePageRanges(printRange.value)) return;
  const d: PrintDefaults = {
    copies,
    paper: printPaper.value === "Letter" ? "Letter" : "A4",
    rangeMode,
    range: printRange.value.trim(),
    orientation: printOrientation.value === "landscape" ? "landscape" : "portrait",
    duplex: printDuplex.value === "duplexLong" ? "duplexLong" : "simplex",
    color: printColor.value === "monochrome" ? "monochrome" : "color",
  };
  try {
    localStorage.setItem(PRINT_DEFAULTS_KEY, JSON.stringify(d));
  } catch {
    // 無法寫入時仍可在本次使用
  }
}

function scheduleSavePrintDefaults(): void {
  if (printDefaultsTimer !== undefined) window.clearTimeout(printDefaultsTimer);
  printDefaultsTimer = window.setTimeout(() => {
    printDefaultsTimer = undefined;
    savePrintDefaults();
  }, 250);
}

function resetPrintDefaults(): void {
  if (printDefaultsTimer !== undefined) {
    window.clearTimeout(printDefaultsTimer);
    printDefaultsTimer = undefined;
  }
  try {
    localStorage.removeItem(PRINT_DEFAULTS_KEY);
  } catch {
    // 忽略
  }
  applyPrintDefaults(factoryPrintDefaults());
  schedulePrintPreviewRender();
}

interface ParsedPageRanges {
  normalized: string;
  intervals: [number, number][];
  maxPage: number;
}

function parsePageRanges(raw: string): ParsedPageRanges | null {
  const text = raw.trim();
  if (!text) return null;
  const parts = text
    .split(/[,，]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  const intervals: [number, number][] = [];
  const normalized: string[] = [];
  let maxPage = 0;
  for (const part of parts) {
    const m = /^(\d+)\s*(?:[-–~]\s*(\d+))?$/.exec(part);
    if (!m) return null;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
      return null;
    }
    intervals.push([start, end]);
    normalized.push(m[2] ? `${start}-${end}` : String(start));
    if (end > maxPage) maxPage = end;
  }
  return { normalized: normalized.join(","), intervals, maxPage };
}

function countSelectedPages(parsed: ParsedPageRanges, total: number): number {
  const clipped = parsed.intervals
    .map(([a, b]) => [a, Math.min(b, total)] as [number, number])
    .filter(([a, b]) => a <= b)
    .sort((a, b) => a[0] - b[0]);
  let count = 0;
  let curStart = -1;
  let curEnd = -1;
  for (const [a, b] of clipped) {
    if (a > curEnd + 1) {
      if (curEnd >= curStart && curEnd >= 0) count += curEnd - curStart + 1;
      curStart = a;
      curEnd = b;
    } else if (b > curEnd) {
      curEnd = b;
    }
  }
  if (curEnd >= curStart && curEnd >= 0) count += curEnd - curStart + 1;
  return count;
}

let printBodyCache: string | null = null;
let printBodyPromise: Promise<string | null> | null = null;
let printBodyGeneration = 0;
let printPreviewPages = 0;
let printPreviewToken = 0;
let printPreviewTimer: number | undefined;

function clearPrintBodyCache(): void {
  printBodyGeneration++;
  printBodyCache = null;
  printBodyPromise = null;
}

async function getPrintBody(): Promise<string | null> {
  if (printBodyCache !== null) return printBodyCache;
  if (!printBodyPromise) {
    const gen = printBodyGeneration;
    printBodyPromise = buildPrintBody()
      .then((body) => {
        if (gen === printBodyGeneration) printBodyCache = body;
        return body;
      })
      .finally(() => {
        if (gen === printBodyGeneration) printBodyPromise = null;
      });
  }
  return printBodyPromise;
}

const PRINT_PAPER_MM: Record<string, [number, number]> = {
  A4: [210, 297],
  Letter: [215.9, 279.4],
};
const PRINT_MARGIN_MM = 14;
const PRINT_PAGE_GAP_MM = 4;
const MM_TO_PX = 96 / 25.4;

function updatePrintPreviewSummary(): void {
  const summary = $("print-preview-summary");
  if (!printPreviewPages) return;
  const total = printPreviewPages;
  let selected = total;
  if (printRangeMode.value === "custom") {
    const parsed = parsePageRanges(printRange.value);
    if (!parsed) {
      summary.textContent = `預估共 ${total} 頁 · 頁面範圍格式錯誤`;
      return;
    }
    if (parsed.maxPage > total) {
      summary.textContent = `預估共 ${total} 頁 · 頁碼超出範圍`;
      return;
    }
    selected = countSelectedPages(parsed, total);
  }
  const copiesRaw = printCopies.value.trim();
  const copies = /^\d+$/.test(copiesRaw) ? Number(copiesRaw) : NaN;
  if (!Number.isInteger(copies) || copies < 1 || copies > 99) {
    summary.textContent = `預估共 ${total} 頁 · 份數需為 1–99`;
    return;
  }
  const duplex = printDuplex.value === "duplexLong";
  const sheets = (duplex ? Math.ceil(selected / 2) : selected) * copies;
  const faces = `本次 ${selected} 頁 × ${copies} 份＝${duplex ? `雙面約 ${sheets} 張紙` : `單面 ${sheets} 張紙`}`;
  summary.textContent = `預估共 ${total} 頁 · ${faces}`;
}

function schedulePrintPreviewRender(): void {
  if ($("print-modal").hidden) return;
  if (printPreviewTimer !== undefined) window.clearTimeout(printPreviewTimer);
  printPreviewTimer = window.setTimeout(() => {
    printPreviewTimer = undefined;
    void renderPrintPreview();
  }, 120);
}

async function renderPrintPreview(): Promise<void> {
  const token = ++printPreviewToken;
  const preview = $("print-preview");
  const summary = $("print-preview-summary");
  printPreviewPages = 0;
  summary.textContent = "正在準備預覽…";
  preview.replaceChildren();
  let body: string | null;
  try {
    body = await getPrintBody();
  } catch (e) {
    if (token === printPreviewToken) summary.textContent = `預覽失敗：${String(e)}`;
    return;
  }
  if (token !== printPreviewToken) return;
  if (body === null) {
    summary.textContent = "沒有可預覽的內容";
    preview.innerHTML = '<div class="print-preview-empty">沒有可預覽的內容</div>';
    return;
  }
  await buildPrintPreview(body, token);
}

async function buildPrintPreview(body: string, token: number): Promise<void> {
  const preview = $("print-preview");
  const paper = printPaper.value;
  const orientation = printOrientation.value;
  const dims = PRINT_PAPER_MM[paper] ?? PRINT_PAPER_MM.A4;
  const landscape = orientation === "landscape";
  const pageW = (landscape ? dims[1] : dims[0]) * MM_TO_PX;
  const pageH = (landscape ? dims[0] : dims[1]) * MM_TO_PX;
  const marginPx = PRINT_MARGIN_MM * MM_TO_PX;
  const gapPx = PRINT_PAGE_GAP_MM * MM_TO_PX;
  const contentW = pageW - marginPx * 2;
  const contentH = pageH - marginPx * 2;
  const colGap = marginPx * 2 + gapPx;

  const style = document.createElement("style");
  style.textContent = printCss(paper, orientation);

  const flow = document.createElement("div");
  flow.className = "print-doc print-preview-flow";
  flow.innerHTML = body;
  flow.style.width = `${contentW}px`;
  flow.style.height = `${contentH}px`;
  flow.style.columnWidth = `${contentW}px`;
  flow.style.columnGap = `${colGap}px`;
  flow.style.columnFill = "auto";
  flow.style.marginLeft = `${marginPx}px`;
  flow.style.marginTop = `${marginPx}px`;

  const probe = document.createElement("div");
  probe.style.position = "absolute";
  probe.style.left = "-99999px";
  probe.style.top = "0";
  probe.style.width = `${pageW}px`;
  probe.style.height = `${pageH}px`;
  probe.style.overflow = "auto";
  probe.style.visibility = "hidden";
  probe.append(flow);
  preview.append(style, probe);

  try {
    const imgs = Array.from(flow.querySelectorAll("img"));
    await Promise.all(imgs.map((img) => img.decode().catch(() => {})));
  } catch {
    // 圖片解碼失敗不影響分頁估算
  }
  if (token !== printPreviewToken) return;

  // 多欄內容從 marginLeft 開始；最後一頁右側 margin 不在內容寬度內，需補回
  const measuredW = probe.scrollWidth || flow.scrollWidth + marginPx * 2;
  const totalPages = Math.max(1, Math.round((measuredW + marginPx + gapPx) / (pageW + gapPx)));
  printPreviewPages = totalPages;

  probe.remove();
  const totalW = totalPages * pageW + (totalPages - 1) * gapPx;
  const boxW = Math.max(160, preview.clientWidth - 16);
  const boxH = Math.max(180, Math.min(420, window.innerHeight * 0.46));
  const scale = Math.max(0.08, Math.min(1, boxW / pageW, boxH / pageH));

  const scaler = document.createElement("div");
  scaler.className = "print-preview-scaler";
  scaler.style.width = `${Math.ceil(totalW * scale)}px`;
  scaler.style.height = `${Math.ceil(pageH * scale)}px`;

  const pages = document.createElement("div");
  pages.className = "print-preview-pages";
  pages.style.width = `${totalW}px`;
  pages.style.height = `${pageH}px`;
  pages.style.transform = `scale(${scale})`;

  const frames = document.createElement("div");
  frames.className = "print-preview-frames";
  for (let i = 0; i < totalPages; i++) {
    const frame = document.createElement("div");
    frame.className = "print-preview-page";
    frame.style.left = `${i * (pageW + gapPx)}px`;
    frame.style.width = `${pageW}px`;
    frame.style.height = `${pageH}px`;
    const num = document.createElement("span");
    num.className = "print-preview-page-num";
    num.textContent = String(i + 1);
    frame.append(num);
    frames.append(frame);
  }
  pages.append(frames, flow);
  scaler.append(pages);
  preview.replaceChildren(style, scaler);
  preview.classList.toggle("mono", printColor.value === "monochrome");
  updatePrintPreviewSummary();
}

function readPrintSettings(): PrintSettingsData | null {
  const status = $("print-status");
  const copiesRaw = printCopies.value.trim();
  const copies = Number.parseInt(copiesRaw, 10);
  if (!/^\d+$/.test(copiesRaw) || copies < 1 || copies > 99) {
    status.textContent = "份數需為 1–99 的整數";
    return null;
  }
  let pageRanges = "";
  if (printRangeMode.value === "custom") {
    if (!printRange.value.trim()) {
      status.textContent = "請輸入頁面範圍（例如 1-3,5）";
      return null;
    }
    const parsed = parsePageRanges(printRange.value);
    if (!parsed) {
      status.textContent = "頁面範圍格式錯誤（例如 1-3,5）";
      return null;
    }
    const total = printPreviewPages || (state.kind === "pdf" && viewer ? viewer.total : 0);
    if (total > 0 && parsed.maxPage > total) {
      status.textContent = `頁碼超出範圍（共 ${total} 頁）`;
      return null;
    }
    pageRanges = parsed.normalized;
  }
  return {
    copies,
    pageRanges,
    paperSize: printPaper.value,
    orientation: printOrientation.value,
    duplex: printDuplex.value,
    colorMode: printColor.value,
  };
}

async function blobUrlToDataUrl(url: string): Promise<string> {
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return "";
  }
}

async function printImagesHtml(
  imgs: { url: string; unsupported: boolean }[] | undefined,
): Promise<string> {
  if (!imgs?.length) return "";
  let out = "";
  for (const im of imgs) {
    if (im.unsupported || !im.url) continue;
    const data = await blobUrlToDataUrl(im.url);
    if (data) out += `<img src="${data}" alt="" />`;
  }
  return out;
}

async function buildPrintBody(): Promise<string | null> {
  if (!state.name) return null;
  const kind = state.kind;
  if (kind === "txt") {
    return `<pre>${printEscape(editor.value)}</pre>`;
  }
  if (kind === "md") {
    const rendered = preview.innerHTML.trim();
    return `<div class="markdown-body">${rendered || `<pre>${printEscape(editor.value)}</pre>`}</div>`;
  }
  if (kind === "pdf") {
    if (!pdfBytes) return null;
    const pages = await renderPdfToImages(pdfBytes);
    const parts: string[] = [];
    for (let i = 0; i < pages.length; i++) {
      parts.push(`<img class="pdf-page" src="${pages[i]}" alt="第 ${i + 1} 頁" />`);
      // 立刻放掉 data URL，避免大檔同時保留整份頁面陣列與 HTML 兩份記憶體
      pages[i] = "";
    }
    return parts.join('<div class="page-break"></div>');
  }
  if (kind === "epub") {
    if (!epubBytes || !epubMeta) return null;
    const parts: string[] = [];
    for (const ch of epubMeta.chapters) {
      try {
        const content = epub_chapter_js(epubBytes, ch.index) as { title: string; html: string };
        parts.push(
          `<section><h2>${printEscape(ch.title)}</h2><div class="markdown-body">${sanitizeEpubHtml(content.html)}</div></section>`,
        );
      } catch {
        // 單一章節失敗不影響其他章節列印
      }
    }
    return parts.join('<div class="page-break"></div>');
  }

  const isOdt = kind === "odf" && odfKind === "text";
  const isOds = kind === "odf" && odfKind === "spreadsheet";
  const isOdp = kind === "odf" && odfKind === "presentation";

  if (kind === "docx" || kind === "doc" || isOdt) {
    let out = "";
    for (const p of docxParagraphs) {
      out += `<p>${printEscape(p.text)}</p>`;
      if (kind !== "doc") out += await printImagesHtml(docxImagesByPara.get(p.index));
    }
    return out;
  }

  if (kind === "xlsx" || isOds) {
    let out = "";
    for (const sheet of xlsxSheets) {
      out += `<div class="sheet-title">${printEscape(sheet.name)}</div><table>`;
      for (const row of sheet.rows) {
        out += `<tr>${row.map((c) => `<td>${printEscape(c.text)}</td>`).join("")}</tr>`;
      }
      out += "</table>";
    }
    return out;
  }

  if (kind === "pptx" || isOdp) {
    const order =
      slideKind === "pptx" && pptxOrder.length
        ? pptxOrder
        : slideModel.map((s) => s.index);
    const parts: string[] = [];
    for (let pos = 0; pos < order.length; pos++) {
      const slide = slideModel[order[pos]];
      if (!slide) continue;
      let html = `<section class="slide"><div class="slide-title">${pos + 1}. ${printEscape(slide.name)}</div>`;
      for (const t of slide.texts) html += `<p>${printEscape(t.text)}</p>`;
      html += await printImagesHtml(pptxImagesBySlide.get(slide.index));
      html += "</section>";
      parts.push(html);
    }
    return parts.join('<div class="page-break"></div>');
  }

  return null;
}

function renderPrintList(): void {
  const list = $("print-list");
  list.replaceChildren();
  const addOption = (value: string, name: string, detail: string, selectable: boolean) => {
    const label = document.createElement("label");
    label.className = `print-option${selectable ? "" : " android-option"}`;
    if (selectable) {
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "print-printer";
      radio.value = value;
      radio.checked = printSelected === value;
      radio.addEventListener("change", () => {
        printSelected = value;
        syncPrintSettingsUi();
      });
      label.append(radio);
    }
    const nameEl = document.createElement("span");
    nameEl.className = "print-name";
    nameEl.textContent = name;
    label.append(nameEl);
    if (detail) {
      const detailEl = document.createElement("span");
      detailEl.className = "print-detail";
      detailEl.textContent = detail;
      label.append(detailEl);
    }
    list.append(label);
  };

  if (printPlatform === "android") {
    for (const p of printPrinters) addOption(p.name, p.name, p.detail, false);
    if (!printPrinters.length) {
      const empty = document.createElement("div");
      empty.className = "print-empty";
      empty.textContent = "（未偵測到區網印表機；仍可用系統列印服務或另存 PDF）";
      list.append(empty);
    }
    syncPrintSettingsUi();
    return;
  }

  for (const p of printPrinters) addOption(p.name, p.name, p.detail, true);
  if (printPlatform === "windows") {
    addOption("", "系統列印對話框（預設印表機）…", "使用系統預設印表機，設定由系統對話框處理", true);
  } else {
    addOption("", "瀏覽器列印視窗…", "", true);
  }
  syncPrintSettingsUi();
}

async function refreshPrinters(): Promise<void> {
  const status = $("print-status");
  printPrinters = [];
  printSelected = "";
  if (printPlatform === "browser") {
    status.textContent = "將開啟瀏覽器列印視窗";
    printSelected = "";
    renderPrintList();
    syncPrintSettingsUi();
    return;
  }
  status.textContent = "正在偵測印表機…";
  $("print-list").replaceChildren();
  try {
    printPrinters = await printInvoke<PrintPrinter[]>("print_list_printers");
  } catch (e) {
    printPrinters = [];
    status.textContent = `偵測印表機失敗：${String(e)}`;
    renderPrintList();
    syncPrintSettingsUi();
    return;
  }
  if (printPlatform === "windows") {
    const def = printPrinters.find((p) => p.isDefault);
    printSelected = def ? def.name : "";
    status.textContent = printPrinters.length
      ? `偵測到 ${printPrinters.length} 台印表機`
      : "未偵測到印表機";
  } else {
    status.textContent = printPrinters.length
      ? `偵測到 ${printPrinters.length} 台網路印表機；按「列印」後由系統列印服務選擇印表機或另存 PDF`
      : "按「列印」後由系統列印服務選擇印表機或另存 PDF";
  }
  renderPrintList();
}

async function openPrintModal(): Promise<void> {
  if (!state.name) {
    log("請先開啟檔案再列印", "err");
    document.body.classList.remove("log-hidden");
    return;
  }
  printPlatform = detectPrintPlatform();
  clearPrintBodyCache();
  applyPrintDefaults(loadPrintDefaults());
  $("print-doc").textContent = state.name;
  $("print-modal").hidden = false;
  syncPrintSettingsUi();
  void renderPrintPreview();
  await refreshPrinters();
  syncPrintSettingsUi();
}

function closePrintModal(): void {
  printPreviewToken++;
  if (printPreviewTimer !== undefined) {
    window.clearTimeout(printPreviewTimer);
    printPreviewTimer = undefined;
  }
  clearPrintBodyCache();
  printPreviewPages = 0;
  $("print-preview").replaceChildren();
  $("print-preview-summary").textContent = "";
  $("print-modal").hidden = true;
}

function schedulePrintCleanup(): void {
  const root = $("print-root");
  const clear = () => {
    root.innerHTML = "";
    window.removeEventListener("afterprint", clear);
    window.clearTimeout(printCleanupTimer);
    printCleanupTimer = undefined;
  };
  window.addEventListener("afterprint", clear);
  window.clearTimeout(printCleanupTimer);
  printCleanupTimer = window.setTimeout(clear, 5 * 60 * 1000);
}

async function runPrint(): Promise<void> {
  const go = $<HTMLButtonElement>("print-go");
  if (go.disabled) return;
  go.disabled = true;
  const status = $("print-status");
  try {
    let directSettings: PrintSettingsData | null = null;
    if (printSettingsApply()) {
      directSettings = readPrintSettings();
      if (!directSettings) return;
    }
    status.textContent = "正在準備列印內容…";
    const body = await getPrintBody();
    if (body === null) {
      status.textContent = "沒有可列印的內容";
      return;
    }
    const title = state.name || "DocReader";
    const css = printCss(printPaper.value, printOrientation.value);
    const fullHtml = `<!doctype html><html><head><meta charset="utf-8"><title>${printEscape(title)}</title><style>${css}</style></head><body class="print-doc">${body}</body></html>`;
    const root = $("print-root");
    root.innerHTML = `<style>${css}</style><div class="print-doc">${body}</div>`;
    // 等圖片解碼完，避免印出空白
    const imgs = Array.from(root.querySelectorAll("img"));
    await Promise.all(imgs.map((img) => img.decode().catch(() => {})));

    if (printPlatform === "browser") {
      closePrintModal();
      window.print();
      schedulePrintCleanup();
      return;
    }

    if (printPlatform === "android") {
      await printInvoke("print_html", {
        html: fullHtml,
        jobName: title,
        printer: "",
        settings: null,
      });
      root.innerHTML = "";
      closePrintModal();
      log(`已開啟系統列印：${title}`, "ok");
      return;
    }

    // Windows：選了印表機就直接送（套用列印設定），選「系統列印對話框」才開對話框
    if (printSelected) {
      status.textContent = `正在送到「${printSelected}」…`;
      await printInvoke("print_html", {
        html: fullHtml,
        jobName: title,
        printer: printSelected,
        settings: directSettings,
      });
      root.innerHTML = "";
      closePrintModal();
      log(`已送出列印：${title} → ${printSelected}`, "ok");
    } else {
      closePrintModal();
      window.print();
      schedulePrintCleanup();
    }
  } catch (e) {
    status.textContent = `列印失敗：${String(e)}`;
    log(`列印失敗：${String(e)}`, "err");
  } finally {
    go.disabled = false;
  }
}

$("btn-print").addEventListener("click", () => void openPrintModal());
$("print-cancel").addEventListener("click", closePrintModal);
$("print-refresh").addEventListener("click", () => void refreshPrinters());
$("print-go").addEventListener("click", () => void runPrint());
printRangeMode.addEventListener("change", () => {
  syncPrintSettingsUi();
  updatePrintPreviewSummary();
});
printCopies.addEventListener("input", updatePrintPreviewSummary);
printRange.addEventListener("input", updatePrintPreviewSummary);
printDuplex.addEventListener("change", updatePrintPreviewSummary);
printColor.addEventListener("change", () => {
  $("print-preview").classList.toggle("mono", printColor.value === "monochrome");
});
printPaper.addEventListener("change", schedulePrintPreviewRender);
printOrientation.addEventListener("change", schedulePrintPreviewRender);
$("print-reset-defaults").addEventListener("click", resetPrintDefaults);
for (const el of [
  printCopies,
  printPaper,
  printRangeMode,
  printRange,
  printOrientation,
  printDuplex,
  printColor,
]) {
  el.addEventListener("change", scheduleSavePrintDefaults);
  el.addEventListener("input", scheduleSavePrintDefaults);
}
$("print-modal").addEventListener("click", (e) => {
  if (e.target === $("print-modal")) closePrintModal();
});
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
    e.preventDefault();
    void openPrintModal();
  }
});

/** 吃下其他 App 帶入的檔案（開啟方式／分享） */
async function openLaunchFile(): Promise<void> {
  const launch = await gateway.takeLaunchFile();
  if (!launch) return;
  const file = await gateway.openPath(launch.path);
  if (!file) {
    log(`無法讀取帶入的檔案：${launch.name}`, "err");
    document.body.classList.remove("log-hidden");
    return;
  }
  await handleOpenedFile({ ...file, name: launch.name || file.name });
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void openLaunchFile();
});

/** 關閉目前檔案：清空編輯區，回到未開啟狀態 */
async function closeFile(): Promise<void> {
  await flushAutoSave();
  clearImages();
  pdfBytes = null;
  odfKind = null;
  viewer?.destroy();
  viewer = null;
  docxBytes = null;
  docxParagraphs = [];
  odfView.replaceChildren();
  xlsxBytes = null;
  xlsxSheets = [];
  xlsxView.replaceChildren();
  epubBytes = null;
  epubMeta = null;
  epubCurrentCover = "";
  epubView.replaceChildren();
  $("epub-toc-modal").hidden = true;
  $("bookshelf-modal").hidden = true;
  preview.replaceChildren();
  editor.value = "";
  state.path = null;
  state.name = "";
  state.size = 0;
  state.dirty = false;
  state.encoding = "UTF-8";
  state.bom = false;
  state.eol = "LF";
  setKind("txt");
  refreshInfo();
  log("已關閉檔案");
}

$("btn-close").addEventListener("click", () => void closeFile());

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
  scheduleAutoSave();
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

// 窄螢幕的「標註 ▾」下拉面板
function closePdfAnnotMenu(): void {
  const box = document.getElementById("pdf-annot");
  if (!box?.classList.contains("open")) return;
  box.classList.remove("open");
  document.getElementById("pdf-annot-toggle")?.setAttribute("aria-expanded", "false");
}

$("pdf-annot-toggle").addEventListener("click", (e) => {
  e.stopPropagation();
  const box = $("pdf-annot");
  const open = !box.classList.contains("open");
  box.classList.toggle("open", open);
  $("pdf-annot-toggle").setAttribute("aria-expanded", String(open));
});

$("pdf-annot-tools").addEventListener("click", (e) => {
  const target = e.target as HTMLElement | null;
  if (target?.closest("button")) closePdfAnnotMenu();
});

document.addEventListener("pointerdown", (e) => {
  const box = document.getElementById("pdf-annot");
  if (!box?.classList.contains("open")) return;
  const target = e.target as HTMLElement | null;
  if (!target?.closest("#pdf-annot")) closePdfAnnotMenu();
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

  // 診斷：比較「拖曳的絕對位置」與「最近的 span」差多少
  const spansInBand = (() => {
    const pb = pageEl.getBoundingClientRect();
    const abs = {
      left: Math.min(pb.left + rect.x * pb.width, pb.left + (rect.x + rect.w) * pb.width),
      top: Math.min(pb.top + rect.y * pb.height, pb.top + (rect.y + rect.h) * pb.height),
      right: Math.max(pb.left + rect.x * pb.width, pb.left + (rect.x + rect.w) * pb.width),
      bottom: Math.max(pb.top + rect.y * pb.height, pb.top + (rect.y + rect.h) * pb.height),
    };
    const bandH = abs.bottom - abs.top;
    const rects: Rect[] = [];
    const parts: string[] = [];
    for (const span of pageEl.querySelectorAll(".textLayer span")) {
      const r = span.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const hOverlap = Math.min(r.bottom, abs.bottom) - Math.max(r.top, abs.top);
      const wOverlap = Math.min(r.right, abs.right) - Math.max(r.left, abs.left);
      if (hOverlap <= 0 || wOverlap <= 0) continue;
      // 細長的拖曳帶用「各自重疊比例」判斷；用面積會低估
      const vRatio = hOverlap / Math.max(1, Math.min(r.height, bandH));
      const wRatio = wOverlap / r.width;
      if (vRatio < 0.5 || wRatio < 0.2) continue;
      rects.push({
        x: (r.left - pb.left) / pb.width,
        y: (r.top - pb.top) / pb.height,
        w: r.width / pb.width,
        h: r.height / pb.height,
      });
      parts.push(span.textContent ?? "");
    }
    return { rects, text: parts.join("").trim() };
  })();

  const h: HighlightAnnot = {
    id: createId(),
    type: "highlight",
    page,
    color: annotColor,
    rects: spansInBand.rects.length ? spansInBand.rects : [rect],
    text: spansInBand.text,
    createdAt: Date.now(),
  };
  annotations.push(h);
  renderAnnotLayer(page, pageEl);
  updateAnnotCount();
  renderAnnotList();
  void persistAnnotations();
  log(
    `新增螢光標註（第 ${page} 頁，${annotColor}，${h.rects.length} 段，${h.text.length} 字）`,
    "ok",
  );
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
  const editing = editingNoteId
    ? annotations.find((a) => a.id === editingNoteId)
    : undefined;
  // 新增備註不允許空白；編輯時允許清空（螢光可清掉錨定文字）
  if (!text && !editing) {
    closeNoteModal();
    return;
  }
  if (editing) {
    editing.text = text;
    repaintPage(editing.page);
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

// ---------- 標註顏色 / 列表 / 匯出 ----------

$("annot-colors").addEventListener("click", (e) => {
  const btn = (e.target as HTMLElement).closest(
    "[data-color]",
  ) as HTMLElement | null;
  if (!btn?.dataset.color) return;
  annotColor = btn.dataset.color as AnnotationColor;
  for (const b of $("annot-colors").querySelectorAll("[data-color]")) {
    b.classList.toggle("active", b === btn);
  }
});

$("btn-annot-list").addEventListener("click", () => {
  const host = $("annot-list");
  host.hidden = !host.hidden;
  $("btn-annot-list").classList.toggle("active", !host.hidden);
  renderAnnotList();
});

$("annot-list").addEventListener("click", async (e) => {
  const target = e.target as HTMLElement;
  const actEl = target.closest("[data-act]") as HTMLElement | null;
  const act = actEl?.dataset.act;

  // ---------- 批次列（不在列內）----------
  if (act === "batch-color" && actEl) {
    const color = actEl.dataset.color as AnnotationColor;
    const pages = new Set<number>();
    let changed = 0;
    for (const a of annotations) {
      if (a.type !== "highlight" || !selectedAnnots.has(a.id)) continue;
      if (a.color === color) continue;
      a.color = color;
      pages.add(a.page);
      changed++;
    }
    if (!changed) {
      log("選取的標註已經是這個顏色");
      return;
    }
    for (const page of pages) repaintPage(page);
    updateAnnotCount();
    await persistAnnotations();
    log(`已套用顏色到 ${changed} 個標註`, "ok");
    return;
  }

  if (act === "batch-all") {
    const all = annotations.filter((a) => a.type === "highlight");
    if (selectedAnnots.size === all.length) {
      selectedAnnots.clear();
    } else {
      for (const h of all) selectedAnnots.add(h.id);
    }
    renderAnnotList();
    return;
  }

  const row = target.closest(".annot-row") as HTMLElement | null;
  if (!row?.dataset.id) return;
  const annot = annotations.find((a) => a.id === row.dataset.id);
  if (!annot) return;

  if (act === "select" && annot.type === "highlight") {
    const cb = actEl as HTMLInputElement;
    if (cb.checked) selectedAnnots.add(annot.id);
    else selectedAnnots.delete(annot.id);
    renderAnnotList();
    return;
  }

  if (act === "color" && annot.type === "highlight") {
    annot.color = nextAnnotationColor(annot.color);
    repaintPage(annot.page);
    updateAnnotCount();
    await persistAnnotations();
    return;
  }

  if (act === "edit") {
    if (annot.type === "highlight") openHighlightTextModal(annot);
    else openNoteModal(annot.page, annot.x, annot.y, annot);
    return;
  }

  if (viewer) viewer.goToPage(annot.page);
});

$("btn-annot-export").addEventListener("click", async () => {
  if (!annotCtx) return;
  if (!annotations.length) {
    log("沒有標註可匯出");
    return;
  }
  try {
    const body = JSON.stringify(
      { version: 1, source: annotCtx.name, annotations },
      null,
      2,
    );
    const bytes = new TextEncoder().encode(body);
    const target = await gateway.save(
      null,
      `${annotCtx.name}.annot.json`,
      bytes,
      true,
    );
    if (target === null) {
      log("已取消匯出");
      return;
    }
    log(`已匯出標註（${annotations.length} 個）`, "ok");
  } catch (e) {
    log(`匯出失敗：${String(e)}`, "err");
  }
});

$("btn-annot-import").addEventListener("click", async () => {
  if (!annotCtx) {
    log("請先開啟 PDF 再匯入標註", "err");
    return;
  }
  try {
    const picked = await gateway.openTextFile(["json"], "標註檔");
    if (!picked) {
      log("已取消匯入");
      return;
    }
    const { source, annotations: incoming } = parseAnnotationFile(picked.text);
    if (!incoming.length) {
      log(`${picked.name} 裡沒有可用的標註`, "err");
      return;
    }
    if (source && annotCtx.name && source !== annotCtx.name) {
      const ok = await confirmOpen(
        `這份標註是給「${source}」的，與目前的「${annotCtx.name}」不同。\n\n座標是相對頁面的比例，頁面排版不同時位置可能對不上。仍要匯入嗎？`,
      );
      if (!ok) {
        log("已取消匯入");
        return;
      }
    }

    // 以 id 合併：同 id 覆蓋，其餘保留
    const byId = new Map(annotations.map((a) => [a.id, a]));
    const before = annotations.length;
    let replaced = 0;
    for (const a of incoming) {
      if (byId.has(a.id)) replaced++;
      byId.set(a.id, a);
    }
    annotations = [...byId.values()].sort(
      (a, b) => a.page - b.page || a.createdAt - b.createdAt,
    );
    await persistAnnotations();
    for (const page of new Set(incoming.map((a) => a.page))) repaintPage(page);
    updateAnnotCount();
    log(
      `已匯入 ${picked.name}：新增 ${annotations.length - before}、覆蓋 ${replaced}，目前共 ${annotations.length} 個標註`,
      "ok",
    );
  } catch (e) {
    log(`匯入失敗：${String(e)}`, "err");
  }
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

// ---------- 更新檢查 ----------

/** App 目前版本（給更新比對用） */
let appVersion = "dev";

function isAndroidApp(): boolean {
  return isTauri() && /Android/i.test(navigator.userAgent);
}

/** 版本號：狀態列顯示 + 啟動時寫一則 log */
async function showAppVersion(): Promise<void> {
  let version = "dev";
  if (isTauri()) {
    try {
      const { getVersion } = await import("@tauri-apps/api/app");
      version = await getVersion();
    } catch {
      // 取不到就維持 dev，不影響其他功能
    }
  }
  appVersion = version;
  const label = $("app-version");
  label.textContent = version === "dev" ? "dev" : `v${version}`;
  log(`DocReader ${version}`);
}

/** "0.1.3" > "0.1.2" 這類比較；非數字段落視為 0 */
function isNewerVersion(remote: string, current: string): boolean {
  const parse = (v: string): number[] =>
    v
      .replace(/^v/i, "")
      .split(/[.+-]/)
      .map((x) => Number.parseInt(x, 10) || 0);
  const a = parse(remote);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

interface AndroidUpdate {
  version: string;
  url: string;
}

let androidUpdate: AndroidUpdate | null = null;

/**
 * Android：抓 GitHub 最新 release 比版本。
 * 無法自動安裝，只提供 APK 下載連結（由系統瀏覽器開）。
 */
async function checkAndroidUpdate(): Promise<AndroidUpdate | null> {
  const res = await fetch(
    "https://api.github.com/repos/ykcnet/docreader-editor/releases/latest",
    { headers: { Accept: "application/vnd.github+json" } },
  );
  if (!res.ok) return null;
  const data = (await res.json()) as {
    tag_name?: string;
    html_url?: string;
    assets?: { name: string; browser_download_url: string }[];
  };
  const version = (data.tag_name ?? "").replace(/^v/i, "");
  if (!version || !isNewerVersion(version, appVersion)) return null;
  const apk = data.assets?.find((a) => /\.apk$/i.test(a.name));
  return {
    version,
    url:
      apk?.browser_download_url ??
      data.html_url ??
      "https://github.com/ykcnet/docreader-editor/releases",
  };
}

function markUpdateBadge(version: string): void {
  const btn = $<HTMLButtonElement>("btn-update");
  btn.classList.add("has-update");
  btn.textContent = "有新版本";
  log(`有新版本 ${version}，按「有新版本」可下載`, "ok");
}

/** 啟動後背景檢查一次；有新版只改按鈕，不打擾使用者 */
function initAutoUpdateCheck(): void {
  if (!isTauri()) {
    $("btn-update").hidden = true;
    return;
  }

  if (isAndroidApp()) {
    window.setTimeout(async () => {
      try {
        androidUpdate = await checkAndroidUpdate();
        if (androidUpdate) markUpdateBadge(androidUpdate.version);
      } catch {
        // 離線或 API 暫時不可用：靜默
      }
    }, 3000);
    return;
  }

  window.setTimeout(async () => {
    try {
      const { check } = await import("@tauri-apps/plugin-updater");
      const update = await check();
      if (!update) return;
      markUpdateBadge(update.version);
    } catch {
      // 離線或端點暫時不可用：靜默，不要干擾閱讀
    }
  }, 3000);
}

$("btn-update").addEventListener("click", async () => {
  if (!isTauri()) {
    log("瀏覽器模式不支援更新檢查", "err");
    return;
  }

  // Android：只能開瀏覽器下載 APK
  if (isAndroidApp()) {
    if (androidUpdate) {
      try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(androidUpdate.url);
      } catch (e) {
        log(`無法開啟下載頁：${String(e)}`, "err");
      }
      return;
    }
    try {
      log("檢查更新中…");
      androidUpdate = await checkAndroidUpdate();
      if (!androidUpdate) {
        const btn = $<HTMLButtonElement>("btn-update");
        btn.classList.remove("has-update");
        btn.textContent = "檢查更新";
        log(`目前是最新版本（v${appVersion}）`, "ok");
        return;
      }
      markUpdateBadge(androidUpdate.version);
    } catch (e) {
      log(`更新檢查失敗：${String(e)}`, "err");
    }
    return;
  }

  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    log("檢查更新中…");
    const update = await check();
    if (!update) {
      const btn = $<HTMLButtonElement>("btn-update");
      btn.classList.remove("has-update");
      btn.textContent = "檢查更新";
      log(`目前是最新版本（v${appVersion}）`, "ok");
      return;
    }
    log(`發現新版本 ${update.version}：${update.body ?? ""}`, "ok");
    const ok = await confirmOpen(
      `發現新版本 ${update.version}，要下載並安裝嗎？`,
    );
    if (!ok) return;
    await update.downloadAndInstall();
    log("更新已下載並安裝，請重新啟動", "ok");
  } catch (e) {
    log(`更新檢查失敗：${String(e)}`, "err");
  }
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
    await initXlsx();
    await initPptx();
    await initEpub();
    log(
      `WASM 核心載入完成（textcodec v${textcodecVersion()}、mdrender v${mdrenderVersion()}、docx v${docxVersion()}、odf v${odfVersion()}、xlsx v${xlsxVersion()}、pptx v${pptxVersion()}、epub v${epubVersion()}）`,
      "ok",
    );
  } catch (e) {
    log(`WASM 載入失敗：${String(e)}`, "err");
  }
  log(`外殼：${gateway.kind}（可用「自我測試」驗證核心）`);
  void showAppVersion();
  initAutoUpdateCheck();
  runSelfTest();
  await openStartupFile();
  await openLaunchFile();
  // 啟動時沒有帶入檔案：若書櫃有最近閱讀的書就自動打開
  if (!state.name && epubRecent.length) openBookshelf();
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
