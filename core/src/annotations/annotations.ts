// PDF 標註資料模型與儲存。
//
// 儲存策略（見 ADR-0005）：
// - 桌面：PDF 旁邊的 `<檔名>.annot.json`（sidecar，可攜、不改原檔）
// - Android：content:// URI 無法推導同層路徑，改用 localStorage（以內容 hash 為 key）
// - 瀏覽器：localStorage
//
// 座標一律用「相對於頁面的 0–1 比例」，因此縮放不影響位置。

import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { isTauri } from "../io/gateway";

export type AnnotationColor = "yellow" | "green" | "pink";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface HighlightAnnot {
  id: string;
  type: "highlight";
  page: number;
  color: AnnotationColor;
  /** 選取區域的矩形（0–1 比例，可能跨行因此是多個） */
  rects: Rect[];
  /** 被標註的文字（錨定用，也方便日後比對） */
  text: string;
  createdAt: number;
}

export interface NoteAnnot {
  id: string;
  type: "note";
  page: number;
  /** 便利貼位置（0–1 比例） */
  x: number;
  y: number;
  text: string;
  createdAt: number;
}

export type Annotation = HighlightAnnot | NoteAnnot;

interface AnnotFile {
  version: 1;
  source: string;
  annotations: Annotation[];
}

export type SaveTarget = "sidecar" | "local" | "failed";

/** 以「檔名 + 大小 + 前 64KB」算一個穩定 key（Android / 瀏覽器儲存用） */
export function contentKey(name: string, bytes: Uint8Array): string {
  let hash = 0x811c9dc5;
  const limit = Math.min(bytes.length, 65536);
  for (let i = 0; i < limit; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `pdfannot:${name}:${bytes.length}:${hash.toString(16)}`;
}

function isAndroidUa(): boolean {
  return typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent);
}

function parse(text: string | null): Annotation[] {
  if (!text) return [];
  try {
    const data = JSON.parse(text) as Partial<AnnotFile>;
    if (!data || !Array.isArray(data.annotations)) return [];
    return data.annotations.filter(isValidAnnotation);
  } catch {
    return [];
  }
}

function isValidAnnotation(a: unknown): a is Annotation {
  if (!a || typeof a !== "object") return false;
  const x = a as Record<string, unknown>;
  if (typeof x.id !== "string" || typeof x.page !== "number") return false;
  if (x.type === "highlight") {
    return Array.isArray(x.rects) && typeof x.text === "string";
  }
  if (x.type === "note") {
    return typeof x.text === "string" && typeof x.x === "number";
  }
  return false;
}

function serialize(name: string, annotations: Annotation[]): string {
  const data: AnnotFile = { version: 1, source: name, annotations };
  return JSON.stringify(data, null, 2);
}

/**
 * 解析匯入的標註檔。
 *
 * 只接受 `{ annotations: [...] }` 形狀（與匯出格式相同），
 * 逐筆驗證；壞掉的項目直接略過，不讓整個檔失敗。
 */
export function parseAnnotationFile(text: string): {
  source: string;
  annotations: Annotation[];
} {
  let source = "";
  let list: Annotation[] = [];
  try {
    const data = JSON.parse(text) as Partial<AnnotFile>;
    if (data && typeof data.source === "string") source = data.source;
    if (data && Array.isArray(data.annotations)) {
      list = data.annotations.filter(isValidAnnotation);
    }
  } catch {
    // 不是 JSON：回傳空清單，由呼叫端提示
  }
  return { source, annotations: list.slice(0, 5000) };
}

export interface AnnotContext {
  /** 桌面：sidecar 路徑；Android / 瀏覽器：null */
  sidecarPath: string | null;
  localKey: string;
  name: string;
}

export function contextFor(
  file: { path: string; name: string; bytes: Uint8Array },
): AnnotContext {
  const localKey = contentKey(file.name, file.bytes);
  if (isTauri() && !isAndroidUa() && file.path) {
    return { sidecarPath: `${file.path}.annot.json`, localKey, name: file.name };
  }
  return { sidecarPath: null, localKey, name: file.name };
}

export async function loadAnnotations(ctx: AnnotContext): Promise<Annotation[]> {
  if (ctx.sidecarPath) {
    try {
      return parse(await readTextFile(ctx.sidecarPath));
    } catch {
      // 第一次開啟時 sidecar 不存在，屬正常情況
      return [];
    }
  }
  try {
    return parse(localStorage.getItem(ctx.localKey));
  } catch {
    return [];
  }
}

export async function saveAnnotations(
  ctx: AnnotContext,
  annotations: Annotation[],
): Promise<SaveTarget> {
  const body = serialize(ctx.name, annotations);
  if (ctx.sidecarPath) {
    try {
      await writeTextFile(ctx.sidecarPath, body);
      return "sidecar";
    } catch {
      // 例如目錄不可寫：退回本機儲存，不讓使用者白做
    }
  }
  try {
    localStorage.setItem(ctx.localKey, body);
    return "local";
  } catch {
    return "failed";
  }
}

export function createId(): string {
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
