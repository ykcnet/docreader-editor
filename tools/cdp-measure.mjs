// 用 CDP 量測版面：body / .pdf-controls / .pdf-search 的實際寬度
// 用法：node tools/cdp-measure.mjs [url] [port]
import process from "node:process";

const url = process.argv[2] ?? "http://localhost:5199";
const port = Number(process.argv[3] ?? 9222);

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === "page");
if (!page) {
  console.error("找不到 page target");
  process.exit(1);
}

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();

ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
});

function send(method, params) {
  return new Promise((resolve) => {
    const myId = ++id;
    pending.set(myId, resolve);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });
}

await new Promise((r) => ws.addEventListener("open", r));
await send("Page.enable");
await send("Page.navigate", { url });
await new Promise((r) => setTimeout(r, 2500));

const expr = `(() => {
  const out = {};
  out.viewport = { w: innerWidth, h: innerHeight, dpr: devicePixelRatio };
  out.body = { w: document.body.scrollWidth, h: document.body.scrollHeight };
  for (const sel of [".toolbar", ".pdf-controls", ".pdf-search", ".pdf-view", ".workspace", "#btn-annot-highlight"]) {
    const el = document.querySelector(sel);
    if (!el) { out[sel] = null; continue; }
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    out[sel] = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), display: cs.display, flexWrap: cs.flexWrap };
  }
  return out;
})()`;

const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
console.log(JSON.stringify(res.result?.result?.value ?? res, null, 2));
ws.close();
process.exit(0);
