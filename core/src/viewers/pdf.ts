// PDF 閱讀模組（PDF.js）。
//
// 功能：
// - 連續捲動（預設）與單頁翻頁
// - 縮放 25%–500%、適合寬度
// - 文字層：可選取文字（TextLayer，透明文字疊在 canvas 上）
// - 搜尋：跨頁找關鍵字、上下筆導覽、命中處高亮（單一 span 內比對）
//
// 效能策略：
// - 虛擬化：IntersectionObserver 只渲染視窗附近的頁面，離開很遠的頁面
//   會釋放 canvas 與文字層，捲回來再重畫
// - 搜尋索引延遲建立：第一次搜尋時才逐頁抓 textContent 並快取

import * as pdfjsLib from "pdfjs-dist";
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
} from "pdfjs-dist";
import { TextLayer, setLayerDimensions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { repairPdf } from "./pdfRepair";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

// pdf.js 6 的 CCITT／JBIG2 掃描圖由 WASM 解碼；沒給 wasmUrl 會全部解碼失敗（頁面空白）。
// wasm 檔由 vite.config.ts 複製到 dist/pdfjs-wasm/。
function pdfWasmUrl(): string {
  return new URL("pdfjs-wasm/", document.baseURI).href;
}

function openPdfTask(data: Uint8Array): PDFDocumentLoadingTask {
  return pdfjsLib.getDocument({ data: data.slice(), wasmUrl: pdfWasmUrl() });
}

function destroyTask(task: PDFDocumentLoadingTask | null): void {
  if (!task) return;
  void task.destroy().catch(() => {});
}

function tryRepair(bytes: Uint8Array) {
  try {
    return repairPdf(bytes);
  } catch (e) {
    console.warn("[pdf] 損壞修復失敗", e);
    return null;
  }
}

async function probeDocument(doc: PDFDocumentProxy): Promise<boolean> {
  const n = Math.min(doc.numPages, 3);
  for (let i = 1; i <= n; i++) {
    try {
      await doc.getPage(i);
      return true;
    } catch {
      // 繼續試下一頁
    }
  }
  return false;
}

/** 先正常載入；頁樹壞到連前三頁都打不開時，改載入掃描重建後的修復版。 */
async function openPdfDocument(
  bytes: Uint8Array,
): Promise<{ task: PDFDocumentLoadingTask; doc: PDFDocumentProxy; repaired: boolean }> {
  const task = openPdfTask(bytes);
  let doc: PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (firstError) {
    destroyTask(task);
    const repaired = tryRepair(bytes);
    if (!repaired) throw firstError;
    const task2 = openPdfTask(repaired.bytes);
    try {
      const doc2 = await task2.promise;
      return { task: task2, doc: doc2, repaired: true };
    } catch (secondError) {
      console.warn("[pdf] 修復版載入失敗", secondError);
      destroyTask(task2);
      throw firstError;
    }
  }
  if (await probeDocument(doc)) return { task, doc, repaired: false };
  const repaired = tryRepair(bytes);
  if (repaired) {
    const task2 = openPdfTask(repaired.bytes);
    try {
      const doc2 = await task2.promise;
      if (await probeDocument(doc2)) {
        destroyTask(task);
        return { task: task2, doc: doc2, repaired: true };
      }
      destroyTask(task2);
    } catch (secondError) {
      console.warn("[pdf] 修復版載入失敗", secondError);
      destroyTask(task2);
    }
  }
  return { task, doc, repaired: false };
}

export type PdfMode = "scroll" | "page";

export interface PdfCallbacks {
  onTotal?: (total: number) => void;
  onPageChange?: (page: number) => void;
  onScale?: (scale: number) => void;
  onError?: (message: string) => void;
  /** 每頁渲染完成後呼叫（供上層疊加標註層） */
  onPageRendered?: (page: number, container: HTMLElement) => void;
  /** 診斷用訊息（渲染流程），預設不啟用 */
  onDebug?: (message: string) => void;
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
const PRELOAD_MARGIN = "600px";
const RECYCLE_MARGIN = "2400px";

interface PageSlot {
  wrapper: HTMLElement;
  canvas: HTMLCanvasElement | null;
  textDiv: HTMLElement | null;
  width: number;
  height: number;
  rendered: boolean;
  rendering: boolean;
  missing: boolean;
}

export interface SearchResult {
  page: number;
  /** 該頁內第幾個命中（0 起算） */
  index: number;
}

export class PdfViewer {
  private readonly root: HTMLElement;
  private readonly cb: PdfCallbacks;
  private doc: PDFDocumentProxy | null = null;
  private loadingTask: PDFDocumentLoadingTask | null = null;
  private slots: PageSlot[] = [];
  private scale = 1;
  private mode: PdfMode = "scroll";
  private current = 1;
  private observer: IntersectionObserver | null = null;
  private scrollHandler: (() => void) | null = null;
  private renderToken = 0;
  private loadToken = 0;
  private repaired = false;
  private damagedPages = 0;

  /** 每頁純文字快取（搜尋用） */
  private textCache = new Map<number, string>();
  private hits: SearchResult[] = [];
  private hitCursor = -1;
  private hitQuery = "";
  private marks: HTMLElement[] = [];

  constructor(root: HTMLElement, callbacks: PdfCallbacks = {}) {
    this.root = root;
    this.cb = callbacks;
  }

  get total(): number {
    return this.slots.length;
  }

  get page(): number {
    return this.current;
  }

  get zoom(): number {
    return this.scale;
  }

  get modeName(): PdfMode {
    return this.mode;
  }

  get hitCount(): number {
    return this.hits.length;
  }

  get hitPosition(): number {
    return this.hitCursor + 1;
  }

  /** 是否使用了掃描重建後的修復版 PDF */
  get isRepaired(): boolean {
    return this.repaired;
  }

  /** 無法載入／渲染、已標示「此頁無法顯示」的頁數 */
  get damagedCount(): number {
    return this.damagedPages;
  }

  /** 回傳 false 表示載入途中被較新的 load／destroy 取代 */
  async load(bytes: Uint8Array): Promise<boolean> {
    this.destroy();
    const token = this.loadToken;
    let opened: Awaited<ReturnType<typeof openPdfDocument>>;
    try {
      opened = await openPdfDocument(bytes);
    } catch (e) {
      if (token !== this.loadToken) return false;
      throw e;
    }
    const { task, doc, repaired } = opened;
    if (token !== this.loadToken) {
      destroyTask(task);
      return false;
    }

    const baseSizes: { w: number; h: number }[] = [];
    const missingSet = new Set<number>();
    let lastSize = { w: 595.28, h: 841.89 };
    for (let i = 1; i <= doc.numPages; i++) {
      if (token !== this.loadToken) {
        destroyTask(task);
        return false;
      }
      try {
        const page = await doc.getPage(i);
        const vp = page.getViewport({ scale: 1 });
        lastSize = { w: vp.width, h: vp.height };
      } catch {
        missingSet.add(i);
      }
      baseSizes.push(lastSize);
    }
    if (token !== this.loadToken) {
      destroyTask(task);
      return false;
    }

    this.loadingTask = task;
    this.doc = doc;
    this.repaired = repaired;
    this.scale = 0;
    this.slots = [];
    const frag = document.createDocumentFragment();
    baseSizes.forEach((size, idx) => {
      const wrapper = document.createElement("div");
      wrapper.className = "pdf-page";
      wrapper.dataset.page = String(idx + 1);
      const canvas = document.createElement("canvas");
      wrapper.appendChild(canvas);
      const label = document.createElement("span");
      label.className = "pdf-page-label";
      label.textContent = String(idx + 1);
      wrapper.appendChild(label);
      frag.appendChild(wrapper);
      this.slots.push({
        wrapper,
        canvas,
        textDiv: null,
        width: size.w,
        height: size.h,
        rendered: false,
        rendering: false,
        missing: false,
      });
    });

    this.root.replaceChildren(frag);
    this.slots.forEach((slot, idx) => {
      if (missingSet.has(idx + 1)) this.markMissing(slot);
    });
    this.current = 1;
    this.cb.onTotal?.(doc.numPages);

    this.fitWidth();
    this.setMode(this.mode);
    this.cb.onPageChange?.(1);
    return true;
  }

  setMode(mode: PdfMode): void {
    this.mode = mode;
    this.observer?.disconnect();
    this.observer = null;
    if (this.scrollHandler) {
      this.root.removeEventListener("scroll", this.scrollHandler);
    }

    for (const slot of this.slots) {
      slot.wrapper.classList.remove("is-hidden");
    }

    if (mode === "page") {
      this.slots.forEach((slot, i) => {
        if (i + 1 !== this.current) slot.wrapper.classList.add("is-hidden");
      });
      this.render(this.current);
      this.root.scrollTop = 0;
    } else {
      this.setupObserver();
      this.render(this.current);
    }
  }

  fitWidth(): void {
    if (!this.slots.length) return;
    const pad = 24;
    const avail = this.root.clientWidth - pad;
    const base = this.slots[0].width;
    const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, avail / base));
    this.applyScale(scale);
  }

  setScale(scale: number): void {
    this.applyScale(Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale)));
  }

  zoomBy(factor: number): void {
    this.setScale(this.scale * factor);
  }

  private applyScale(scale: number): void {
    if (!this.slots.length) return;
    this.scale = scale;
    this.renderToken++;
    for (const slot of this.slots) {
      slot.wrapper.style.width = `${Math.round(slot.width * scale)}px`;
      slot.wrapper.style.height = `${Math.round(slot.height * scale)}px`;
      slot.rendered = false;
      slot.rendering = false;
      if (slot.canvas) {
        slot.canvas.width = 0;
        slot.canvas.height = 0;
      }
      slot.textDiv?.remove();
      slot.textDiv = null;
      if (slot.missing) this.sizeMissingMark(slot);
    }
    this.marks = [];
    this.cb.onScale?.(scale);
    // 立刻重畫可見頁；再補一次延遲重畫，涵蓋「渲染中又改尺寸」的競態
    if (this.mode === "page") {
      this.render(this.current);
    } else {
      this.renderVisible();
    }
    window.setTimeout(() => {
      if (this.mode === "page") this.render(this.current);
      else this.renderVisible();
    }, 150);
  }

  goToPage(target: number): void {
    const n = Math.max(1, Math.min(this.slots.length, Math.round(target)));
    this.current = n;
    this.cb.onPageChange?.(n);

    if (this.mode === "page") {
      this.slots.forEach((slot, i) => {
        slot.wrapper.classList.toggle("is-hidden", i + 1 !== n);
      });
      this.render(n);
      this.root.scrollTop = 0;
    } else {
      const slot = this.slots[n - 1];
      if (slot) {
        const containerTop = this.root.getBoundingClientRect().top;
        const slotTop = slot.wrapper.getBoundingClientRect().top;
        const top = this.root.scrollTop + (slotTop - containerTop) - 12;
        this.root.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      }
    }
  }

  // ---------- 搜尋 ----------

  /** 跨頁搜尋，回傳命中總數（會重建索引與清除舊高亮） */
  async search(query: string): Promise<number> {
    this.clearMarks();
    this.hits = [];
    this.hitCursor = -1;
    this.hitQuery = query;
    const q = query.trim().toLowerCase();
    if (!q || !this.doc) return 0;

    for (let p = 1; p <= this.slots.length; p++) {
      const text = await this.pageText(p);
      if (!text) continue;
      const lower = text.toLowerCase();
      let from = 0;
      let index = 0;
      for (;;) {
        const at = lower.indexOf(q, from);
        if (at === -1) break;
        this.hits.push({ page: p, index });
        index++;
        from = at + q.length;
      }
    }
    return this.hits.length;
  }

  /** 下一個命中；dir=-1 為上一個 */
  async moveHit(dir: 1 | -1): Promise<SearchResult | null> {
    if (!this.hits.length) return null;
    this.hitCursor =
      (this.hitCursor + dir + this.hits.length) % this.hits.length;
    const hit = this.hits[this.hitCursor];
    await this.focusHit(hit);
    return hit;
  }

  clearSearch(): void {
    this.clearMarks();
    this.hits = [];
    this.hitCursor = -1;
    this.hitQuery = "";
  }

  /** 跳到命中頁並高亮（若該頁已渲染） */
  private async focusHit(hit: SearchResult): Promise<void> {
    if (this.mode === "page") {
      this.slots.forEach((slot, i) => {
        slot.wrapper.classList.toggle("is-hidden", i + 1 !== hit.page);
      });
      this.current = hit.page;
      this.cb.onPageChange?.(hit.page);
      await this.render(hit.page);
      this.root.scrollTop = 0;
    } else {
      this.current = hit.page;
      this.cb.onPageChange?.(hit.page);
      const slot = this.slots[hit.page - 1];
      if (slot) {
        // offsetTop 是相對 offsetParent，需換算成容器內的位移
        const containerTop = this.root.getBoundingClientRect().top;
        const slotTop = slot.wrapper.getBoundingClientRect().top;
        const top = this.root.scrollTop + (slotTop - containerTop) - 12;
        this.root.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      }
      await this.render(hit.page);
    }
    this.highlight(hit);
  }

  private clearMarks(): void {
    for (const mark of this.marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(mark.textContent ?? ""), mark);
      parent.normalize();
    }
    this.marks = [];
  }

  /**
   * 在該頁的文字層把命中的字串包成 <mark>。
   *
   * 限制：只支援「命中落在同一個 span 內」的情況。PDF.js 會把文字切成
   * 多個 span，跨 span 的長字串不會被高亮（仍可跳頁）。
   */
  private highlight(hit: SearchResult): void {
    this.clearMarks();
    const slot = this.slots[hit.page - 1];
    if (!slot?.textDiv) return;
    const q = this.hitQuery.trim().toLowerCase();
    if (!q) return;

    let seen = 0;
    for (const span of slot.textDiv.querySelectorAll("span")) {
      const text = span.textContent ?? "";
      const lower = text.toLowerCase();
      let from = 0;
      for (;;) {
        const at = lower.indexOf(q, from);
        if (at === -1) break;
        if (seen === hit.index) {
          const before = text.slice(0, at);
          const matched = text.slice(at, at + q.length);
          const after = text.slice(at + q.length);
          const mark = document.createElement("mark");
          mark.className = "pdf-hit";
          mark.textContent = matched;
          span.replaceChildren(
            document.createTextNode(before),
            mark,
            document.createTextNode(after),
          );
          this.marks.push(mark);
          return;
        }
        seen++;
        from = at + q.length;
      }
    }
  }

  private async pageText(n: number): Promise<string> {
    const cached = this.textCache.get(n);
    if (cached !== undefined) return cached;
    if (!this.doc) return "";
    const page = await this.doc.getPage(n);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join("");
    this.textCache.set(n, text);
    return text;
  }

  // ---------- 渲染 ----------

  private setupObserver(): void {
    if (this.observer) this.observer.disconnect();
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idx = Number((entry.target as HTMLElement).dataset.page);
          this.render(idx);
        }
        this.recycleOffscreen(entries);
        this.syncCurrentFromScroll();
      },
      {
        root: this.root,
        rootMargin: `${RECYCLE_MARGIN} 0px ${PRELOAD_MARGIN} 0px`,
      },
    );
    for (const slot of this.slots) this.observer.observe(slot.wrapper);

    if (!this.scrollHandler) {
      let queued = false;
      this.scrollHandler = () => {
        if (queued) return;
        queued = true;
        requestAnimationFrame(() => {
          queued = false;
          this.syncCurrentFromScroll();
        });
      };
    }
    this.root.addEventListener("scroll", this.scrollHandler, { passive: true });
  }

  private syncCurrentFromScroll(): void {
    const rootTop = this.root.getBoundingClientRect().top;
    const rootBottom = rootTop + this.root.clientHeight;
    let best = this.current;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const slot of this.slots) {
      const rect = slot.wrapper.getBoundingClientRect();
      if (rect.bottom <= rootTop || rect.top >= rootBottom) continue;
      const distance = Math.abs(rect.top - rootTop);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = Number(slot.wrapper.dataset.page);
      }
    }
    this.trackCurrent(best);
  }

  private trackCurrent(page: number): void {
    if (page === this.current) return;
    this.current = page;
    this.cb.onPageChange?.(page);
  }

  private recycleOffscreen(entries: IntersectionObserverEntry[]): void {
    for (const entry of entries) {
      if (entry.isIntersecting) continue;
      const idx = Number((entry.target as HTMLElement).dataset.page);
      const slot = this.slots[idx - 1];
      if (!slot || !slot.rendered || idx === this.current) continue;
      const rect = entry.boundingClientRect;
      const far = rect.bottom < 0 ? -rect.bottom > 2400 : rect.top > 2400;
      if (!far) continue;
      if (slot.canvas) {
        slot.canvas.width = 0;
        slot.canvas.height = 0;
      }
      slot.textDiv?.remove();
      slot.textDiv = null;
      slot.rendered = false;
    }
  }

  private renderVisible(): void {
    for (const slot of this.slots) {
      const rect = slot.wrapper.getBoundingClientRect();
      if (rect.bottom > -600 && rect.top < this.root.clientHeight + 600) {
        this.render(Number(slot.wrapper.dataset.page));
      }
    }
  }

  private dbg(message: string): void {
    this.cb.onDebug?.(message);
  }

  /** 損壞頁：加上「此頁無法顯示」浮水印（重複呼叫只計一次損壞頁數） */
  private markMissing(slot: PageSlot): void {
    if (!slot.missing) {
      slot.missing = true;
      this.damagedPages++;
    }
    slot.wrapper.classList.add("is-missing");
    let mark = slot.wrapper.querySelector<HTMLElement>(".pdf-missing-mark");
    if (!mark) {
      mark = document.createElement("div");
      mark.className = "pdf-missing-mark";
      mark.textContent = "此頁無法顯示";
      slot.wrapper.appendChild(mark);
    }
    this.sizeMissingMark(slot);
  }

  private sizeMissingMark(slot: PageSlot): void {
    const mark = slot.wrapper.querySelector<HTMLElement>(".pdf-missing-mark");
    if (!mark) return;
    const width = slot.width * (this.scale || 0.5);
    mark.style.fontSize = `${Math.max(13, Math.round(width * 0.085))}px`;
  }

  private async render(pageNumber: number): Promise<void> {
    const slot = this.slots[pageNumber - 1];
    if (!slot || slot.rendered || slot.rendering || !this.doc) return;
    if (slot.missing) {
      slot.rendered = true;
      return;
    }
    slot.rendering = true;
    const token = this.renderToken;
    this.dbg(`render p${pageNumber} scale=${this.scale.toFixed(3)} token=${token}`);

    let page: PDFPageProxy;
    let viewport: ReturnType<PDFPageProxy["getViewport"]>;
    try {
      page = await this.doc.getPage(pageNumber);
      if (token !== this.renderToken) {
        slot.rendering = false;
        // 尺寸在渲染途中改變：重新排隊，否則這一頁會停在空白
        window.setTimeout(() => this.render(pageNumber), 0);
        return;
      }
      viewport = page.getViewport({ scale: this.scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const canvas = slot.canvas ?? document.createElement("canvas");
      if (!slot.canvas) {
        slot.canvas = canvas;
        slot.wrapper.prepend(canvas);
      }
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("無法取得 canvas context");
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvas,
        viewport,
        transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
      }).promise;
      this.dbg(
        `  drawn p${pageNumber} ${Math.round(viewport.width)}x${Math.round(viewport.height)} dpr=${dpr} canvas=${canvas.width}x${canvas.height}`,
      );
    } catch (e) {
      slot.rendering = false;
      slot.rendered = true;
      this.markMissing(slot);
      this.dbg(`  failed p${pageNumber}: ${String(e)}`);
      return;
    }

    // 文字層（可選取、可搜尋高亮）：文字層失敗不影響頁面圖片顯示
    try {
      slot.textDiv?.remove();
      const textDiv = document.createElement("div");
      textDiv.className = "textLayer";
      slot.wrapper.appendChild(textDiv);
      slot.textDiv = textDiv;
      setLayerDimensions(textDiv, viewport);
      const textLayer = new TextLayer({
        textContentSource: page.streamTextContent(),
        container: textDiv,
        viewport,
      });
      await textLayer.render();
    } catch (e) {
      this.dbg(`  textLayer p${pageNumber} failed: ${String(e)}`);
    }

    slot.rendered = true;
    slot.rendering = false;
    this.cb.onPageRendered?.(pageNumber, slot.wrapper);
  }

  destroy(): void {
    this.loadToken++;
    this.observer?.disconnect();
    this.observer = null;
    if (this.scrollHandler) {
      this.root.removeEventListener("scroll", this.scrollHandler);
      this.scrollHandler = null;
    }
    this.renderToken++;
    this.root.replaceChildren();
    this.slots = [];
    this.textCache.clear();
    this.hits = [];
    this.hitCursor = -1;
    this.marks = [];
    if (this.doc) {
      void this.doc.cleanup();
      this.doc = null;
    }
    destroyTask(this.loadingTask);
    this.loadingTask = null;
    this.current = 1;
    this.scale = 0;
    this.repaired = false;
    this.damagedPages = 0;
  }
}

export { MIN_SCALE, MAX_SCALE };

function missingPageDataUrl(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 842;
  canvas.height = 1191;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(-Math.PI / 6);
    ctx.fillStyle = "rgba(160, 40, 40, 0.38)";
    ctx.font = "bold 64px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("此頁無法顯示", 0, 0);
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}

/** 把整份 PDF 逐頁算圖成 JPEG data URL（列印用）。 */
export async function renderPdfToImages(bytes: Uint8Array): Promise<string[]> {
  const { task, doc } = await openPdfDocument(bytes);
  const out: string[] = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      try {
        const page: PDFPageProxy = await doc.getPage(i);
        const viewport = page.getViewport({ scale: 1.6 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("無法取得 canvas context");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, viewport }).promise;
        out.push(canvas.toDataURL("image/jpeg", 0.85));
      } catch {
        out.push(missingPageDataUrl());
      }
    }
  } finally {
    try {
      await task.destroy();
    } catch {
      // 清理失敗不影響已產生的列印圖片
    }
  }
  return out;
}
