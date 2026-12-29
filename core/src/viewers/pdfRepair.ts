// 損壞 PDF 的修復前處理：掃描檔案內所有物件，重建 xref、Catalog 與頁樹。
//
// 掃描型舊書 PDF 常見問題：
// - xref/trailer 損壞或缺少 /Root，PDF.js 直接拒絕開啟
// - 頁樹中間節點物件遺失，PDF.js getPage 失敗
// - xref 指向的偏移錯位（物件其實還在檔案裡）
//
// 做法：不重寫原始物件內容，只在檔尾附加新的 Catalog 與 /Pages 叢集，
// 再用掃描到的物件偏移產生新的 xref；因此原物件之間的引用完全不用改。

export interface PdfRepairResult {
  bytes: Uint8Array;
  recoveredPages: number;
}

interface PdfObject {
  num: number;
  pos: number;
  dict: string;
}

const isPagesDict = (dict: string): boolean => /\/Type\s*\/Pages\b/.test(dict);
const isPageDict = (dict: string): boolean => /\/Type\s*\/Page\b(?!s)/.test(dict);

// 損壞修復只在載入失敗時啟動；過大的檔案或異常物件號直接放棄，避免記憶體爆掉
const MAX_REPAIR_BYTES = 200 * 1024 * 1024;
const MAX_OBJECT_NUMBER = 100000;
const SCAN_HEAD_BYTES = 65536;

function isPdfSpace(code: number): boolean {
  return code === 0 || code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
}

/** 掃描檔案內所有「N G obj ... endobj」，遇到 stream 會跳到 endstream 之後。 */
function scanObjects(s: string): PdfObject[] {
  const out: PdfObject[] = [];
  const re = /(\d{1,6})\s+(\d{1,3})\s+obj\b/g;
  let pos = 0;
  while (pos < s.length) {
    re.lastIndex = pos;
    const m = re.exec(s);
    if (!m) break;
    const idx = m.index;
    if (idx > 0 && !isPdfSpace(s.charCodeAt(idx - 1))) {
      pos = idx + 1;
      continue;
    }
    const num = Number(m[1]);
    const start = idx + m[0].length;
    // 字典通常很短；先看前 64 KB 是否有 stream / endobj，避免對大檔反覆切片
    const head = s.slice(start, Math.min(s.length, start + SCAN_HEAD_BYTES));
    const sm = /\bstream(?:\r\n|\n|\r)/.exec(head);
    const eoRel = head.indexOf("endobj");
    let dict: string;
    let endPos: number;
    if (sm && (eoRel < 0 || sm.index < eoRel)) {
      dict = s.slice(start, start + sm.index);
      const afterStream = start + sm.index + sm[0].length;
      const es = s.indexOf("endstream", afterStream);
      if (es < 0) {
        // 截斷的 stream：只跳過這一個物件標頭，後面若有其他物件仍可掃到
        out.push({ num, pos: idx + m[0].indexOf(m[1]), dict });
        pos = start;
        continue;
      }
      const eo = s.indexOf("endobj", es);
      endPos = eo >= 0 ? eo + 6 : s.length;
    } else {
      const eo = eoRel >= 0 ? start + eoRel : s.indexOf("endobj", start);
      dict = s.slice(start, eo >= 0 ? eo : Math.min(s.length, start + 512));
      endPos = eo >= 0 ? eo + 6 : s.length;
    }
    out.push({ num, pos: idx + m[0].indexOf(m[1]), dict });
    pos = endPos;
  }
  return out;
}

/** 解析最後一個傳統 xref 表，回傳 object number → offset。 */
function parseXref(s: string): Map<number, number> {
  const map = new Map<number, number>();
  const positions: number[] = [];
  const re = /(?:^|[\r\n])xref\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    positions.push(m.index + (m[0].startsWith("xref") ? 0 : 1));
  }
  if (!positions.length) return map;
  const off = positions[positions.length - 1];
  const end = s.indexOf("trailer", off);
  if (end < 0) return map;
  const lines = s
    .slice(off + 4, end)
    .split(/\r\n|\r|\n/)
    .filter((l) => l.trim().length > 0);
  let i = 0;
  let obj = 0;
  while (i < lines.length) {
    const hm = /^(\d+)\s+(\d+)$/.exec(lines[i].trim());
    if (hm) {
      obj = Number(hm[1]);
      i++;
      continue;
    }
    const em = /^(\d{10})\s+(\d{5})\s+([nf])/.exec(lines[i].trim());
    if (em && em[3] === "n") map.set(obj, Number(em[1]));
    obj++;
    i++;
  }
  return map;
}

function parseIndirectKids(dict: string, chosen: Map<number, PdfObject>): number[] {
  const km = /\/Kids\s*\[([\s\S]*?)\]/.exec(dict);
  if (km) return [...km[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((x) => Number(x[1]));
  const im = /\/Kids\s+(\d+)\s+\d+\s+R/.exec(dict);
  if (!im) return [];
  const arr = chosen.get(Number(im[1]));
  if (!arr) return [];
  return [...arr.dict.matchAll(/(\d+)\s+\d+\s+R/g)].map((x) => Number(x[1]));
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function repairPdf(bytes: Uint8Array): PdfRepairResult | null {
  if (bytes.length < 16 || bytes.length > MAX_REPAIR_BYTES) return null;
  const s = new TextDecoder("latin1").decode(bytes);
  const occ = scanObjects(s);
  if (!occ.length) return null;

  let maxNum = 0;
  for (const o of occ) if (o.num > maxNum) maxNum = o.num;
  if (maxNum <= 0 || maxNum >= MAX_OBJECT_NUMBER) return null;

  const xref = parseXref(s);
  const byNum = new Map<number, PdfObject[]>();
  for (const o of occ) {
    const arr = byNum.get(o.num);
    if (arr) arr.push(o);
    else byNum.set(o.num, [o]);
  }

  // 重複物件號：優先採用原 xref 指向的那一份，否則取最後一份
  const chosen = new Map<number, PdfObject>();
  for (const [num, arr] of byNum) {
    const xo = xref.get(num);
    let pick = arr[arr.length - 1];
    if (xo !== undefined) {
      const hit = arr.find((o) => o.pos === xo);
      if (hit) pick = hit;
    }
    chosen.set(num, pick);
  }

  // 找 Catalog（可能是重複號中未被 xref 選到的舊版本）
  let catalog: PdfObject | null = null;
  for (const o of occ) {
    if (/\/Type\s*\/Catalog\b/.test(o.dict)) catalog = o;
  }

  // 找頁樹根：先看 Catalog /Pages，失敗則找沒有 /Parent 且 /Count 最大的 /Pages
  let rootNum = -1;
  if (catalog) {
    const pm = /\/Pages\s+(\d+)\s+\d+\s+R/.exec(catalog.dict);
    if (pm) {
      const n = Number(pm[1]);
      const o = chosen.get(n);
      if (o && isPagesDict(o.dict)) rootNum = n;
    }
  }
  if (rootNum < 0) {
    let bestCount = -1;
    for (const [num, o] of chosen) {
      if (!isPagesDict(o.dict) || /\/Parent\b/.test(o.dict)) continue;
      const cm = /\/Count\s+(\d+)/.exec(o.dict);
      const count = cm ? Number(cm[1]) : 0;
      if (count > bestCount) {
        bestCount = count;
        rootNum = num;
      }
    }
  }

  // 缺漏的頁樹節點：用其他物件的 /Parent 反推子節點
  const childrenByParent = new Map<number, number[]>();
  for (const [num, o] of chosen) {
    const pm = /\/Parent\s+(\d+)\s+\d+\s+R/.exec(o.dict);
    if (!pm) continue;
    const parent = Number(pm[1]);
    const arr = childrenByParent.get(parent);
    if (arr) arr.push(num);
    else childrenByParent.set(parent, [num]);
  }

  const walked: number[] = [];
  const seen = new Set<number>();
  const walk = (num: number, depth: number): void => {
    if (seen.has(num) || depth > 64) return;
    seen.add(num);
    const o = chosen.get(num);
    if (o && isPageDict(o.dict)) {
      walked.push(num);
      return;
    }
    if (o && isPagesDict(o.dict)) {
      for (const kid of parseIndirectKids(o.dict, chosen)) walk(kid, depth + 1);
      return;
    }
    // 節點物件遺失：由 /Parent 反推的子節點（依物件號排序）補回
    const kids = childrenByParent.get(num);
    if (!kids) return;
    for (const kid of kids.slice().sort((a, b) => a - b)) walk(kid, depth + 1);
  };
  if (rootNum > 0) walk(rootNum, 0);

  // 頁序：頁樹第一頁（線性化卷頭）保留在最前，其餘頁面依物件號排序。
  // 這同時能把舊版殘留的孤立頁插回正確位置（例如第 1 集前半的 16 頁）。
  const allPages = [...chosen.entries()].filter(([, o]) => isPageDict(o.dict)).map(([n]) => n);
  let pages: number[];
  if (walked.length) {
    const first = walked[0];
    const rest = allPages.filter((n) => n !== first).sort((a, b) => a - b);
    pages = allPages.includes(first) ? [first, ...rest] : rest;
  } else {
    const om = /\/Linearized\s+1[^>]*\/O\s+(\d+)/.exec(s);
    const firstNum = om ? Number(om[1]) : -1;
    const rest = allPages.filter((n) => n !== firstNum).sort((a, b) => a - b);
    pages = allPages.includes(firstNum) ? [firstNum, ...rest] : rest;
  }
  if (!pages.length) return null;

  // 附加新的 Catalog / 頁樹 / xref（原檔案位元組保留，偏移不變）
  const catNum = maxNum + 1;
  const pagesNum = maxNum + 2;
  const size = pagesNum + 1;
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [bytes];
  let offset = bytes.length;
  const addObject = (num: number, body: string): number => {
    const lead = enc.encode("\r\n");
    parts.push(lead);
    offset += lead.length;
    // xref 偏移要指向物件號本身，不是前面的換行
    const at = offset;
    const chunk = enc.encode(`${num} 0 obj\r\n${body}\r\nendobj\r\n`);
    parts.push(chunk);
    offset += chunk.length;
    return at;
  };
  const catOffset = addObject(catNum, `<< /Type /Catalog /Pages ${pagesNum} 0 R >>`);
  const kids = pages.map((n) => `${n} 0 R`).join(" ");
  const pagesOffset = addObject(
    pagesNum,
    `<< /Type /Pages /Count ${pages.length} /Kids [ ${kids} ] >>`,
  );

  const offsets = new Map<number, number>();
  for (const [num, o] of chosen) offsets.set(num, o.pos);
  offsets.set(catNum, catOffset);
  offsets.set(pagesNum, pagesOffset);

  const xrefPos = offset;
  // 標準 xref 每筆固定 20 bytes：18 字元 + CRLF（不可多一個空白）
  const lines: string[] = ["xref", `0 ${size}`, "0000000000 65535 f"];
  for (let n = 1; n < size; n++) {
    const at = offsets.get(n);
    lines.push(at === undefined ? "0000000000 65535 f" : `${String(at).padStart(10, "0")} 00000 n`);
  }
  lines.push(
    "trailer",
    `<< /Size ${size} /Root ${catNum} 0 R >>`,
    "startxref",
    String(xrefPos),
    "%%EOF",
  );
  parts.push(enc.encode(`${lines.join("\r\n")}\r\n`));
  return { bytes: concatBytes(parts), recoveredPages: pages.length };
}
