// Mini CDP client for the app's WebView2 (port 9222).
// Usage: node cdp.mjs eval "<expr>" | node cdp.mjs evalfile file.js | node cdp.mjs shot out.png
import fs from "node:fs";

const [, , cmd, arg] = process.argv;
const list = await (await fetch("http://127.0.0.1:9222/json")).json();
const page = list.find((t) => t.type === "page" && t.url.includes("music.youtube.com"));
if (!page) { console.error("page not found", list.map((t) => t.url)); process.exit(1); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pending = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
await new Promise((r) => (ws.onopen = r));
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });

// size emulation only lasts while the connection is open: VW=2000x1066 applies on every command
if (process.env.VW) {
  const [w, hh] = process.env.VW.split("x").map(Number);
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: hh, deviceScaleFactor: 1, mobile: false });
  await new Promise((r) => setTimeout(r, Number(process.env.VWAIT || 1500)));
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return "ERRO: " + JSON.stringify(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails);
  const v = r.result?.result?.value;
  return typeof v === "string" ? v : JSON.stringify(v, null, 1);
}

if (cmd === "eval") console.log(await evaluate(arg));
else if (cmd === "evalfile") console.log(await evaluate(fs.readFileSync(arg, "utf8")));
else if (cmd === "inject") {
  // arg = the project's inject/ folder
  const css = fs.readFileSync(arg + "/theme.css", "utf8");
  const js = fs.readFileSync(arg + "/theme.js", "utf8");
  console.log(await evaluate("window.__YTLG_CSS = " + JSON.stringify(css) + ";\n" + js + "\n'injetado'"));
}
else if (cmd === "size") {
  const [w, hh] = arg.split("x").map(Number);
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: hh, deviceScaleFactor: 1, mobile: false });
  console.log("viewport", arg);
}
else if (cmd === "unsize") { await send("Emulation.clearDeviceMetricsOverride"); console.log("viewport normal"); }
else if (cmd === "profile") {
  // CPU profile for N seconds; sums self time per function/file
  await send("Profiler.enable");
  await send("Profiler.setSamplingInterval", { interval: 500 });
  await send("Profiler.start");
  await new Promise((r) => setTimeout(r, Number(arg || 5) * 1000));
  const { result } = await send("Profiler.stop");
  const p = result.profile, byId = new Map(p.nodes.map((n) => [n.id, n]));
  const counts = new Map();
  for (const id of p.samples) counts.set(id, (counts.get(id) || 0) + 1);
  const agg = new Map();
  for (const [id, c] of counts) {
    const n = byId.get(id), f = n.callFrame;
    const key = (f.functionName || "(anon)") + " @ " + (f.url ? f.url.split("/").pop().slice(0, 40) : "-") + ":" + f.lineNumber;
    agg.set(key, (agg.get(key) || 0) + c);
  }
  const total = p.samples.length;
  console.log("amostras:", total);
  [...agg].sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, c]) => console.log((100 * c / total).toFixed(1).padStart(5) + "%  " + k));
}
else if (cmd === "blockreload") {
  // blocks URLs containing arg and reloads; holds the connection for 12 s serving the paused requests
  await send("Fetch.enable", { patterns: [{ urlPattern: "*" + arg + "*" }] });
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Fetch.requestPaused") {
      console.log("bloqueado:", m.params.request.url.slice(0, 100));
      ws.send(JSON.stringify({ id: 9000 + Math.floor(Math.random() * 1000), method: "Fetch.failRequest", params: { requestId: m.params.requestId, errorReason: "BlockedByClient" } }));
    } else if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  await send("Page.reload", {});
  await new Promise((r) => setTimeout(r, 12000));
  console.log("recarregado com bloqueio");
}
else if (cmd === "hovershot") {
  // hovers the mouse at x,y and takes a screenshot: arg = "x,y,file.png"
  const [x, y, file] = arg.split(",");
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Number(x), y: Number(y) });
  await new Promise((r) => setTimeout(r, 900));
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
  console.log("ok", file);
}
else if (cmd === "click") {
  // real mouse click (press/release) at x,y
  const [x, y] = arg.split(",").map(Number);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
    await new Promise((r) => setTimeout(r, 60));
  }
  console.log("clique", arg);
}
else if (cmd === "shot") {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(arg, Buffer.from(r.result.data, "base64"));
  console.log("ok", arg);
}
ws.close();
process.exit(0);
