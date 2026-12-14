// measures the width chain of the visible content (chips, grids, shelves)
(() => {
  const vis = (e) => e && e.getBoundingClientRect().width > 0 && !e.closest("[hidden]");
  const d = (e) => {
    if (!e) return "NONE";
    const b = e.getBoundingClientRect(), c = getComputedStyle(e);
    return `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}.${String(e.getAttribute("class") || "").split(" ")[0]} x=${Math.round(b.x)} w=${Math.round(b.width)} maxw=${c.maxWidth} ov=${c.overflow} disp=${c.display} gtc=${(c.gridTemplateColumns || "").slice(0, 50)} style="${(e.getAttribute("style") || "").slice(0, 60)}"`;
  };
  const chain = (e, n = 5) => { const o = []; while (e && n--) { o.push(d(e)); e = e.parentElement; } return o.join("\n   < "); };
  const out = ["vw=" + innerWidth];
  const chips = [...document.querySelectorAll("ytmusic-chip-cloud-renderer #chips")].find(vis);
  if (chips) out.push("CHIPS n=" + chips.children.length + " scrollW=" + chips.scrollWidth + "\n   " + chain(chips, 4));
  const grids = [...document.querySelectorAll("ytmusic-grid-renderer #items")].filter(vis);
  grids.slice(0, 2).forEach((g, i) => out.push("GRID" + i + " items=" + g.children.length + " first item w=" + Math.round(g.children[0].getBoundingClientRect().width) + "\n   " + chain(g, 5)));
  const car = [...document.querySelectorAll("ytmusic-carousel ul#items")].find(vis);
  if (car) out.push("CAROUSEL\n   " + chain(car, 3));
  return out.join("\n");
})()
