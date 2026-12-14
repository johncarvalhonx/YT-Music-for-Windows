// navigates Home -> Explore -> Library -> Home and records long frames (LoAF) with script attribution
new Promise((resolve) => {
  const frames = [];
  const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) frames.push(e); });
  po.observe({ type: "long-animation-frame", buffered: false });
  const go = (id) => {
    const b = document.querySelector(`#ytlg-top .ytlg-nav-i[data-id=${id}]`);
    if (b) b.click();
    else document.querySelector("ytmusic-guide-renderer").dispatchEvent(new CustomEvent("yt-navigate", { bubbles: true, composed: true, detail: { endpoint: { browseEndpoint: { browseId: id } } } }));
  };
  const seq = ["FEmusic_explore", "FEmusic_library_landing", "FEmusic_home"];
  let k = 0;
  const t0 = performance.now();
  const next = () => {
    if (k < seq.length) { go(seq[k++]); setTimeout(next, 2500); return; }
    po.disconnect();
    const total = frames.reduce((a, f) => a + f.duration, 0);
    const blocking = frames.reduce((a, f) => a + (f.blockingDuration || 0), 0);
    const bySrc = {};
    for (const f of frames) for (const s of f.scripts || []) {
      const key = (s.sourceURL ? s.sourceURL.split("/").pop().slice(0, 30) : "(injetado/anon)") + " " + (s.sourceFunctionName || s.invoker || "").slice(0, 40);
      bySrc[key] = (bySrc[key] || 0) + s.duration;
    }
    const top = Object.entries(bySrc).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k2, v]) => `   ${v.toFixed(0)}ms ${k2}`).join("\n");
    resolve(`quadros longos: ${frames.length} | soma ${total.toFixed(0)}ms | bloqueio ${blocking.toFixed(0)}ms | pior ${Math.max(0, ...frames.map((f) => f.duration)).toFixed(0)}ms\n${top}`);
  };
  next();
})
