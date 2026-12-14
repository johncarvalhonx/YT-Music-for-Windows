// Synced lyrics (LRCLIB, https://lrclib.net) inside the "Lyrics" tab of the YouTube Music player.
// - Clicking "Lyrics" shows this panel in place of the tab content, even when YouTube disabled the
//   tab for having no lyrics. With synced lyrics: current line lit, automatic scrolling, click jumps to that part.
// - YouTube has lyrics and LRCLIB only plain lyrics: YouTube's stay (nothing changes).
// - Only fetches with the tab open (does not send every listened track to LRCLIB).
// Independent of the Liquid Glass theme (works with it off). No innerHTML (Trusted Types).
(() => {
  if (location.hostname !== "music.youtube.com") return;
  if (window.__ytmLyrCleanup) window.__ytmLyrCleanup();

  const API = "https://lrclib.net/api/";
  const LEAD = 0.25; // lights the line slightly early (feels more natural)
  const pt = () => (document.documentElement.lang || navigator.language || "en").toLowerCase().startsWith("pt");
  const T = () => pt()
    ? { search: "Procurando letra...", none: "Nenhuma letra encontrada para esta faixa.", instr: "Instrumental", err: "Não foi possível buscar a letra.", src: "Letra sincronizada · LRCLIB", srcPlain: "Letra (sem sincronia) · LRCLIB" }
    : { search: "Looking for lyrics...", none: "No lyrics found for this track.", instr: "Instrumental", err: "Couldn't fetch lyrics.", src: "Synced lyrics · LRCLIB", srcPlain: "Lyrics (not synced) · LRCLIB" };

  const CSS = `
    #ytm-lyr { display: none; position: relative; flex: 1 1 auto; min-height: 0; height: 100%; overflow-y: auto; overscroll-behavior: contain;
      padding: 28px 10px 45%; box-sizing: border-box; scrollbar-width: thin; scrollbar-color: rgba(255,255,255,.18) transparent;
      -webkit-mask-image: linear-gradient(transparent 0, #000 7%, #000 82%, transparent 100%); mask-image: linear-gradient(transparent 0, #000 7%, #000 82%, transparent 100%); }
    #side-panel.ytm-lyr-show > #tab-renderer { display: none !important; }
    #side-panel.ytm-lyr-show > #ytm-lyr { display: block; }
    .ytm-lyr-l { font: 700 26px/1.32 Inter, Roboto, system-ui, sans-serif; letter-spacing: -.01em; color: rgba(255,255,255,.3);
      padding: 7px 14px; margin: 2px 0; border-radius: 14px; cursor: pointer; transition: color .3s ease, background-color .2s; overflow-wrap: anywhere; }
    .ytm-lyr-l:hover { color: rgba(255,255,255,.62); background: rgba(255,255,255,.05); }
    .ytm-lyr-l.past { color: rgba(255,255,255,.46); }
    .ytm-lyr-l.cur { color: #fff; }
    .ytm-lyr-l.gap { font-size: 22px; }
    #ytm-lyr.plain .ytm-lyr-l { font-size: 19px; font-weight: 500; color: rgba(255,255,255,.86); cursor: default; padding: 3px 14px; }
    #ytm-lyr.plain .ytm-lyr-l:hover { background: none; }
    .ytm-lyr-msg { font: 500 16px/1.5 Inter, Roboto, system-ui, sans-serif; color: rgba(255,255,255,.6); padding: 48px 16px; text-align: center; }
    .ytm-lyr-src { font: 500 12px/1.4 Inter, Roboto, system-ui, sans-serif; color: rgba(255,255,255,.38); padding: 28px 14px 0; }
    /* "Lyrics" tab disabled by YouTube: stays clickable (the click is handled here) */
    ytmusic-player-page tp-yt-paper-tab[data-ytm-lyr][disabled] { pointer-events: auto !important; cursor: pointer; opacity: 1 !important; }
    ytmusic-player-page.ytm-lyr-forced tp-yt-paper-tab[data-ytm-lyr] { color: #fff !important; }
    ytmusic-player-page.ytm-lyr-forced tp-yt-paper-tabs #selectionBar { opacity: 0 !important; }
    /* Liquid Glass theme: the selection is a pill (.iron-selected); moves to "Lyrics" */
    html.ytlg ytmusic-player-page.ytm-lyr-forced tp-yt-paper-tab.iron-selected:not([data-ytm-lyr]) { background: none !important; box-shadow: none !important; color: var(--t2) !important; }
    html.ytlg ytmusic-player-page.ytm-lyr-forced tp-yt-paper-tab[data-ytm-lyr] { background: linear-gradient(180deg, rgba(255,255,255,.3), rgba(255,255,255,.1)) !important;
      box-shadow: inset 1px 1px 0 rgba(255,255,255,.55), inset -1px -1px 0 rgba(255,255,255,.15), 0 4px 12px -6px rgba(0,0,0,.6) !important; }`;

  const disposers = [];
  const on = (t, ev, fn, opt) => { t.addEventListener(ev, fn, opt); disposers.push(() => t.removeEventListener(ev, fn, opt)); };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const style = el("style"); style.id = "ytm-lyr-style"; style.textContent = CSS;
  const panel = el("div"); panel.id = "ytm-lyr";

  // ---------- search ----------
  const cache = new Map(); // "title|artist" -> Promise<{lines, plain, instrumental}>
  const clean = (s) => s
    .replace(/\s*[([][^)\]]*(official|video|audio|lyric|visuali[sz]er|remaster|live|feat\.?|ft\.|prod\.?|version|slowed|sped up|reverb)[^)\]]*[)\]]/gi, "")
    .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|live|radio edit|single version).*$/i, "")
    .trim();
  const firstArtist = (a) => a.split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?|\bwith\b)\s*/i)[0].trim();

  function parseLrc(txt) {
    const out = [];
    for (const raw of txt.split(/\r?\n/)) {
      const stamps = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
      if (!stamps.length) continue;
      const text = raw.replace(/\[[^\]]*\]/g, "").trim();
      for (const m of stamps) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(":", ".")), text });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  const toResult = (j) => j && {
    lines: j.syncedLyrics ? parseLrc(j.syncedLyrics) : null,
    plain: j.plainLyrics || null,
    instrumental: !!j.instrumental,
  };
  // 404/400 = not found (400 comes from a strange parameter); network error or 5xx retries once
  const getJson = async (path, params, retry = 1) => {
    try {
      const r = await fetch(API + path + "?" + new URLSearchParams(params));
      if (r.status === 404 || r.status === 400) return null;
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) {
      if (retry > 0) { await new Promise((ok) => setTimeout(ok, 1200)); return getJson(path, params, retry - 1); }
      throw e;
    }
  };

  async function lookup(title, artist, album, dur) {
    // 1) exact search (title, artist, album and duration match)
    const exact = await getJson("get", { track_name: title, artist_name: artist, album_name: album || "", duration: Math.round(dur) || 0 });
    if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) return toResult(exact);
    // 2) search with a cleaned title; synced only counts with a similar duration (otherwise the timing is wrong)
    const q1 = await getJson("search", { track_name: clean(title), artist_name: firstArtist(artist) }) || [];
    const q2 = q1.length ? [] : (await getJson("search", { q: clean(title) + " " + firstArtist(artist) }) || []);
    const list = [...q1, ...q2];
    const near = (x) => dur > 0 && Math.abs((x.duration || 0) - dur) <= 4;
    const pick = list.find((x) => x.syncedLyrics && near(x)) || list.find((x) => x.plainLyrics && near(x)) || list.find((x) => x.plainLyrics);
    if (!pick) return { lines: null, plain: null, instrumental: list.some((x) => x.instrumental) };
    const res = toResult(pick);
    if (!near(pick)) res.lines = null; // right lyrics, doubtful timing: shows without sync
    return res;
  }

  // ---------- state ----------
  let trackKey = "", data = null, status = "idle"; // idle | loading | done | error
  let forced = false;     // our tab "on" when YouTube disabled its own
  let curIdx = -2, userScrollUntil = 0, lineEls = [];
  // On track change the <video> still reports the PREVIOUS track's duration for a moment; with it the synced
  // lyrics were discarded ("different duration"). Records when the track changed and waits for it to settle.
  let seenKey = "", seenAt = 0;
  const curKey = () => { const m = navigator.mediaSession && navigator.mediaSession.metadata; return m && m.title ? m.title + "|" + m.artist : ""; };
  const noteKey = () => { const k = curKey(); if (k !== seenKey) { seenKey = k; seenAt = performance.now(); } };

  const page = () => document.querySelector("ytmusic-player-page");
  const sidePanel = () => document.querySelector("ytmusic-player-page #side-panel");
  const isOpen = () => !!document.querySelector("ytmusic-app-layout[player-page-open]");
  const video = () => document.querySelector("#movie_player video") || document.querySelector("video");
  const md = () => navigator.mediaSession && navigator.mediaSession.metadata;
  function lyricsTab() {
    const tabs = [...document.querySelectorAll("ytmusic-player-page tp-yt-paper-tab")];
    return tabs.find((t) => /lyric|letra|parole|songtext|testo/i.test(t.textContent)) || tabs[1] || null;
  }
  const ytDisabled = (tab) => !!tab && (tab.hasAttribute("disabled") || tab.getAttribute("aria-disabled") === "true");
  const ytLyricsSelected = (tab) => !!tab && !ytDisabled(tab) && (tab.classList.contains("iron-selected") || tab.getAttribute("aria-selected") === "true");

  // ---------- drawing ----------
  function render() {
    lineEls = []; curIdx = -2;
    panel.replaceChildren();
    panel.classList.remove("plain");
    const t = T();
    if (status === "loading") return panel.append(el("div", "ytm-lyr-msg", t.search));
    if (status === "error") return panel.append(el("div", "ytm-lyr-msg", t.err));
    if (!data) return;
    if (data.lines && data.lines.length) {
      for (const ln of data.lines) {
        const d = el("div", "ytm-lyr-l" + (ln.text ? "" : " gap"), ln.text || "♪");
        d.dataset.t = ln.t;
        lineEls.push(d);
        panel.append(d);
      }
      panel.append(el("div", "ytm-lyr-src", t.src));
      tick(true);
    } else if (data.plain) {
      panel.classList.add("plain");
      for (const s of data.plain.split(/\r?\n/)) panel.append(el("div", "ytm-lyr-l", s || " "));
      panel.append(el("div", "ytm-lyr-src", t.srcPlain));
      panel.scrollTop = 0;
    } else {
      panel.append(el("div", "ytm-lyr-msg", data.instrumental ? t.instr : t.none));
    }
  }

  // current line: only touches the DOM when the line changes
  function tick(force) {
    if (!lineEls.length || !panel.isConnected || panel.offsetParent === null) return;
    const v = video();
    if (!v) return;
    const pos = v.currentTime + LEAD, lines = data.lines;
    let i = -1;
    for (let k = 0; k < lines.length && lines[k].t <= pos; k++) i = k;
    if (i === curIdx && !force) return;
    curIdx = i;
    lineEls.forEach((d, k) => { d.classList.toggle("cur", k === i); d.classList.toggle("past", k < i); });
    if (performance.now() < userScrollUntil) return;
    const target = lineEls[Math.max(i, 0)];
    panel.scrollTo({ top: target.offsetTop - panel.clientHeight * 0.36, behavior: force ? "auto" : "smooth" });
  }

  async function load(m, dur) {
    const key = m.title + "|" + m.artist;
    if (!cache.has(key)) cache.set(key, lookup(m.title, m.artist, m.album, dur));
    status = "loading"; data = null; render();
    try {
      const res = await cache.get(key);
      if (key !== trackKey) return; // the track changed in the middle
      data = res; status = "done";
    } catch (e) {
      cache.delete(key); // retries next time
      if (key !== trackKey) return;
      status = "error";
    }
    render();
    update();
  }

  // decides whether our panel appears
  function update() {
    const sp = sidePanel(), tab = lyricsTab(), pg = page();
    if (!sp) return;
    if (panel.parentElement !== sp) sp.append(panel);
    if (tab && !tab.hasAttribute("data-ytm-lyr")) tab.setAttribute("data-ytm-lyr", "");
    if (forced && tab && !ytDisabled(tab)) forced = false; // YouTube has lyrics now: its tab takes over
    const want = isOpen() && (forced || ytLyricsSelected(tab));
    // our panel: whenever "forced"; on YouTube's tab, only when ours is synced
    const show = want && (forced || !!(data && data.lines && data.lines.length));
    sp.classList.toggle("ytm-lyr-show", show);
    if (pg) pg.classList.toggle("ytm-lyr-forced", forced && isOpen());
    noteKey();
    const m = md(), key = curKey(), v = video();
    if (want && key && key !== trackKey) {
      const settled = performance.now() - seenAt > 1500 && v && v.readyState >= 1 && isFinite(v.duration);
      if (settled) {
        trackKey = key;
        load(m, v.duration);
      } else if (status !== "loading" || data) {
        status = "loading"; data = null; render(); // "Searching lyrics..." while the track settles
      }
    }
  }

  // ---------- events ----------
  function onClick(e) {
    const t = e.target;
    if (!t || !t.closest) return;
    const lineEl = t.closest(".ytm-lyr-l");
    if (lineEl && lineEl.dataset.t && panel.contains(lineEl)) {
      const s = parseFloat(lineEl.dataset.t);
      if (window.__ytmCtl) window.__ytmCtl("seek", s); else if (video()) video().currentTime = s;
      userScrollUntil = 0;
      return;
    }
    const tab = t.closest("ytmusic-player-page tp-yt-paper-tab");
    if (!tab) return;
    if (tab === lyricsTab() && ytDisabled(tab)) {
      e.preventDefault(); e.stopPropagation();
      forced = true;
    } else {
      forced = false;
    }
    setTimeout(update, 0); setTimeout(update, 300);
  }

  // the script runs before the HTML exists (documentElement may be null): attach when possible
  const addStyle = () => { const r = document.head || document.documentElement; if (r && !style.isConnected) r.append(style); };
  addStyle();
  on(document, "click", onClick, true);
  on(document, "timeupdate", () => tick(false), true);
  on(document, "seeked", () => { userScrollUntil = 0; tick(true); }, true);
  // manual scroll: pauses automatic scrolling for 4 s
  for (const ev of ["wheel", "touchmove"]) on(panel, ev, () => { userScrollUntil = performance.now() + 4000; }, { passive: true });
  const iv = setInterval(() => {
    addStyle();
    noteKey(); // cheap: only compares the title
    if (isOpen() || forced) update();
  }, 500);

  window.__ytmLyrCleanup = () => {
    disposers.splice(0).forEach((f) => f());
    clearInterval(iv);
    style.remove(); panel.remove();
    const sp = sidePanel(); if (sp) sp.classList.remove("ytm-lyr-show");
    const pg = page(); if (pg) pg.classList.remove("ytm-lyr-forced");
    window.__ytmLyrCleanup = null;
  };
})();
