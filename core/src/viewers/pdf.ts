// PDF 閱讀模組（PDF.js）。
//
// 設計重點：
// - 兩種瀏覽模式：連續捲動（預設）與單頁翻頁
// - 虛擬化：連續模式只用 IntersectionObserver 渲染視窗附近的頁面，
//   離開很遠的頁面會釋放 canvas，避免大檔把記憶體吃光
// - 縮放：固定比例（0.25–5）或「適合寬度」
// - 唯讀：這個模組不提供寫入，任何編輯都在將來的標註層處理

import * as pdfjsLib from "pdfjs-dist";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export type PdfMode = "scroll" | "page";

export interface PdfCallbacks {
  onTotal?: (total: number) => void;
  onPageChange?: (page: number) => void;
  onScale?: (scale: number) => void;
  onError?: (message: string) => void;
}

const MIN_SCALE = 0.25;
const MAX_SCALE = 5;
/** 連續模式的前後預渲染緩衝（像素） */
const PRELOAD_MARGIN = "600px";
/** 超過這個距離就回收 canvas（像素） */
const RECYCLE_MARGIN = "2400px";

interface PageSlot {
  wrapper: HTMLElement;
  canvas: HTMLCanvasElement | null;
  width: number;
  height: number;
  rendered: boolean;
  rendering: boolean;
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
  private renderToken = 0;
  private scrollHandler: (() => void) | null = null;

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

  async load(bytes: Uint8Array): Promise<void> {
    this.destroy();
    // PDF.js 會接管傳入的 buffer，先複製一份避免影響呼叫端
    const task = pdfjsLib.getDocument({ data: bytes.slice() });
    this.loadingTask = task;
    const doc = await task.promise;
    this.doc = doc;

    const baseSizes: { w: number; h: number }[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      baseSizes.push({ w: vp.width, h: vp.height });
    }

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
        width: size.w,
        height: size.h,
        rendered: false,
        rendering: false,
      });
    });

    this.root.replaceChildren(frag);
    this.current = 1;
    this.cb.onTotal?.(doc.numPages);

    this.scale = 0;
    this.fitWidth();
    this.setMode(this.mode);
    this.cb.onPageChange?.(1);
  }

  setMode(mode: PdfMode): void {
    this.mode = mode;
    this.observer?.disconnect();
    this.observer = null;
    if (this.scrollHandler) {
      this.root.removeEventListener("scroll", this.scrollHandler);
    }

    for (const slot of this.slots) {
      slot.wrapper.classList.remove("is-hidden", "is-current");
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

  /** 依容器寬度決定縮放，使頁面剛好塞滿左右padding */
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
    }
    this.cb.onScale?.(scale);
    // 重新渲染目前可見的頁面
    if (this.mode === "page") {
      this.render(this.current);
    } else {
      this.renderVisible();
    }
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
        this.root.scrollTo({ top: slot.wrapper.offsetTop - 12, behavior: "smooth" });
      }
    }
  }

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
      { root: this.root, rootMargin: `${RECYCLE_MARGIN} 0px ${PRELOAD_MARGIN} 0px` },
    );
    for (const slot of this.slots) this.observer.observe(slot.wrapper);

    // IntersectionObserver 只在跨越門檻時觸發，捲動中的頁碼需要另外同步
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

  /** 以「最靠近視窗上緣」的頁面作為目前頁碼 */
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
    // 只有本輪被判定為不可見、且距離很遠的頁面才回收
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
      slot.rendered = false;
    }
  }

  private renderVisible(): void {
    for (const slot of this.slots) {
      const rect = slot.wrapper.getBoundingClientRect();
      const viewTop = 0;
      const viewBottom = this.root.clientHeight;
      if (rect.bottom > viewTop - 600 && rect.top < viewBottom + 600) {
        this.render(Number(slot.wrapper.dataset.page));
      }
    }
  }

  private async render(pageNumber: number): Promise<void> {
    const slot = this.slots[pageNumber - 1];
    if (!slot || slot.rendered || slot.rendering || !this.doc) return;
    slot.rendering = true;
    const token = this.renderToken;

    try {
      const page: PDFPageProxy = await this.doc.getPage(pageNumber);
      if (token !== this.renderToken) {
        slot.rendering = false;
        return;
      }
      const viewport = page.getViewport({ scale: this.scale });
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

      slot.rendered = true;
      slot.rendering = false;
    } catch (e) {
      slot.rendering = false;
      this.cb.onError?.(`第 ${pageNumber} 頁渲染失敗：${String(e)}`);
    }
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
    if (this.scrollHandler) {
      this.root.removeEventListener("scroll", this.scrollHandler);
      this.scrollHandler = null;
    }
    this.renderToken++;
    this.root.replaceChildren();
    this.slots = [];
    if (this.doc) {
      void this.doc.cleanup();
      this.doc = null;
    }
    if (this.loadingTask) {
      void this.loadingTask.destroy();
      this.loadingTask = null;
    }
    this.current = 1;
  }
}

export { MIN_SCALE, MAX_SCALE };
