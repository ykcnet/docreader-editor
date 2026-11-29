// 重現 PDF 寬頁面造成的版面問題：不需開檔，直接注入假頁面量測
import process from "node:process";

const port = Number(process.argv[2] ?? 9222);
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find((t) => t.type === "page");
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
const send = (method, params) =>
  new Promise((resolve) => {
    const myId = ++id;
    pending.set(myId, resolve);
    ws.send(JSON.stringify({ id: myId, method, params }));
  });

await new Promise((r) => ws.addEventListener("open", r));

await send("Emulation.setDeviceMetricsOverride", {
  width: 860,
  height: 883,
  deviceScaleFactor: 1,
  mobile: false,
});

const scenario = `(() => {
  const ws = document.getElementById("workspace");
  ws.dataset.mode = "pdf";
  const controls = document.getElementById("pdf-controls");
  controls.hidden = false;
  const view = document.getElementById("pdf-view");
  view.replaceChildren();
  const page = document.createElement("div");
  page.className = "pdf-page";
  page.dataset.page = "1";
  page.style.width = "1030px";
  page.style.height = "1450px";
  view.appendChild(page);
  return true;
})()`;

await send("Runtime.evaluate", { expression: scenario, returnByValue: true });
await new Promise((r) => setTimeout(r, 400));

const measure = `(() => {
  const out = { viewport: { w: innerWidth } };
  const body = document.body;
  out.bodyScrollWidth = body.scrollWidth;
  for (const sel of [".pdf-controls", ".pdf-search", ".pdf-view", "#btn-annot-highlight", ".workspace"]) {
    const el = document.querySelector(sel);
    const r = el.getBoundingClientRect();
    out[sel] = { x: Math.round(r.x), w: Math.round(r.width) };
  }
  return out;
})()`;

const res = await send("Runtime.evaluate", { expression: measure, returnByValue: true });
console.log(JSON.stringify(res.result?.result?.value, null, 2));
ws.close();
process.exit(0);
