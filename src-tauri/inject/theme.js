// Liquid Glass for YouTube Music: builds the sidebar, the top bar and the hero from the mockup
// and wires each control to the original YouTube elements (which keep doing the work).
// The CSS arrives in window.__YTLG_CSS. YouTube enforces Trusted Types, so no innerHTML.
(() => {
  // the same window opens the Google login: the theme only applies on YouTube Music
  if (location.hostname !== "music.youtube.com") return;
  if (window.__ytlgCleanup) window.__ytlgCleanup();

  // ---------- bridge to the app (main.rs): tray, media keys, taskbar, track toast ----------
  // Runs with the theme on or off. Reads the track from navigator.mediaSession (YouTube fills it in) and from the <video>;
  // sends to the app at most once per second, and only when something changes (paused and unchanged = nothing).
  if (!window.__ytmBridge) {
    window.__ytmBridge = true;
    const pbBtn = (sel) => document.querySelector("ytmusic-player-bar " + sel);
    const video = () => document.querySelector("#movie_player video") || document.querySelector("video");
    // commands coming from the app (tray, media keys, Windows volume panel)
    // Uses the YouTube player API (#movie_player): the <video> looks "paused" while the track loads,
    // and a "pause" right after "next" was ignored. getPlayerState: 1 playing, 3 loading.
    window.__ytmCtl = (cmd, arg) => {
      const mp = document.querySelector("#movie_player");
      const click = (sel) => { const b = pbBtn(sel); if (b) b.click(); };
      const api = mp && typeof mp.getPlayerState === "function";
      const active = api ? [1, 3].includes(mp.getPlayerState()) : !!(video() && !video().paused);
      const play = () => (api ? mp.playVideo() : click("#play-pause-button"));
      const pause = () => (api ? mp.pauseVideo() : click("#play-pause-button"));
      if (cmd === "toggle") active ? pause() : play();
      else if (cmd === "play") { if (!active) play(); }
      else if (cmd === "pause") { if (active) pause(); }
      else if (cmd === "next") click(".next-button");
      else if (cmd === "prev") click(".previous-button");
      else if (cmd === "seek" && isFinite(arg)) { if (api) mp.seekTo(arg, true); else if (video()) video().currentTime = arg; }
    };
    let lastKey = "", lastPos = -1;
    const read = () => {
      const v = video();
      const md = navigator.mediaSession && navigator.mediaSession.metadata;
      if (!v || !md || !md.title) return { title: "", artist: "", album: "", art: "", playing: false, pos: 0, dur: 0 };
      const art = [...(md.artwork || [])].sort((a, b) => (parseInt(b.sizes) || 0) - (parseInt(a.sizes) || 0))[0];
      return {
        title: md.title || "", artist: md.artist || "", album: md.album || "",
        art: (art && art.src) || "", playing: !v.paused && !v.ended,
        pos: v.currentTime || 0, dur: isFinite(v.duration) ? v.duration : 0,
      };
    };
    const send = () => {
      const inv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
      if (!inv) return;
      const s = read();
      const key = [s.title, s.artist, s.art, s.playing, Math.round(s.dur)].join("|");
      const pos = Math.floor(s.pos);
      if (key === lastKey && pos === lastPos) return; // paused and still: nothing; playing or seeked: send
      lastKey = key; lastPos = pos;
      inv("ytm_state", { s }).catch(() => {});
      if (s.art && s.art !== lastArt) { lastArt = s.art; sendArt(inv, s.art); }
    };
    // cover for the Windows toast: 256 px square PNG (the toast of an unpackaged app cannot open web images).
    // Videos: uses hq720 (no black bars) and crops the center; if it does not exist, the original.
    let lastArt = "";
    const sendArt = (inv, url) => {
      const yt = url.match(/^(https:\/\/i\.ytimg\.com\/vi\/[^/]+)\//);
      const srcs = yt ? [yt[1] + "/hq720.jpg", url] : [url.replace(/=w\d+-h\d+[^&]*$/, "=w256-h256-l90-rj").replace(/=s\d+[^&]*$/, "=s256"), url];
      const tryLoad = (i) => {
        if (i >= srcs.length) return;
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            const side = Math.min(img.naturalWidth, img.naturalHeight), c = document.createElement("canvas");
            c.width = c.height = 256;
            c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, 256, 256);
            c.toBlob((b) => b && b.arrayBuffer().then((buf) => {
              if (url === lastArt) inv("ytm_art", { url, data: Array.from(new Uint8Array(buf)) }).catch(() => {});
            }), "image/png");
          } catch (e) { tryLoad(i + 1); }
        };
        img.onerror = () => tryLoad(i + 1);
        img.src = srcs[i];
      };
      tryLoad(0);
    };
    setInterval(send, 1000);
    // play/pause/track change respond immediately (media events do not bubble: capture on document)
    for (const ev of ["play", "pause", "loadedmetadata", "seeked"]) document.addEventListener(ev, () => setTimeout(send, 50), true);
  }

  // The whole theme lives in main(): it can be turned off (__ytlgCleanup) and back on (main) without reloading.
  // The account menu hook (end of file) always runs, on or off, to give the button back.
  const main = () => {
  if (window.__ytlgCleanup) window.__ytlgCleanup();
  const CSS = window.__YTLG_CSS || "";
  const REAL = !!window.__YTLG_REAL;
  const disposers = [];
  let alive = true;
  const on = (t, ev, fn, opt) => { t.addEventListener(ev, fn, opt); disposers.push(() => t.removeEventListener(ev, fn, opt)); };
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // ---------- texts ----------
  const TXT = {
    pt: { home: "Início", explore: "Explorar", library: "Biblioteca", liked: "Músicas curtidas", likedSub: "Sua coleção", playlists: "Playlists", artists: "Artistas", albums: "Álbuns", recent: "Recentes", profile: "Ver perfil", play: "Tocar", shuffle: "Aleatório", open: "Abrir", back: "Voltar", fwd: "Avançar", rail: "Recolher barra lateral", settings: "Configurações", you: "Você", loading: "Carregando...", empty: "Nada por aqui ainda" },
    en: { home: "Home", explore: "Explore", library: "Library", liked: "Liked Music", likedSub: "Your collection", playlists: "Playlists", artists: "Artists", albums: "Albums", recent: "Recent", profile: "View profile", play: "Play", shuffle: "Shuffle", open: "Open", back: "Back", fwd: "Forward", rail: "Collapse sidebar", settings: "Settings", you: "You", loading: "Loading...", empty: "Nothing here yet" },
  };
  const L = () => ((document.documentElement.lang || navigator.language || "en").toLowerCase().startsWith("pt") ? TXT.pt : TXT.en);

  // ---------- DOM without innerHTML ----------
  const SVGNS = "http://www.w3.org/2000/svg";
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
    return el;
  }
  // icons: list of [tag, attributes]
  const ICONS = {
    home: [["path", { d: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" }]],
    explore: [["circle", { cx: 12, cy: 12, r: 9 }], ["path", { d: "m15.5 8.5-2 5-5 2 2-5z" }]],
    library: [["path", { d: "M5 4v16M10 4v16" }], ["path", { d: "m14.5 4.5 5 15" }]],
    left: [["path", { d: "m15 18-6-6 6-6" }]],
    right: [["path", { d: "m9 18 6-6-6-6" }]],
    panel: [["rect", { x: 3, y: 4, width: 18, height: 16, rx: 3 }], ["path", { d: "M9 4v16" }]],
    heart: [["path", { d: "M12 20s-7.5-4.6-9.2-9.1C1.7 7.8 3.6 4.5 7 4.5c2 0 3.4 1.1 5 3 1.6-1.9 3-3 5-3 3.4 0 5.3 3.3 4.2 6.4C19.5 15.4 12 20 12 20z", fill: "currentColor", stroke: "none" }]],
    play: [["path", { d: "M7 4.8v14.4a1 1 0 0 0 1.5.86l12-7.2a1 1 0 0 0 0-1.72l-12-7.2A1 1 0 0 0 7 4.8z", fill: "currentColor", stroke: "none" }]],
    shuffle: [["path", { d: "M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" }]],
    list: [["path", { d: "M4 7h16M4 12h16M4 17h10" }]],
    gear: [["circle", { cx: 12, cy: 12, r: 3 }], ["path", { d: "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" }]],
  };
  function icon(name, size = 20) {
    const s = document.createElementNS(SVGNS, "svg");
    for (const [k, v] of Object.entries({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
    for (const [tag, at] of ICONS[name]) {
      const p = document.createElementNS(SVGNS, tag);
      for (const [k, v] of Object.entries(at)) p.setAttribute(k, v);
      s.append(p);
    }
    return s;
  }
  function logoSvg() {
    const s = document.createElementNS(SVGNS, "svg");
    for (const [k, v] of Object.entries({ width: 22, height: 22, viewBox: "0 0 24 24", fill: "#fff", "aria-hidden": "true" })) s.setAttribute(k, v);
    [[4, 7, 10], [9, 3, 18], [14, 6, 12], [19, 9, 6]].forEach(([x, y, hh]) => {
      const r = document.createElementNS(SVGNS, "rect");
      for (const [k, v] of Object.entries({ class: "lb", x: x - 1.5, y, width: 3, height: hh, rx: 1.5 })) r.setAttribute(k, v);
      s.append(r);
    });
    return s;
  }

  // cover generated from the title (mockup palettes)
  const PALS = [["#f472b6", "#60a5fa", "#1b1030"], ["#34d399", "#a78bfa", "#0b1a1f"], ["#fbbf24", "#f43f5e", "#24100a"], ["#22d3ee", "#818cf8", "#0a1530"], ["#fb923c", "#fde68a", "#2a1406"], ["#c084fc", "#f9a8d4", "#1d0f2e"], ["#a3e635", "#38bdf8", "#0c1a10"], ["#f87171", "#fcd34d", "#200a0a"], ["#5eead4", "#fda4af", "#10222a"], ["#93c5fd", "#e9d5ff", "#111827"], ["#fde047", "#4ade80", "#18200a"], ["#e879f9", "#22d3ee", "#140a24"]];
  const hash = (s) => { let x = 2166136261; for (const c of String(s)) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return x >>> 0; };
  // large thumbnail; for YouTube videos uses hq720 (no black bars) with a cropped hqdefault as fallback
  function thumbBg(src) {
    src = src || "";
    const m = src.match(/^(https:\/\/i\.ytimg\.com\/vi\/[^/]+)\//);
    if (m) return { backgroundImage: `url("${m[1]}/hq720.jpg"), url("${m[1]}/hqdefault.jpg")`, backgroundSize: "cover, auto 134%", backgroundPosition: "center, center" };
    return { backgroundImage: `url("${src.replace(/=w\d+-h\d+[^&]*$/, "=w544-h544-l90-rj").replace(/=s\d+[^&]*$/, "=s544")}")`, backgroundSize: "cover", backgroundPosition: "center" };
  }
  function cover(seed, img, round) {
    const el = h("span", { class: "ytlg-cv" + (round ? " round" : "") });
    if (img) { el.classList.add("img"); Object.assign(el.style, thumbBg(img)); return el; }
    const n = hash(seed), p = PALS[n % PALS.length];
    el.classList.add("v" + ((n >> 4) % 4));
    el.style.background = `radial-gradient(120% 90% at 20% 15%, ${p[0]} 0%, transparent 55%), radial-gradient(110% 100% at 85% 90%, ${p[1]} 0%, transparent 60%), ${p[2]}`;
    return el;
  }

  // ---------- YouTube internal navigation ----------
  function navigate(endpoint) {
    if (!endpoint) return;
    const target = $("ytmusic-guide-renderer") || $("ytmusic-app");
    target.dispatchEvent(new CustomEvent("yt-navigate", { bubbles: true, composed: true, detail: { endpoint } }));
  }
  const runs = (t) => (t && (t.simpleText || (t.runs || []).map((r) => r.text).join(""))) || "";
  function guideItems() {
    return $$("ytmusic-guide-renderer ytmusic-guide-entry-renderer").map((el) => {
      const d = el.data || {};
      const be = d.navigationEndpoint && d.navigationEndpoint.browseEndpoint;
      const play = d.mouseOverButton && d.mouseOverButton.musicPlayButtonRenderer && d.mouseOverButton.musicPlayButtonRenderer.playNavigationEndpoint;
      return { el, data: d, id: be ? be.browseId : "", title: runs(d.formattedTitle) || ($(".title", el) || {}).textContent || "", sub: runs(d.formattedSubtitle) || ($(".subtitle", el) || {}).textContent || "", nav: d.navigationEndpoint, play };
    });
  }
  const findEntry = (id) => guideItems().find((g) => g.id === id);
  function goBrowse(id) {
    const g = findEntry(id);
    if (g && g.nav) navigate(g.nav);
    else navigate({ browseEndpoint: { browseId: id } });
  }
  function currentKey() {
    const p = location.pathname, q = new URLSearchParams(location.search);
    if (p === "/" || p === "") return "FEmusic_home";
    if (p.startsWith("/explore")) return "FEmusic_explore";
    if (p.startsWith("/library/artists")) return "FEmusic_library_corpus_track_artists";
    if (p.startsWith("/library/albums")) return "FEmusic_liked_albums";
    if (p.startsWith("/library")) return "FEmusic_library_landing";
    if (p.startsWith("/playlist") && q.get("list")) return "VL" + q.get("list");
    if (p.startsWith("/browse/")) return p.slice(8);
    return "";
  }

  // ---------- assembly ----------
  let root, sb, top, hero, amb, cursor, segIdx = 0, lastSig = "", heroIdx = 0, heroTimer = 0, heroSig = "";
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };

  function mountLayers() {
    amb = h("div", { id: "ytlg-amb", "aria-hidden": "true" });
    cursor = h("div", { id: "ytlg-cursor", "aria-hidden": "true" });
    document.body.prepend(amb);
    document.body.append(cursor);
  }

  function mountChrome() {
    const t = L();
    root = h("div", { id: "ytlg-root" });

    // sidebar
    const liked = h("div", { class: "ytlg-liked" },
      h("button", { class: "ytlg-liked-hit", title: t.liked, onclick: () => goBrowse("VLLM") },
        h("span", { class: "ytlg-liked-ic" }, icon("heart", 22)),
        h("span", { class: "ytlg-liked-t ytlg-fade" }, h("b", { class: "ytlg-trunc", text: t.liked }), h("small", { class: "ytlg-trunc", text: t.likedSub }))),
      h("button", { class: "ytlg-liked-play ytlg-fade", "aria-label": t.play, onclick: () => { const g = findEntry("VLLM"); navigate((g && g.play) || { watchPlaylistEndpoint: { playlistId: "LM" } }); } }, icon("play", 18)));
    const segInd = h("span", { class: "ytlg-seg-ind" });
    const segBtns = [t.playlists, t.artists, t.albums].map((label, i) => h("button", { class: "ytlg-seg-b", "data-i": i, onclick: () => setSeg(i, true) }, label));
    sb = h("aside", { id: "ytlg-sb", class: "ytlg-lg panel" },
      // original YouTube Music logo (the same image as the site header)
      h("div", { class: "ytlg-sb-head" },
        h("button", { class: "ytlg-ytlogo", title: "YouTube Music", onclick: () => goBrowse("FEmusic_home") }, h("img", { alt: "YouTube Music", src: ytLogo() }), h("span", { class: "ytlg-by ytlg-fade" }, h("i", { text: "by" }), h("b", { text: "Jaumnx" }))),
        h("button", { class: "ytlg-icon-b ytlg-sb-toggle", title: t.rail, onclick: toggleRail }, icon("panel", 18))),
      liked,
      h("div", { class: "ytlg-seg ytlg-fade" }, segInd, ...segBtns),
      h("div", { class: "ytlg-sb-cap ytlg-fade" }, h("span", { class: "cap-l", text: t.playlists }), h("span", { text: t.recent })),
      h("div", { class: "ytlg-sb-l" }, capsule("ytlg-sb-ind off", true)),
      h("div", { class: "ytlg-sb-foot" },
        h("button", { class: "ytlg-sb-me", onclick: openAccount },
          h("span", { class: "ytlg-avatar" }),
          h("span", { class: "ytlg-sb-me-t ytlg-fade" }, h("b", { class: "ytlg-trunc me-name", text: t.you }), h("small", { text: t.profile }))),
        h("button", { class: "ytlg-icon-b ytlg-fade", title: t.settings, onclick: openAccount }, icon("gear", 18))));

    // top bar
    const navItems = [["FEmusic_home", "home", t.home], ["FEmusic_explore", "explore", t.explore], ["FEmusic_library_landing", "library", t.library]]
      .map(([id, ic, label]) => h("button", { class: "ytlg-nav-i", "data-id": id, onclick: () => { optimistic(id); goBrowse(id); } }, icon(ic, 18), label));
    top = h("div", { id: "ytlg-top" },
      h("div", { class: "ytlg-hist" },
        h("button", { class: "ytlg-icon-b ytlg-lg btnc", "aria-label": t.back, onclick: () => history.back() }, icon("left", 20)),
        h("button", { class: "ytlg-icon-b ytlg-lg btnc", "aria-label": t.fwd, onclick: () => history.forward() }, icon("right", 20))),
      h("nav", { class: "ytlg-nav ytlg-lg" }, h("span", { class: "ytlg-ind off" }), ...navItems),
      // reserves space for YouTube's search/avatar, so the central pill never ends up under them
      h("div", { class: "ytlg-top-r" }));

    root.append(sb, top);
    if (REAL) mountWindowChrome(t);
    document.body.append(root);
    if (store.get("ytlg-rail") === "1") document.documentElement.classList.add("ytlg-rail");
    requestAnimationFrame(() => setSeg(segIdx, false));
  }

  // ---------- Real Glass: window without the Windows bar ----------
  // macOS-style buttons at the top of the sidebar and an invisible strip at the top of the window for dragging
  // (double click maximizes). The commands go to the app (ytm_win, in main.rs).
  function winCmd(a) {
    const inv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
    if (inv) inv("ytm_win", { a }).catch(() => {});
  }
  let lastDown = 0;
  function onDragDown(e) {
    if (e.button !== 0 || (e.target.closest && e.target.closest(DRAG_SKIP))) return;
    // the same click goes through the document listener and the strip's: count it only once
    if (e.__ytlgDrag) return;
    e.__ytlgDrag = true;
    e.preventDefault();
    const now = Date.now();
    if (now - lastDown < 380) { lastDown = 0; winCmd("max"); return; }
    lastDown = now;
    startDrag();
  }
  // Custom drag (without the Windows move loop, which made WebView2 draw the window wrongly until release):
  // on every frame with movement the page tells the app, which reads the real cursor and repositions the window (main.rs).
  // With the button pressed the browser keeps sending mousemove even if the cursor leaves the window.
  function startDrag() {
    winCmd("drag_start");
    let queued = false;
    const move = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; winCmd("drag_move"); });
    };
    const end = () => {
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", end, true);
      window.removeEventListener("blur", end);
      winCmd("drag_end");
    };
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", end, true);
    window.addEventListener("blur", end);
  }
  const DRAG_SKIP = "button, a, input, [role='button'], [role='tab'], yt-icon-button, tp-yt-paper-icon-button, ytmusic-search-box, ytmusic-settings-button, .ytlg-nav, .ytlg-avatar, tp-yt-paper-dialog, tp-yt-iron-dropdown";
  // any empty spot at the top of the window drags (YouTube's top bar and ours sit above the strip)
  function onTopDown(e) {
    if (e.clientY > 76 || e.button !== 0 || !e.target.closest || e.target.closest(DRAG_SKIP) || e.target.closest("#ytlg-sb")) return;
    onDragDown(e);
  }
  function mountWindowChrome(t) {
    document.addEventListener("mousedown", onTopDown, true);
    disposers.push(() => document.removeEventListener("mousedown", onTopDown, true));
    const pt = t === TXT.pt;
    const lights = h("div", { class: "ytlg-tl" },
      h("button", { class: "ytlg-tl-b c", "aria-label": pt ? "Fechar" : "Close", onclick: () => winCmd("close") }),
      h("button", { class: "ytlg-tl-b m", "aria-label": pt ? "Minimizar" : "Minimize", onclick: () => winCmd("min") }),
      h("button", { class: "ytlg-tl-b x", "aria-label": pt ? "Maximizar" : "Maximize", onclick: () => winCmd("max") }));
    lights.addEventListener("mousedown", onDragDown);
    sb.prepend(lights);
    dragStrip = h("div", { id: "ytlg-drag", "aria-hidden": "true" });
    dragStrip.addEventListener("mousedown", onDragDown);
    root.append(dragStrip);
  }
  // the drag strip goes up to the left edge of the search (measured with the search closed; when open, the CSS adds the expansion)
  let dragStrip = null;
  function placeDrag() {
    if (!dragStrip) return;
    const sbx = $("ytmusic-search-box");
    if (!sbx || sbx.hasAttribute("opened") || sbx.matches(":focus-within")) return;
    const r = sbx.getBoundingClientRect();
    if (r.width > 0) document.documentElement.style.setProperty("--ytlg-drag-r", Math.max(0, Math.round(window.innerWidth - r.left + 8)) + "px");
  }

  const LOGO_FALLBACK = "https://music.youtube.com/img/on_platform_logo_dark.svg";
  const ytLogo = () => (($("ytmusic-logo img.logo") || {}).src || LOGO_FALLBACK);

  // ---------- real playlist covers (YouTube's sidebar has no images) ----------
  // Requests the library's playlist list from the same internal API the site uses, with the user's own session.
  let covers = {};
  try { covers = JSON.parse(store.get("ytlg-covers") || "{}"); } catch (e) { covers = {}; }
  let coversFetched = false, coversFails = 0, coversNext = 0;
  // failed (no network, 401 before login): retries with growing delay (15 s, 30 s... up to 5 min)
  const retryCovers = () => { coversFetched = false; coversNext = Date.now() + Math.min(300000, 15000 * 2 ** coversFails++); };
  async function fetchCovers() {
    if (coversFetched || Date.now() < coversNext) return;
    coversFetched = true;
    try {
      const cfg = window.ytcfg;
      if (!cfg || !cfg.get) { coversFetched = false; return; }
      const key = cfg.get("INNERTUBE_API_KEY"), ctx = cfg.get("INNERTUBE_CONTEXT");
      if (!ctx) { coversFetched = false; return; }
      const headers = { "Content-Type": "application/json", "X-Origin": location.origin, "X-Goog-AuthUser": String(cfg.get("SESSION_INDEX") || 0) };
      const m = document.cookie.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/);
      if (m) {
        const ts = Math.floor(Date.now() / 1000);
        const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${ts} ${m[1]} ${location.origin}`));
        headers.Authorization = `SAPISIDHASH ${ts}_${[...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
      }
      const res = await fetch(`/youtubei/v1/browse?${key ? "key=" + key + "&" : ""}prettyPrint=false`, { method: "POST", credentials: "include", headers, body: JSON.stringify({ context: ctx, browseId: "FEmusic_liked_playlists" }) });
      if (!res.ok) { retryCovers(); return; }
      const found = {};
      (function walk(o) {
        if (!o || typeof o !== "object") return;
        const r = o.musicTwoRowItemRenderer;
        if (r) {
          const id = r.navigationEndpoint && r.navigationEndpoint.browseEndpoint && r.navigationEndpoint.browseEndpoint.browseId;
          const th = r.thumbnailRenderer && r.thumbnailRenderer.musicThumbnailRenderer && r.thumbnailRenderer.musicThumbnailRenderer.thumbnail && r.thumbnailRenderer.musicThumbnailRenderer.thumbnail.thumbnails;
          if (id && th && th.length) found[id] = th[th.length - 1].url;
        }
        for (const k in o) walk(o[k]);
      })(await res.json());
      if (Object.keys(found).length) {
        covers = { ...covers, ...found };
        store.set("ytlg-covers", JSON.stringify(covers));
        lastSig = "";
        queue();
      }
    } catch (e) { retryCovers(); /* no covers for now: the generated ones stay */ }
  }

  function toggleRail() {
    const r = document.documentElement.classList.toggle("ytlg-rail");
    store.set("ytlg-rail", r ? "1" : "0");
    setTimeout(placeIndicators, 900);
  }
  function openAccount() {
    const b = $("ytmusic-settings-button yt-icon-button #button") || $("ytmusic-settings-button button");
    if (b) b.click();
  }

  // sidebar tabs: Playlists shows the guide's playlists; Artists and Albums open the library
  const LIB_IDS = [null, "FEmusic_library_corpus_track_artists", "FEmusic_liked_albums"];
  const libCache = { 1: [], 2: [] };
  const libEmptySince = { 1: 0, 2: 0 }, libEmpty = { 1: false, 2: false };
  function setSeg(i, navigateToo) {
    segIdx = i;
    if (!sb) return;
    $(".ytlg-seg-ind", sb).style.transform = `translateX(${i * 100}%)`;
    $$(".ytlg-seg-b", sb).forEach((b, j) => b.classList.toggle("on", j === i));
    $(".cap-l", sb).textContent = [L().playlists, L().artists, L().albums][i];
    if (navigateToo && LIB_IDS[i]) goBrowse(LIB_IDS[i]);
    lastSig = "";
    renderList();
  }
  function scrapeLibrary() {
    const k = currentKey();
    const i = LIB_IDS.indexOf(k);
    if (i < 1) return;
    const items = $$("ytmusic-browse-response:not([hidden]) ytmusic-two-row-item-renderer, ytmusic-browse-response:not([hidden]) ytmusic-responsive-list-item-renderer").map((el) => {
      const d = el.data || {};
      const title = runs(d.title) || (($(".title", el) || {}).textContent || "").trim();
      const sub = ($(".subtitle", el) || $(".secondary-flex-columns", el) || {}).textContent || "";
      // images load on demand: only a real URL counts (not the data: placeholder)
      const raw = ($("img", el) || {}).src || "";
      const img = raw.startsWith("http") ? raw : "";
      const nav = d.navigationEndpoint;
      return { title, sub: sub.replace(/\s+/g, " ").trim(), img, nav, id: nav && nav.browseEndpoint ? nav.browseEndpoint.browseId : "" };
    }).filter((x) => x.title && x.nav);
    if (items.length) { libCache[i] = items; libEmptySince[i] = 0; libEmpty[i] = false; return; }
    // page open but no items for 4 s: the library is empty (or became empty); avoids "Loading..." forever
    if (!libEmptySince[i]) libEmptySince[i] = performance.now();
    else if (performance.now() - libEmptySince[i] > 4000 && !libEmpty[i]) { libEmpty[i] = true; libCache[i] = []; lastSig = ""; }
  }

  function renderList() {
    if (!sb) return;
    const list = $(".ytlg-sb-l", sb);
    let items;
    if (segIdx === 0) {
      items = guideItems().filter((g) => g.id.startsWith("VL") && g.id !== "VLLM").map((g) => ({ ...g, img: covers[g.id] || "" }));
    } else {
      items = libCache[segIdx].length ? libCache[segIdx] : [];
    }
    const sig = segIdx + "|" + items.map((x) => x.id + x.title + (x.img || "")).join(",");
    if (sig !== lastSig) {
      lastSig = sig;
      $$(".ytlg-sb-row, .ytlg-sb-empty", list).forEach((n) => n.remove());
      if (!items.length) list.append(h("p", { class: "ytlg-sb-empty", style: { margin: "8px", fontSize: "13px", color: "var(--t3)" }, text: segIdx ? (libEmpty[segIdx] ? L().empty : L().loading) : "" }));
      items.forEach((it) => {
        const row = h("div", { class: "ytlg-sb-row", "data-id": it.id },
          h("button", { class: "ytlg-sb-i", title: it.title, onpointerdown: (e) => { if (e.button === 0) openRow(it, e.currentTarget); }, onclick: (e) => openRow(it, e.currentTarget) },
            cover(it.title, it.img || "", segIdx === 1),
            h("span", { class: "ytlg-sb-t ytlg-fade" }, h("b", { class: "ytlg-trunc", text: it.title }), h("small", { class: "ytlg-trunc", text: it.sub }))));
        if (it.play) row.append(h("button", { class: "ytlg-sb-play ytlg-lg btnc", "aria-label": L().play, onclick: () => navigate(it.play) }, icon("play", 16)));
        list.append(row);
      });
      // user name: the most common owner of their playlists
      if (segIdx === 0) {
        const counts = {};
        items.forEach((x) => { if (x.sub) counts[x.sub] = (counts[x.sub] || 0) + 1; });
        const name = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
        if (name && name[1] > 1) $(".me-name", sb).textContent = name[0];
      }
    }
    const pk = activeKey() + "|" + lastSig.length + "|" + location.pathname + "|" + (($("ytmusic-settings-button img") || {}).src || "");
    if (pk !== lastPlaced) { lastPlaced = pk; placeIndicators(); }
  }
  let lastPlaced = "";

  // Click responds immediately: the highlight moves to the destination before YouTube finishes loading
  // the page (the URL only changes later). Lasts up to 4 s or until the URL catches up.
  let pendingKey = "", pendingUntil = 0;
  // navigates only after the next frame: the swap animation is already on the compositor before YouTube's heavy work
  const afterFrame = (f) => requestAnimationFrame(() => setTimeout(f, 0));
  // opens the playlist right on button "press" (the request to YouTube goes out ~90 ms earlier than on "release");
  // the click that follows is ignored, and the keyboard (Enter/space) keeps opening through click
  function openRow(it, btn) {
    if (btn.__opened && performance.now() - btn.__opened < 800) return;
    btn.__opened = performance.now();
    optimistic(it.id);
    afterFrame(() => (it.nav ? navigate(it.nav) : goBrowse(it.id)));
  }
  function optimistic(id) { pendingKey = id; pendingUntil = performance.now() + 4000; placeIndicators(); }
  function activeKey() {
    const real = currentKey();
    if (pendingKey && performance.now() < pendingUntil && real !== pendingKey) return pendingKey;
    pendingKey = "";
    return real;
  }

  // ---------- playlist highlight: the water gathers into a drop and fills the next one ----------
  // Only Web Animations on transform/opacity: the browser runs this on the compositor, so the animation stays
  // smooth even with YouTube busy on the main thread assembling the playlist page.
  function capsule(cls, ring, glass) {
    return h("span", { class: cls }, h("span", { class: "ind-clip" }, h("span", { class: "ind-fill" })), h("span", { class: "ind-rim" }), ring ? h("span", { class: "ind-ring" }) : null, glass ? h("span", { class: "ind-glass" }) : null);
  }
  const reduceMotion = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const DISC = 320, BALL = 60, BEAD_PX = 38, BEAD = BEAD_PX / DISC; // water disc (CSS), ball and final drop
  let dropTimers = [];
  const stop = (n) => n.getAnimations().forEach((x) => x.cancel());
  // Scale at which the disc covers the capsule up to the tips of the rounded corners (radius 20), with room for the meniscus
  // to stay outside: the destination's water grows up to here and the rest of the time it is already visible.
  function coverScale(w) {
    const dx = w / 2 - 20 + 14.14, dy = 30 - 20 + 14.14;
    return Math.min(1, (Math.hypot(dx, dy) * 1.12) / (0.93 * DISC / 2));
  }
  // y0 = null: there was no playlist selected; the water only wells up at the destination
  function liquidMove(ind, y0, y1) {
    const list = ind.parentElement;
    let ghost = $(".ytlg-sb-ghost", list);
    if (!ghost) { ghost = capsule("ytlg-sb-ghost", false, true); list.insertBefore(ghost, ind); }
    const fillIn = $(".ind-fill", ind), rimIn = $(".ind-rim", ind), ring = $(".ind-ring", ind);
    const clipOut = $(".ind-clip", ghost), rimOut = $(".ind-rim", ghost), glass = $(".ind-glass", ghost);
    // switching in the middle of another: restart from zero
    [ind, ghost, fillIn, rimIn, ring, clipOut, rimOut, glass].forEach(stop);
    dropTimers.forEach(clearTimeout); dropTimers = [];
    ghost.classList.remove("on", "up");
    const later = (f, ms) => dropTimers.push(setTimeout(f, ms));
    // the capsule goes straight to the destination (the class and position change together: no transition, no forced style read).
    // Position via the translate property: the sway's scale multiplied the translateY and the capsule jumped ~20 px.
    ind.classList.add("jump");
    ind.style.translate = `0 ${y1}px`;
    if (reduceMotion()) {
      ind.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: "backwards" });
      later(() => ind.classList.remove("jump"), 240);
      return;
    }
    const W = ind.offsetWidth || 264, cover = coverScale(W);
    const bw = { fill: "backwards" }; // they end at the CSS resting state: nothing stays stuck
    let arrive = 0;
    if (y0 != null) {
      const span = Math.abs(y1 - y0);
      const MORPH = 120, CONDENSE = 50, IMPACT = 80;
      const TRAVEL = Math.round(Math.min(280, Math.max(150, 140 + span * 0.2)));
      const GO = MORPH + 20; // the trip starts while the ball is still condensing: no idle pause
      arrive = GO + TRAVEL;
      const total = arrive + IMPACT, at = (ms) => ms / total;
      const side = W / 2 + 4 - BALL / 2; // inset on each side with the capsule at ball size (60 px)
      const s = BEAD_PX / BALL;
      const fw = { duration: total, fill: "forwards" };
      ghost.classList.add("on");
      ghost.style.translate = `0 ${y0}px`;

      // 1) the bar becomes a ball: the ends retract toward the center with the edges always rounded, overshoot a little past the
      //    point (narrow drop, surface tension) and come back round. Only part with layout, ~120 ms, before YouTube's
      //    heavy work; the rest is transform/opacity on the compositor.
      ghost.animate([
        { left: "4px", right: "4px", borderRadius: "20px", easing: "cubic-bezier(.35,0,.25,1)" },
        { left: side + 3 + "px", right: side + 3 + "px", borderRadius: "30px", offset: .78, easing: "cubic-bezier(.3,0,.4,1)" },
        { left: side + "px", right: side + "px", borderRadius: "30px" },
      ], { duration: MORPH, fill: "forwards" });
      // the plain selection background fades and the liquid glass lights up as it becomes round
      clipOut.animate([{ opacity: 1 }, { opacity: 1, offset: .35 }, { opacity: 0 }], { duration: MORPH, fill: "forwards" });
      rimOut.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MORPH * .8, fill: "forwards" });
      glass.animate([{ opacity: 0 }, { opacity: 0, offset: .55 }, { opacity: 1 }], { duration: MORPH, fill: "forwards" });

      // 2) thickens while gathering volume, condenses to the drop size with a sway, jumps and runs to the new
      //    playlist (stretches with speed), flattens on arrival and dissolves while the water fills the capsule there
      ghost.animate([
        { scale: "1 1", offset: 0, easing: "ease-in-out" },
        { scale: "1 1.05", offset: at(MORPH * .6), easing: "ease-out" },
        { scale: "1 1", offset: at(MORPH), easing: "cubic-bezier(.3,1.5,.55,1)" },
        { scale: `${s} ${s}`, offset: at(MORPH + CONDENSE), easing: "ease-in" },
        { scale: `${s * .84} ${s * 1.24}`, offset: at(GO + TRAVEL * .5), easing: "ease-out" },
        { scale: `${s * .96} ${s * 1.06}`, offset: at(arrive - 6), easing: "ease-out" },
        { scale: `${s * 1.3} ${s * .74}`, offset: at(arrive + IMPACT * .35), easing: "ease-in" },
        { scale: `${s * 1.6} ${s * .5}`, offset: 1 },
      ], fw);
      ghost.animate([
        { translate: `0 ${y0}px`, offset: 0 },
        { translate: `0 ${y0}px`, offset: at(GO), easing: "cubic-bezier(.5,0,.5,1)" }, // still arrives with speed
        { translate: `0 ${y1}px`, offset: at(arrive) },
        { translate: `0 ${y1}px`, offset: 1 },
      ], fw);
      ghost.animate([{ opacity: 1 }, { opacity: 1, offset: at(arrive + IMPACT * .3) }, { opacity: 0 }], fw);
      // above the lines only during the trip (the lens refracts the text passing underneath)
      later(() => ghost.classList.add("up"), MORPH);
      later(() => { ghost.classList.remove("on", "up"); [ghost, clipOut, rimOut, glass].forEach(stop); }, total + 30);
    }

    // 3) expands: the water fills the capsule from the center to the edges, from drop size until it covers everything
    fillIn.animate([
      { transform: `scale(${BEAD})`, opacity: 0, easing: "linear" },
      { transform: `scale(${BEAD * 1.4})`, opacity: 1, offset: .06, easing: "cubic-bezier(.16,.8,.3,1)" },
      { transform: `scale(${cover})`, opacity: 1 },
    ], { duration: 340, delay: Math.max(0, arrive - 10), ...bw });
    rimIn.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: arrive + 70, easing: "ease-out", ...bw });
    // the glass takes the weight of the water: flattens and returns, like jelly
    ind.animate([
      { scale: "1.03 .91", easing: "cubic-bezier(.3,.7,.4,1)" },
      { scale: ".988 1.03", offset: .42, easing: "cubic-bezier(.4,0,.3,1)" },
      { scale: "1" },
    ], { duration: 380, delay: arrive, ...bw });
    // a wave leaves the edge
    ring.animate([
      { opacity: 0, transform: "scale(.97)" },
      { opacity: .5, transform: "scale(1)", offset: .14 },
      { opacity: 0, transform: "scale(1.05, 1.3)" },
    ], { duration: 420, delay: arrive + 15, easing: "cubic-bezier(.2,.7,.3,1)", ...bw });
    later(() => ind.classList.remove("jump"), arrive + 480);
  }

  function placeIndicators() {
    placeDrag();
    const key = activeKey();
    if (sb) {
      const ind = $(".ytlg-sb-ind", sb);
      const row = $$(".ytlg-sb-row", sb).find((r) => r.dataset.id === key);
      if (row) {
        const y = row.offsetTop, py = parseFloat(ind.dataset.y), pk = ind.dataset.key;
        // playlist switch with the highlight already visible: the highlight flows like water to the new one
        const wasOff = ind.classList.contains("off");
        // playlist switch: the water gathers and fills the new one; coming from none selected, it only wells up at the destination
        if (pk && pk !== key && !wasOff && !isNaN(py) && Math.abs(py - y) > 4) liquidMove(ind, py, y);
        else if (wasOff && ind.dataset.ready && pk !== key) liquidMove(ind, null, y);
        else ind.style.translate = `0 ${y}px`;
        ind.dataset.y = y; ind.dataset.key = key; ind.dataset.ready = "1"; ind.classList.remove("off");
      } else { ind.classList.add("off"); delete ind.dataset.key; }
      $(".ytlg-liked", sb).classList.toggle("on", key === "VLLM");
      const lg = $(".ytlg-ytlogo img", sb), ls = ytLogo();
      if (lg && lg.src !== ls) lg.src = ls;
      const av = $(".ytlg-avatar", sb), src = ($("ytmusic-settings-button img") || {}).src;
      // compares with the stored original URL (the image uses the larger version, so comparing with it never matched
      // and the avatar was recreated every cycle, in a loop with the DOM observer)
      if (src && av.dataset.src !== src) { av.dataset.src = src; av.replaceChildren(h("img", { src: src.replace(/=s\d+/, "=s176"), alt: "" })); }
    }
    if (top) {
      const nb = $("ytmusic-nav-bar"), sp = $(".ytlg-top-r", top);
      if (nb && sp) sp.style.width = nb.offsetWidth + "px";
      const nav = $(".ytlg-nav", top), ind = $(".ytlg-ind", nav);
      const btns = $$(".ytlg-nav-i", nav);
      const act = btns.find((b) => b.dataset.id === key) || (location.pathname.startsWith("/library") ? btns[2] : null);
      btns.forEach((b) => b.classList.toggle("on", b === act));
      if (act) {
        const l = act.offsetLeft, r = nav.clientWidth - (act.offsetLeft + act.offsetWidth);
        const prev = parseFloat(ind.style.left || "NaN");
        ind.classList.remove("go-r", "go-l");
        if (!isNaN(prev)) ind.classList.add(l > prev ? "go-r" : "go-l");
        ind.style.left = l + "px"; ind.style.right = r + "px"; ind.classList.remove("off");
      } else ind.classList.add("off");
    }
  }

  // ---------- home page hero ----------
  function heroData() {
    const shelves = $$("ytmusic-browse-response:not([hidden]) ytmusic-carousel-shelf-renderer");
    for (const shelf of shelves) {
      const items = $$("ytmusic-two-row-item-renderer", shelf).slice(0, 3).map((el) => {
        const d = el.data || {};
        const ov = d.thumbnailOverlay && d.thumbnailOverlay.musicItemThumbnailOverlayRenderer;
        const play = ov && ov.content && ov.content.musicPlayButtonRenderer && ov.content.musicPlayButtonRenderer.playNavigationEndpoint;
        return { title: runs(d.title) || (($(".title", el) || {}).textContent || "").trim(), sub: (($(".subtitle", el) || {}).textContent || "").replace(/\s+/g, " ").trim(), img: ($("img", el) || {}).src || "", play, nav: d.navigationEndpoint };
      }).filter((x) => x.title && x.img);
      if (items.length >= 1) {
        const head = $("ytmusic-carousel-shelf-basic-header-renderer", shelf);
        const title = head ? (($(".title", head) || {}).textContent || "").trim() : "";
        const strap = head ? (($(".strapline", head) || {}).textContent || "").trim() : "";
        return { eyebrow: [title, strap].filter(Boolean).join(" · "), items };
      }
    }
    return null;
  }
  function syncHero() {
    const browse = $("ytmusic-browse-response#browse-page");
    const isHome = currentKey() === "FEmusic_home" && browse && !browse.hidden;
    if (browse) browse.toggleAttribute("ytlg-home", !!isHome);
    document.documentElement.classList.toggle("ytlg-home", !!isHome);
    if (!isHome) { if (hero) { hero.remove(); hero = null; heroSig = ""; } return; }
    const data = heroData();
    if (!data) return;
    const host = $(".background-gradient", browse) || browse;
    const sig = data.items.map((x) => x.title + x.img).join("|");
    if (hero && hero.isConnected && hero.parentElement === host && sig === heroSig) return;
    heroSig = sig;
    if (hero) hero.remove();
    hero = h("section", { id: "ytlg-hero" },
      h("div", { class: "hero-bg" }, ...data.items.map((it) => h("div", { class: "slide", style: thumbBg(it.img) })), h("div", { class: "hero-orbs" }, h("span"), h("span"), h("span"))),
      h("div", { class: "hero-shade" }),
      h("div", { class: "hero-in" }, h("div", { class: "hero-txt" }), h("div", { class: "stack" })));
    hero.__data = data;
    $$("#ytlg-hero").forEach((n) => n.remove());
    host.prepend(hero);
    heroIdx = 0;
    showHero(0);
    clearInterval(heroTimer);
    heroTimer = setInterval(() => { if (hero && hero.isConnected && !document.hidden && window.scrollY < 400) showHero((heroIdx + 1) % hero.__data.items.length); }, 12000);
  }
  function showHero(i) {
    if (!hero) return;
    const t = L(), data = hero.__data, it = data.items[i];
    heroIdx = i;
    $$(".slide", hero).forEach((s, j) => s.classList.toggle("on", j === i));
    const txt = $(".hero-txt", hero);
    txt.replaceChildren(
      h("p", { class: "hero-eb", text: data.eyebrow }),
      h("h1", { class: "hero-h", text: it.title }),
      h("p", { class: "hero-p", text: it.sub }),
      h("div", { class: "btn-row" },
        h("button", { class: "ytlg-btn ytlg-btn-primary", onclick: () => navigate(it.play || it.nav) }, icon("play", 16), t.play),
        h("button", { class: "ytlg-btn ytlg-lg btnc", onclick: () => { navigate(it.play || it.nav); setTimeout(() => { const s = $("ytmusic-player-bar .shuffle #button") || $("ytmusic-player-bar .shuffle"); if (s) s.click(); }, 1500); } }, icon("shuffle", 16), t.shuffle),
        h("button", { class: "ytlg-btn ytlg-btn-ic ytlg-lg btnc", "aria-label": t.open, onclick: () => navigate(it.nav) }, icon("list", 18))),
      h("div", { class: "dots" }, ...data.items.map((_, j) => h("button", { class: "dotb" + (j === i ? " on" : ""), "aria-label": String(j + 1), onclick: () => showHero(j) }, h("span", { class: "dot" })))));
    const order = [(i + 1) % data.items.length, i, (i + 2) % data.items.length];
    $(".stack", hero).replaceChildren(...order.map((k, j) => h("span", { class: "stk stk" + (j + 1) }, cover("", data.items[k].img))));
  }

  // ---------- ambient color from the cover ----------
  let lastArt = "";
  function syncArt() {
    const img = $("ytmusic-player-bar img.image");
    const src = img && img.src;
    if (!src || src === lastArt || src.startsWith("data:")) return;
    lastArt = src;
    document.documentElement.style.setProperty("--ytlg-art", `url("${src}")`);
    const im = new Image();
    im.crossOrigin = "anonymous";
    im.onload = () => {
      if (src !== lastArt) return; // the track has already changed: do not paint with the previous one's color
      try {
        const c = document.createElement("canvas"); c.width = c.height = 24;
        const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(im, 0, 0, 24, 24);
        const px = x.getImageData(0, 0, 24, 24).data, cols = [];
        for (let k = 0; k < px.length; k += 4) {
          const r = px[k], g = px[k + 1], b = px[k + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const l = (mx + mn) / 510, s = mx === mn ? 0 : (mx - mn) / (255 - Math.abs(mx + mn - 255));
          let hu = 0;
          if (mx !== mn) { if (mx === r) hu = ((g - b) / (mx - mn)) % 6; else if (mx === g) hu = (b - r) / (mx - mn) + 2; else hu = (r - g) / (mx - mn) + 4; hu = (hu * 60 + 360) % 360; }
          cols.push({ hu, s, l, score: s * (1 - Math.abs(l - .55) * 1.4) });
        }
        cols.sort((a, b) => b.score - a.score);
        const a1 = cols[0];
        const a2 = cols.find((c2) => Math.min(Math.abs(c2.hu - a1.hu), 360 - Math.abs(c2.hu - a1.hu)) > 40 && c2.s > .25) || { hu: (a1.hu + 50) % 360, s: a1.s };
        const hs = (c2, l) => `hsl(${Math.round(c2.hu)} ${Math.round(Math.max(.45, Math.min(c2.s, .95)) * 100)}% ${l}%)`;
        const st = document.documentElement.style;
        if (a1.s < .12) { st.setProperty("--a1", "#9ca3af"); st.setProperty("--a2", "#6b7280"); st.setProperty("--a3", "#15151c"); return; }
        st.setProperty("--a1", hs(a1, 62)); st.setProperty("--a2", hs(a2, 58)); st.setProperty("--a3", `hsl(${Math.round(a1.hu)} 55% 12%)`);
      } catch (e) { /* image without CORS: the current color stays */ }
    };
    im.src = src;
  }

  // ---------- song name as a radio marquee ----------
  // When the title does not fit, duplicates the text (via ::after) and scrolls in a loop using only transform (cheap).
  const mqCanvas = document.createElement("canvas").getContext("2d");
  function syncMarquee() {
    const t = $("ytmusic-player-bar .content-info-wrapper .title");
    if (!t) return;
    const text = (t.textContent || "").trim();
    const wrap = t.closest(".content-info-wrapper");
    const key = text + "|" + (wrap ? wrap.clientWidth : 0);
    if (t.__ytlgKey === key) return;
    t.__ytlgKey = key;
    const cs = getComputedStyle(t);
    mqCanvas.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const w = mqCanvas.measureText(text).width;
    const avail = wrap ? wrap.clientWidth - 8 : t.clientWidth;
    if (text && w > avail) {
      t.setAttribute("data-ytlg-text", text);
      t.style.setProperty("--ytlg-mq-d", Math.ceil(w + 48) + "px");
      // time moving at ~38px/s; the cycle includes the initial pause (35%); steps of 30 frames/s
      const move = Math.max(5, (w + 48) / 38), total = move / 0.65;
      t.style.setProperty("--ytlg-mq-t", total.toFixed(1) + "s");
      t.style.setProperty("--ytlg-mq-n", String(Math.round(total * 30)));
      t.classList.add("ytlg-mq");
    } else {
      t.classList.remove("ytlg-mq");
      t.removeAttribute("data-ytlg-text");
    }
  }

  // ---------- cursor light and glass reflection ----------
  let pend = null;
  function onMove(e) {
    if (pend) { pend = e; return; }
    pend = e;
    requestAnimationFrame(() => {
      const ev = pend; pend = null;
      if (!cursor) return;
      // only the transform of the glow layer: no getBoundingClientRect/CSS variables per frame
      // (they forced layout and repaint of the glass panels on every movement)
      cursor.style.transform = `translate3d(${ev.clientX}px, ${ev.clientY}px, 0)`;
      if (!cursor.classList.contains("on")) cursor.classList.add("on");
    });
  }

  // ---------- sync cycle ----------
  let syncQueued = false;
  // list covers come at 60x60 and show at 32-48 px: with zoom or a HiDPI screen they look pixelated.
  // Requests 180x180 from the same server (only changes the size at the end of the URL; idempotent).
  function sharpenThumbs() {
    document.querySelectorAll("ytmusic-responsive-list-item-renderer img, ytmusic-player-queue-item img, ytmusic-player-bar img, .ytlg-sb-row img").forEach((img) => {
      const s = img.getAttribute("src");
      if (img.__ytlgS === s) return;
      img.__ytlgS = s;
      if (!s || !/googleusercontent\.com|ggpht\.com/.test(s)) return;
      const m = s.match(/=w(\d+)-h(\d+)/);
      if (m && +m[1] < 180) img.setAttribute("src", s.replace(/=w\d+-h\d+/, "=w180-h180"));
    });
  }

  function sync() {
    syncQueued = false;
    if (!alive) return;
    ensureBase();
    sharpenThumbs();
    if (!document.body || !$("ytmusic-app")) return;
    if (!root || !root.isConnected) mountChrome();
    if (!amb || !amb.isConnected) mountLayers();
    scrapeLibrary();
    fetchCovers();
    renderList();
    syncHero();
    syncArt();
    syncMarquee();
    syncFlags();
  }
  // states the CSS used to get with :has() (expensive: re-evaluated for every element inserted on page change)
  function syncFlags() {
    const sbx = $("ytmusic-search-box");
    document.documentElement.classList.toggle("ytlg-search-open", !!sbx && (sbx.hasAttribute("opened") || sbx.matches(":focus-within")));
    $$("ytmusic-browse-response").forEach((b) => b.toggleAttribute("ytlg-vh", !!$("ytmusic-visual-header-renderer", b)));
  }
  // runs when the browser is idle (does not compete for frames with clicks and animations)
  const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 400 }) : (f) => setTimeout(f, 200);
  const queue = () => { if (!syncQueued) { syncQueued = true; idle(sync); } };

  // Player bar: YouTube opens the "now playing" page when clicking any free spot on the bar
  // (title, cover, empty space above the progress bar). Here only the up arrow opens/closes: clicks on areas
  // without a control are blocked before reaching YouTube; buttons, like, menu, volume and the progress bar
  // itself (seeking in the track) keep working.
  const PB_INTERACTIVE = "button, a, input, [role='button'], yt-icon-button, tp-yt-paper-icon-button, tp-yt-paper-slider, ytmusic-menu-renderer, ytmusic-like-button-renderer, ytmusic-play-button-renderer, #volume-slider, .volume";
  function onPlayerBarClick(e) {
    const t = e.target;
    if (!t || !t.closest || !t.closest("ytmusic-player-bar") || t.closest(PB_INTERACTIVE)) return;
    e.stopPropagation();
  }

  // "Up next" queue: clicking anywhere on the row plays it (YouTube only reacts to the button over the cover)
  function onQueueClick(e) {
    const item = e.target.closest && e.target.closest("ytmusic-player-queue-item");
    if (!item || e.target.closest("ytmusic-menu-renderer, #play-button, ytmusic-play-button-renderer, a")) return;
    const pb = $("#play-button", item) || $("ytmusic-play-button-renderer", item);
    if (pb) { e.preventDefault(); e.stopPropagation(); ($(".content-wrapper", pb) || pb).click(); }
  }

  // The script runs before the HTML is read; page loading can erase the class and the <style>.
  // ensureBase reapplies both whenever they disappear.
  const style = h("style", { id: "ytlg-style" });
  style.textContent = CSS;
  const font = h("link", { id: "ytlg-font", rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=Roboto+Condensed:wght@500;600&display=swap" });
  function ensureBase() {
    const de = document.documentElement;
    if (!de) return;
    if (!de.classList.contains("ytlg")) {
      de.classList.add("ytlg");
      if (REAL) de.classList.add("ytlg-real");
      // Real Glass background chosen in the tray (the app updates it live through the same attribute)
      if (REAL) de.dataset.ytlgBg = window.__YTLG_BG || "acrylic";
      if (store.get("ytlg-rail") === "1") de.classList.add("ytlg-rail");
    }
    if (!style.isConnected) (document.head || de).append(style);
    if (!font.isConnected && document.head) document.head.append(font);
  }

  function start() {
    ensureBase();
    // ignores changes made by the theme itself (otherwise each of our updates triggers another cycle)
    const ours = (n) => n && n.nodeType === 1 ? n.closest("#ytlg-root, #ytlg-hero, #ytlg-cursor, #ytlg-amb") : n && n.parentElement && n.parentElement.closest("#ytlg-root, #ytlg-hero");
    // the clock and the progress bar change every second: they are not worth a whole cycle
    const NOISE = "ytmusic-player-bar .time-info, ytmusic-player-bar #progress-bar, tp-yt-paper-slider, #ytlg-root, #ytlg-hero, #ytlg-cursor, #ytlg-amb";
    const noise = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return !e || !!e.closest(NOISE); };
    const mo = new MutationObserver((recs) => { if (!syncQueued && recs.some((r) => !ours(r.target) && !noise(r.target))) queue(); });
    const begin = () => {
      ensureBase();
      // only structure changes; cover/page changes are caught by the interval and the navigation events
      mo.observe(document.body, { childList: true, subtree: true });
      queue();
    };
    if (document.body) begin(); else on(document, "DOMContentLoaded", begin, { once: true });
    on(window, "popstate", queue);
    on(document, "yt-navigate-finish", queue);
    on(window, "resize", placeIndicators);
    // during scrolling: pauses animations and turns off content hover (no repainting of cards under the cursor)
    let scrollEnd = 0;
    on(window, "scroll", () => {
      const y = window.scrollY, c = document.documentElement.classList;
      c.toggle("ytlg-scrolled", y > 12); c.toggle("ytlg-scrolled-far", y > 500);
      if (!c.contains("ytlg-scrolling")) c.add("ytlg-scrolling");
      clearTimeout(scrollEnd);
      scrollEnd = setTimeout(() => c.remove("ytlg-scrolling"), 160);
    }, { passive: true });
    on(document, "click", onQueueClick, true);
    const flagsSoon = () => requestAnimationFrame(syncFlags);
    on(document, "focusin", flagsSoon, true);
    on(document, "focusout", flagsSoon, true);
    on(document, "click", flagsSoon, true);
    // failed cover: replaces the broken image icon with the theme's placeholder
    on(document, "error", (e) => { const t = e.target; if (t && t.tagName === "IMG") t.classList.add("ytlg-noimg"); }, true);
    on(document, "load", (e) => { const t = e.target; if (t && t.tagName === "IMG" && t.classList.contains("ytlg-noimg")) t.classList.remove("ytlg-noimg"); }, true);
    on(document, "click", onPlayerBarClick, true);
    // out of focus: freezes animations (marquee, hero) so as not to spend CPU/GPU in the background
    on(window, "blur", () => document.documentElement.classList.add("ytlg-blur"));
    on(window, "focus", () => document.documentElement.classList.remove("ytlg-blur"));
    on(window, "pointermove", onMove, { passive: true });
    on(document, "mouseleave", () => cursor && cursor.classList.remove("on"));
    on(document, "play", () => document.documentElement.classList.remove("ytlg-paused"), true);
    on(document, "pause", () => document.documentElement.classList.add("ytlg-paused"), true);
    const iv = setInterval(() => { lastPlaced = ""; queue(); }, 2500);
    disposers.push(() => { mo.disconnect(); clearInterval(iv); clearInterval(heroTimer); style.remove(); font.remove(); });
  }

  window.__ytlgCleanup = () => {
    alive = false;
    disposers.splice(0).forEach((f) => f());
    $$("#ytlg-root, #ytlg-amb, #ytlg-grain, #ytlg-cursor, #ytlg-hero, #ytlg-style, #ytlg-font, #ytlg-drag").forEach((n) => n.remove());
    document.documentElement.classList.remove("ytlg-search-open", "ytlg", "ytlg-paused", "ytlg-home", "ytlg-scrolled", "ytlg-scrolled-far", "ytlg-rail", "ytlg-blur", "ytlg-scrolling", "ytlg-real");
    document.documentElement.style.removeProperty("--ytlg-drag-r");
    delete document.documentElement.dataset.ytlgBg;
    $$(".ytlg-mq").forEach((n) => { n.classList.remove("ytlg-mq"); n.removeAttribute("data-ytlg-text"); });
    window.__ytlgCleanup = null;
  };
  start();
  };

  // ---------- "Liquid Glass theme" option in the account menu (below "Send feedback") ----------
  const OFF_KEY = "ytlg-off";
  const isOff = () => { try { return localStorage.getItem(OFF_KEY) === "1"; } catch (e) { return false; } };
  const setOff = (v) => { try { localStorage.setItem(OFF_KEY, v ? "1" : "0"); } catch (e) {} };
  const MENU_CSS = `
    .ytlg-menu-sec { border-top: 1px solid rgba(255,255,255,.1); margin-top: 8px; padding: 8px 0; }
    .ytlg-menu-item { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 40px; padding: 0 16px; border: 0; background: none; color: #f1f1f1; font: 400 14px/20px Roboto, Inter, system-ui, sans-serif; text-align: left; cursor: pointer; }
    .ytlg-menu-item:hover { background: rgba(255,255,255,.1); }
    .ytlg-menu-item .ic { width: 24px; height: 24px; flex: none; display: grid; place-items: center; }
    .ytlg-menu-item .lbl { flex: 1; }
    .ytlg-menu-item .sw { position: relative; width: 36px; height: 20px; flex: none; border-radius: 999px; background: rgba(255,255,255,.3); transition: background .25s; }
    .ytlg-menu-item .sw::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .3s cubic-bezier(.2,.8,.2,1); }
    .ytlg-menu-item[aria-checked="true"] .sw { background: var(--a1, #ff5fa2); }
    .ytlg-menu-item[aria-checked="true"] .sw::after { transform: translateX(16px); }
    .ytlg-menu-item.sub { min-height: 36px; padding-left: 49px; font-size: 13px; color: rgba(241,241,241,.85); }
    .ytlg-menu-item.sub[disabled] { opacity: .4; cursor: default; }
    .ytlg-menu-item.sub[disabled]:hover { background: none; }
    .ytlg-menu-item.sub small { display: block; font-size: 11px; line-height: 14px; color: rgba(241,241,241,.55); }`;

  function menuItem() {
    const pt = (document.documentElement.lang || navigator.language || "en").toLowerCase().startsWith("pt");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({ width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" })) svg.setAttribute(k, v);
    for (const d of ["M12 3a9 9 0 1 0 0 18c1 0 1.6-.8 1.6-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.8-.5-1.2 0-.9.8-1.7 1.7-1.7H16a5 5 0 0 0 5-5c0-4-4-7.2-9-7.2z"]) {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); svg.append(p);
    }
    [[7.5, 10.5], [10.5, 7], [15, 7.5]].forEach(([cx, cy]) => { const c = document.createElementNS("http://www.w3.org/2000/svg", "circle"); c.setAttribute("cx", cx); c.setAttribute("cy", cy); c.setAttribute("r", 1.2); c.setAttribute("fill", "currentColor"); svg.append(c); });
    const btn = document.createElement("button");
    btn.className = "ytlg-menu-item";
    btn.setAttribute("role", "menuitemcheckbox");
    btn.setAttribute("aria-checked", String(!isOff()));
    const ic = document.createElement("span"); ic.className = "ic"; ic.append(svg);
    const lbl = document.createElement("span"); lbl.className = "lbl"; lbl.textContent = pt ? "Tema Liquid Glass" : "Liquid Glass theme";
    const sw = document.createElement("span"); sw.className = "sw"; sw.setAttribute("aria-hidden", "true");
    btn.append(ic, lbl, sw);
    const sub = realGlassItem(pt);
    btn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const turnOn = isOff();
      setOff(!turnOn);
      btn.setAttribute("aria-checked", String(turnOn));
      sub.disabled = !turnOn;
      // without the theme there are no buttons or drag area: turning the theme off turns Real Glass off (the window goes back to normal)
      if (!turnOn && window.__YTLG_REAL) { realGlass(false); return; }
      if (turnOn) main(); else if (window.__ytlgCleanup) window.__ytlgCleanup();
    });
    const sec = document.createElement("div");
    sec.className = "ytlg-menu-sec";
    sec.append(btn, sub);
    return sec;
  }

  // theme sub-option: "Real Glass" (transparent window). The app recreates the window in the new mode.
  function realGlass(on) {
    const inv = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
    if (inv) inv("ytm_real_glass", { on }).catch(() => {});
  }
  function realGlassItem(pt) {
    const btn = document.createElement("button");
    btn.className = "ytlg-menu-item sub";
    btn.setAttribute("role", "menuitemcheckbox");
    btn.setAttribute("aria-checked", String(!!window.__YTLG_REAL));
    btn.disabled = isOff();
    const lbl = document.createElement("span"); lbl.className = "lbl"; lbl.textContent = "Real Glass";
    const hint = document.createElement("small"); hint.textContent = pt ? "Janela transparente (reabre a janela)" : "Transparent window (reopens the window)";
    lbl.append(hint);
    const sw = document.createElement("span"); sw.className = "sw"; sw.setAttribute("aria-hidden", "true");
    btn.append(lbl, sw);
    btn.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (btn.disabled) return;
      const on = btn.getAttribute("aria-checked") !== "true";
      btn.setAttribute("aria-checked", String(on));
      setTimeout(() => realGlass(on), 320); // lets the switch animate before the window reopens
    });
    return btn;
  }

  function addMenuItem() {
    // the account menu: the last section ends with "Send feedback"
    const sections = document.querySelector("ytmusic-popup-container ytmusic-multi-page-menu-renderer #sections, ytmusic-popup-container #sections");
    if (!sections || sections.querySelector(".ytlg-menu-sec")) return;
    if (!sections.querySelector("ytd-compact-link-renderer, ytmusic-compact-link-renderer")) return;
    sections.append(menuItem());
  }

  if (window.__ytlgMenuHook) window.__ytlgMenuHook.disconnect();
  const menuStyle = document.getElementById("ytlg-menu-style") || Object.assign(document.createElement("style"), { id: "ytlg-menu-style" });
  menuStyle.textContent = MENU_CSS;
  const hookMenu = () => {
    if (!menuStyle.isConnected) (document.head || document.documentElement).append(menuStyle);
    const pop = document.querySelector("ytmusic-popup-container");
    if (!pop) return false;
    const mo = new MutationObserver(() => addMenuItem());
    mo.observe(pop, { childList: true, subtree: true });
    window.__ytlgMenuHook = mo;
    return true;
  };
  // the popup container appears after loading; keeps trying until it is found
  const tryHook = setInterval(() => { if (hookMenu()) clearInterval(tryHook); }, 1000);

  if (!isOff()) main();
})();
