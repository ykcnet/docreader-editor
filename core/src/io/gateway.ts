// 檔案存取抽象層。
//
// 目的：讓上層 UI 完全不認識「外殼是誰」。
// - Tauri（Windows / Android）：Android 走自製 saf-document plugin（可讀寫的原檔 URI），
//   桌面走官方 dialog plugin
// - 瀏覽器（開發備援）：<input type="file"> + 下載
//
// 未來若某平台需要自訂實作（例如 Capacitor），只需新增一個 FileGateway。

import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "@tauri-apps/plugin-fs";

export interface OpenedFile {
  /** 平台原生識別碼：桌面為路徑，Android 為 content:// URI */
  path: string;
  /** 顯示用檔名 */
  name: string;
  bytes: Uint8Array;
}

export interface FileGateway {
  readonly kind: "tauri" | "browser";
  openFile(): Promise<OpenedFile | null>;
  /** 建立新檔並取得可寫入的目標（Android 走 SAF CREATE_DOCUMENT；桌面走另存對話框） */
  createFile(
    name: string,
    mime: string,
  ): Promise<{ path: string; name: string } | null>;
  /** 取出 Android 上次建立但可能沒接到的檔案（行程重建後恢復用） */
  takePendingCreate(): Promise<{ path: string; name: string } | null>;
  /** 取出其他 App 以「開啟方式／分享」帶入的檔案 */
  takeLaunchFile(): Promise<{ path: string; name: string } | null>;
  /** 直接以路徑開檔（命令列參數、檔案關聯用）；瀏覽器不支援 */
  openPath(path: string): Promise<OpenedFile | null>;
  /** 開啟純文字檔（例如匯入標註 JSON），回傳檔名與 UTF-8 內容 */
  openTextFile(
    extensions: string[],
    description: string,
  ): Promise<{ name: string; text: string } | null>;
  /**
   * 存檔。path 為 null 或 forceAs=true 時另存新檔。
   * 回傳實際寫入的識別碼；使用者取消則回傳 null。
   */
  save(
    path: string | null,
    name: string,
    bytes: Uint8Array,
    forceAs: boolean,
  ): Promise<string | null>;
}

const DOC_FILTERS = [
  {
    name: "文件",
    extensions: [
      "epub",
      "txt",
      "md",
      "markdown",
      "text",
      "log",
      "csv",
      "pdf",
      "docx",
      "doc",
      "xlsx",
      "xls",
      "pptx",
      "ppt",
      "odt",
      "ods",
      "odp",
    ],
  },
];

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** 是否在 Android 上執行（Tauri Android WebView 的 UA 含 Android） */
function isAndroid(): boolean {
  return /Android/i.test(navigator.userAgent);
}

/** 開檔前確認（Tauri 用原生對話框，瀏覽器用 confirm） */
export async function confirmOpen(message: string): Promise<boolean> {
  if (isTauri()) {
    const { ask } = await import("@tauri-apps/plugin-dialog");
    return ask(message, { title: "DocReader", kind: "warning" });
  }
  return window.confirm(message);
}

/** 從路徑或 content:// URI 取出可讀檔名 */
export function displayName(raw: string): string {
  let s = raw;
  try {
    s = decodeURIComponent(s);
  } catch {
    /* 保留原字串 */
  }
  s = s.split(/[\\/]/).pop() ?? s;
  if (s.includes(":")) {
    s = s.split(":").pop() ?? s;
  }
  return s || raw;
}

interface SafPicked {
  uri: string;
  name: string;
  size: number;
}

class TauriGateway implements FileGateway {
  readonly kind = "tauri" as const;

  async openFile(): Promise<OpenedFile | null> {
    // Android：走自訂 plugin（ACTION_OPEN_DOCUMENT + 讀寫授權 + 真實檔名）
    if (isAndroid()) {
      const picked = await invoke<SafPicked | null>(
        "plugin:saf-document|open_document",
      ).catch((e: unknown) => {
        if (String(e).includes("cancelled")) return null;
        throw e;
      });
      if (!picked) return null;
      const bytes = await readFile(picked.uri);
      return {
        path: picked.uri,
        name: picked.name || displayName(picked.uri),
        bytes,
      };
    }

    // 桌面：官方 dialog plugin
    const selected = await openDialog({
      multiple: false,
      directory: false,
      filters: DOC_FILTERS,
    });
    if (typeof selected !== "string") return null;
    const bytes = await readFile(selected);
    return { path: selected, name: displayName(selected), bytes };
  }

  async createFile(
    name: string,
    mime: string,
  ): Promise<{ path: string; name: string } | null> {
    if (isAndroid()) {
      // 直接建立在「下載」，不開系統對話框（避免 App 被系統重建而遺失結果）
      const picked = await invoke<SafPicked | null>(
        "plugin:saf-document|create_in_downloads",
        { name, mime },
      ).catch((e: unknown) => {
        if (String(e).includes("cancelled")) return null;
        throw e;
      });
      if (!picked) return null;
      return {
        path: picked.uri,
        name: picked.name || displayName(picked.uri),
      };
    }

    const selected = await saveDialog({
      defaultPath: name,
      filters: DOC_FILTERS,
    });
    if (typeof selected !== "string") return null;
    return { path: selected, name: displayName(selected) };
  }

  async takePendingCreate(): Promise<{ path: string; name: string } | null> {
    if (!isAndroid()) return null;
    const picked = await invoke<SafPicked | null>(
      "plugin:saf-document|take_pending_create",
    ).catch(() => null);
    if (!picked) return null;
    return {
      path: picked.uri,
      name: picked.name || displayName(picked.uri),
    };
  }

  async takeLaunchFile(): Promise<{ path: string; name: string } | null> {
    if (!isAndroid()) return null;
    const picked = await invoke<SafPicked | null>(
      "plugin:saf-document|take_launch_document",
    ).catch(() => null);
    if (!picked) return null;
    return {
      path: picked.uri,
      name: picked.name || displayName(picked.uri),
    };
  }

  async save(
    path: string | null,
    name: string,
    bytes: Uint8Array,
    forceAs: boolean,
  ): Promise<string | null> {
    let target = path;
    if (!target || forceAs) {
      target = await saveDialog({ defaultPath: name, filters: DOC_FILTERS });
      if (!target) return null;
    }
    await writeFile(target, bytes);
    return target;
  }

  async openPath(path: string): Promise<OpenedFile | null> {
    try {
      const bytes = await readFile(path);
      return { path, name: displayName(path), bytes };
    } catch {
      return null;
    }
  }

  async openTextFile(
    extensions: string[],
    description: string,
  ): Promise<{ name: string; text: string } | null> {
    // Android 的 SAF 已是 `*/*`，JSON 也能選
    if (isAndroid()) {
      const picked = await invoke<SafPicked | null>(
        "plugin:saf-document|open_document",
      ).catch((e: unknown) => {
        if (String(e).includes("cancelled")) return null;
        throw e;
      });
      if (!picked) return null;
      const bytes = await readFile(picked.uri);
      return {
        name: picked.name || displayName(picked.uri),
        text: new TextDecoder().decode(bytes),
      };
    }

    const selected = await openDialog({
      multiple: false,
      directory: false,
      filters: [{ name: description, extensions }],
    });
    if (typeof selected !== "string") return null;
    const bytes = await readFile(selected);
    return {
      name: displayName(selected),
      text: new TextDecoder().decode(bytes),
    };
  }
}

class BrowserGateway implements FileGateway {
  readonly kind = "browser" as const;

  async openFile(): Promise<OpenedFile | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept =
        ".txt,.md,.markdown,.text,.log,.csv,.pdf,text/plain,application/pdf";
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        const bytes = new Uint8Array(await file.arrayBuffer());
        resolve({ path: "", name: file.name, bytes });
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  }

  async save(
    _path: string | null,
    name: string,
    bytes: Uint8Array,
    _forceAs: boolean,
  ): Promise<string | null> {
    // 瀏覽器無法寫回原檔，一律下載副本
    const mime = /\.pdf$/i.test(name) ? "application/pdf" : "text/plain";
    const blob = new Blob([bytes as BlobPart], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name || "untitled.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return "";
  }

  async openPath(_path: string): Promise<OpenedFile | null> {
    return null;
  }

  async createFile(
    _name: string,
    _mime: string,
  ): Promise<{ path: string; name: string } | null> {
    // 瀏覽器無法取得可寫入的檔案位置
    return null;
  }

  async takePendingCreate(): Promise<{ path: string; name: string } | null> {
    return null;
  }

  async takeLaunchFile(): Promise<{ path: string; name: string } | null> {
    return null;
  }

  async openTextFile(
    extensions: string[],
    _description: string,
  ): Promise<{ name: string; text: string } | null> {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = extensions.map((e) => `.${e}`).join(",");
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        resolve({ name: file.name, text: await file.text() });
      };
      input.oncancel = () => resolve(null);
      input.click();
    });
  }
}

export function createGateway(): FileGateway {
  return isTauri() ? new TauriGateway() : new BrowserGateway();
}
