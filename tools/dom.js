(() => {
  const out = [];
  const seen = new Set();
  function walk(el, depth, maxDepth) {
    if (!el || depth > maxDepth) return;
    for (const c of el.children) {
      const tag = c.tagName.toLowerCase();
      if (["script", "style", "link", "svg", "path", "dom-if", "dom-repeat", "template"].includes(tag)) continue;
      const r = c.getBoundingClientRect();
      const vis = r.width > 0 && r.height > 0;
      const id = c.id ? "#" + c.id : "";
      const cls = c.className && typeof c.className === "string" ? "." + c.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
      const key = tag + id + cls + depth;
      if (!vis && depth > 2) continue;
      if (seen.has(key) && depth > 3) continue;
      seen.add(key);
      const txt = c.children.length === 0 && c.textContent.trim() ? ` "${c.textContent.trim().slice(0, 32)}"` : "";
      out.push("  ".repeat(depth) + tag + id + cls + (vis ? ` [${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}]` : " [hidden]") + txt);
      walk(c, depth + 1, maxDepth);
    }
  }
  walk(document.querySelector(window.__root || "ytmusic-app"), 0, Number(window.__depth || 6));
  return out.slice(0, Number(window.__max || 400)).join("\n");
})()
