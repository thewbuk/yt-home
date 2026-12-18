// yt-home content script (isolated world).
// - counts impressions of home cards (>=50% visible for 1s, once per home load) -> localStorage yth:seen
// - marks videos you actually watch (>30s or >50% played, not ads) -> localStorage yth:watched
// - renders the News section (news-channel videos pulled out of the grid by main.js)
(function () {
  "use strict";
  if (window.__ythContent) return;
  window.__ythContent = true;

  const DAY = 86400e3;
  const LS = {
    read(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
    write(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const isHome = () => location.pathname === "/";

  // ---------- settings (toolbar popup) ----------
  // The popup writes chrome.storage.local "settings". main.js decides at document_start whether to filter and can
  // only read localStorage, so the on/off switch is mirrored there. Only a home tab reloads, never a video.
  let settings = { enabled: !LS.read("yth:off", false), news: true, discover: true };
  let onSettings = () => {};
  function applySettings(s) {
    if (!s) return;
    const was = !LS.read("yth:off", false);
    settings = { ...settings, ...s };
    if (settings.enabled !== was) { LS.write("yth:off", !settings.enabled); if (isHome()) location.reload(); return; }
    onSettings();
  }
  // Your changes to the News channels (popup). main.js reads them from localStorage when the home page loads.
  const applyNews = n => LS.write("yth:news", n && Array.isArray(n.added) && Array.isArray(n.removed) ? n : { added: [], removed: [] });
  try {
    chrome.storage.local.get(["settings", "news"]).then(r => { applySettings(r.settings); applyNews(r.news); });
    chrome.storage.onChanged.addListener((c, area) => {
      if (area !== "local") return;
      if (c.settings) applySettings(c.settings.newValue);
      if (c.news) applyNews(c.news.newValue);
    });
  } catch {}
  // ---------- is the DeArrow extension here? ----------
  // Extensions can't list each other without a permission, but DeArrow marks the titles it replaces. The popup only
  // offers its on/off switch when those marks are there.
  let lookedForDeArrow = 0;
  const lookForDeArrow = setInterval(() => {
    if (document.visibilityState !== "visible" || !document.querySelector("ytd-app a[href^='/watch']")) return;
    const here = !!document.querySelector(".cbCustomTitle, .cbShowOriginal");
    if (!here && ++lookedForDeArrow < 6) return; // it may still be loading
    clearInterval(lookForDeArrow);
    try { chrome.storage.local.set({ dearrowHere: here }); } catch {}
  }, 3000);
  if (LS.read("yth:off", false)) return;

  // ---------- impressions ----------
  let counted = new Set();       // ids counted in this home load
  const timers = new Map();      // element -> timeout
  const idOf = el => {
    if (el.dataset && el.dataset.ythId) return el.dataset.ythId;
    const a = el.querySelector('a[href*="/watch?v="]');
    const m = a && a.getAttribute("href").match(/[?&]v=([\w-]{11})/);
    return m ? m[1] : null;
  };
  function recordImpression(id) {
    if (!id || counted.has(id)) return;
    counted.add(id);
    const seen = LS.read("yth:seen", {});
    const now = Date.now();
    const s = seen[id];
    seen[id] = { n: s && now - s.t < 14 * DAY ? s.n + 1 : 1, t: now };
    // prune old entries occasionally
    if (Math.random() < 0.05) for (const [k, v] of Object.entries(seen)) if (now - v.t > 30 * DAY) delete seen[k];
    LS.write("yth:seen", seen);
  }
  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const el = e.target;
      if (e.isIntersecting && document.visibilityState === "visible" && isHome()) {
        if (!timers.has(el)) timers.set(el, setTimeout(() => { timers.delete(el); if (isHome()) recordImpression(idOf(el)); }, 1000));
      } else if (timers.has(el)) { clearTimeout(timers.get(el)); timers.delete(el); }
    }
  }, { threshold: 0.5 });
  const observed = new WeakSet();
  function observeCards(root = document) {
    root.querySelectorAll('ytd-browse[page-subtype="home"] ytd-rich-item-renderer').forEach(el => {
      if (!observed.has(el)) { observed.add(el); io.observe(el); }
    });
  }
  // YouTube mutates the DOM constantly; scanning on every batch steals main-thread time from its own
  // thumbnail loading. Coalesce to at most one scan per 400 ms, and only on the home page.
  let scanQueued = false;
  new MutationObserver(() => {
    if (scanQueued || !isHome()) return;
    scanQueued = true;
    setTimeout(() => { scanQueued = false; if (isHome()) observeCards(); }, 400);
  }).observe(document, { childList: true, subtree: true });

  // ---------- watched marking ----------
  let watchTimer = null;
  function trackWatch() {
    clearInterval(watchTimer);
    if (location.pathname !== "/watch") return;
    const id = new URLSearchParams(location.search).get("v");
    if (!id) return;
    watchTimer = setInterval(() => {
      const v = document.querySelector("video.html5-main-video");
      const ad = document.querySelector("#movie_player.ad-showing");
      if (!v || ad || !v.duration) return;
      if (v.currentTime > 30 || v.currentTime / v.duration > 0.5) {
        const w = LS.read("yth:watched", {});
        const now = Date.now();
        w[id] = now;
        for (const [k, t] of Object.entries(w)) if (now - t > 180 * DAY) delete w[k];
        LS.write("yth:watched", w);
        clearInterval(watchTimer);
      }
    }, 5000);
  }

  // ---------- News section ----------
  let news = [];
  let stats = null;
  let host = null;
  const NEWS_MAX = 12;

  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
    }
    kids.flat().forEach(c => c && e.append(c));
    return e;
  }
  // One icon set: 24px grid, 1.75 stroke.
  const ICONS = {
    fold: "M6 15l6-6 6 6", refresh: "M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7", close: "M6 6l12 12M18 6L6 18",
    info: "M12 11v6M12 7.5v.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z", block: "M5.7 5.7l12.6 12.6M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
    sliders: "M4 7h9M19 7h1M4 17h1M11 17h9M19 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM11 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  };
  function icon(name, size = 20) {
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), p = document.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    p.setAttribute("d", ICONS[name]); svg.append(p);
    return svg;
  }
  const CSS = `
    :host { display:block; align-self: stretch; /* parent is a centred flex column: without this we shrink to content when a row is collapsed */ margin: 24px 24px 20px; min-width:0; /* line up with YouTube grid: #contents margin 16 + item margin 8 */ font-family: Roboto, Arial, sans-serif; color: var(--yt-spec-text-primary, #f1f1f1); }
    .hdr { display:flex; align-items:center; gap:2px; min-height:36px; margin: 4px 0 10px; }
    h2 { font-size: 20px; line-height: 28px; font-weight: 700; margin:0 8px 0 0; }
    .infowrap { position:relative; anchor-name: --ythinfo; }
    .ctl { display:inline-flex; align-items:center; justify-content:center; gap:6px; min-width:36px; height:36px; padding:0; border-radius:18px; color: var(--yt-spec-text-primary,#f1f1f1); font: 500 14px/20px Roboto, Arial, sans-serif; transition: background .12s; }
    .ctl.labelled { padding: 0 14px 0 10px; }
    .ctl:hover, .ctl[aria-expanded="true"]:not(.fold) { background: var(--yt-spec-badge-chip-background, #272727); }
    .ctl:focus-visible { outline: 2px solid var(--yt-spec-text-primary, #f1f1f1); outline-offset: -2px; }
    .ctl svg { flex:none; }
    .fold svg { transition: transform .18s; }
    .fold[aria-expanded="false"] svg { transform: rotate(180deg); }
    .pop { position: fixed; position-anchor: --ythinfo; top: anchor(bottom); left: anchor(left); margin: 6px 0 0; min-width: 220px; padding: 10px 12px; border: 0; border-radius: 12px; background: var(--yt-spec-menu-background, #282828); color: var(--yt-spec-text-primary,#f1f1f1); box-shadow: 0 4px 24px rgba(0,0,0,.45); font-size: 13px; }
    .pt { font-weight:600; margin-bottom:6px; }
    .pr { display:flex; justify-content:space-between; gap:16px; padding:2px 0; color: var(--yt-spec-text-secondary,#aaa); }
    .pr b { color: var(--yt-spec-text-primary,#f1f1f1); font-weight:500; }
    .pr.add { border-top:1px solid color-mix(in srgb, currentColor 20%, transparent); margin-top:4px; padding-top:6px; }
    button { background:none; border:0; color: var(--yt-spec-text-secondary,#aaa); cursor:pointer; font-size:13px; }
    .row { display:grid; grid-auto-flow: column; grid-auto-columns: max(160px, calc((100% - 80px) / 6)); justify-content: start; gap: 16px; overflow-x:auto; padding-bottom: 6px; }
    .collapsed { display:none !important; }
    .row { scrollbar-width: none; scroll-snap-type: x mandatory; }
    .row::-webkit-scrollbar { display:none; }
    .row > * { scroll-snap-align: start; }
    .rowwrap { position:relative; }
    .nav { position:absolute; top: var(--navtop, 30%); transform: translateY(-50%); z-index:2;
      width:40px; height:40px; border-radius:50%; display:flex; align-items:center; justify-content:center; padding:0;
      background: var(--yt-spec-base-background, #0f0f0f); color: var(--yt-spec-text-primary, #f1f1f1);
      border:1px solid var(--yt-spec-10-percent-layer, rgba(255,255,255,.1)); box-shadow: 0 4px 12px rgba(0,0,0,.5);
      opacity:0; pointer-events:none; transition: opacity .15s, background .15s; }
    .nav.on { opacity:1; pointer-events:auto; }
    .nav:hover { background: var(--yt-spec-badge-chip-background, #272727); }
    .nav:focus-visible { outline: 2px solid var(--yt-spec-text-primary, #f1f1f1); outline-offset: 2px; }
    .nav.prev { left:8px; }
    .nav.next { right:8px; }
    .rowwrap::before, .rowwrap::after { content:""; position:absolute; top:0; bottom:6px; width:20px; pointer-events:none; z-index:1; transition: opacity .15s; }
    .rowwrap::before { left:0; background: linear-gradient(90deg, var(--yt-spec-base-background, #0f0f0f), transparent); opacity: var(--fl, 0); }
    .rowwrap::after { right:0; background: linear-gradient(270deg, var(--yt-spec-base-background, #0f0f0f), transparent); opacity: var(--fr, 0); }
    a.yth-card { text-decoration:none; color:inherit; display:block; min-width:0; }
    .thumb { position:relative; aspect-ratio:16/9; border-radius:10px; overflow:hidden; background:#222; }
    .thumb img { width:100%; height:100%; object-fit:cover; display:block; }
    .dur { position:absolute; right:6px; bottom:6px; background:rgba(0,0,0,.8); color:#fff; font-size:12px; font-weight:500; padding:1px 4px; border-radius:4px; }
    .tw { position:relative; margin-top:8px; padding-right:52px; }
    .more { position:absolute; top:-6px; right:-8px; width:32px; height:32px; padding:0; border-radius:50%; display:flex; align-items:center; justify-content:center; color: var(--yt-spec-text-primary,#f1f1f1); }
    .more:hover, .more[aria-expanded="true"] { background: var(--yt-spec-badge-chip-background, #272727); }
    .more:focus-visible { outline: 2px solid var(--yt-spec-text-primary, #f1f1f1); outline-offset: 1px; }
    .menu { position: fixed; inset: auto; margin: 0; min-width: 220px; padding: 8px 0; border: 0; border-radius: 12px;
      background: var(--yt-spec-menu-background, #282828); color: var(--yt-spec-text-primary,#f1f1f1); box-shadow: 0 4px 32px rgba(0,0,0,.5); }
    .menu button { display:block; width:100%; text-align:left; padding: 9px 16px; font-size:14px; line-height:20px; color: inherit; }
    .menu button:hover, .menu button:focus-visible { background: rgba(255,255,255,.1); outline: none; }
    .toast { position: fixed; left: 24px; bottom: 24px; z-index: 2; padding: 12px 16px; border-radius: 8px; font-size: 14px;
      background: var(--yt-spec-text-primary, #f1f1f1); color: var(--yt-spec-base-background, #0f0f0f); box-shadow: 0 4px 24px rgba(0,0,0,.4); }
    .menu hr { border:0; border-top:1px solid color-mix(in srgb, currentColor 20%, transparent); margin: 8px 0; }
    .t { font-size:14px; font-weight:500; line-height:20px; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    /* DeArrow-style toggle: shows on hover, flips the card between DeArrow and the original title + thumbnail */
    .da { position:absolute; top:1px; right:28px; width:18px; height:18px; padding:0; border-radius:50%; display:flex; align-items:center; justify-content:center;
      opacity:0; transition: opacity .15s; }
    .da::before { content:""; width:10px; height:10px; border-radius:50%; background:#1e88e5; box-shadow: 0 0 0 2px var(--yt-spec-text-secondary,#aaa); }
    .da.orig::before { background:transparent; }
    a.yth-card:hover .da, .dcard:hover .da, .da.orig, .da:focus-visible { opacity:1; }
    .da:hover::before { box-shadow: 0 0 0 2px var(--yt-spec-text-primary,#fff); }
    .da:focus-visible { outline: 2px solid var(--yt-spec-text-primary, #f1f1f1); outline-offset: 1px; }
    .m { font-size:12px; color: var(--yt-spec-text-secondary,#aaa); margin-top:4px; }
    .m { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .m + .m { margin-top:0; }
    .empty { font-size:13px; color: var(--yt-spec-text-secondary,#aaa); }
    .updated { display:flex; align-items:center; gap:12px; font-size:14px; color: var(--yt-spec-text-primary,#f1f1f1); }
    .reload { height:36px; padding:0 16px; border:0; border-radius:18px; background: var(--yt-spec-text-primary,#f1f1f1); color: var(--yt-spec-base-background,#0f0f0f); font: 500 14px/36px Roboto, Arial, sans-serif; cursor:pointer; }
    .reload:hover { opacity:.85; }
    .reload:focus-visible { outline: 2px solid var(--yt-spec-text-primary,#f1f1f1); outline-offset: 2px; }
    section + section { margin-top: 18px; }
    .rwrap { display:inline-flex; align-items:center; gap:6px; }
    .rwrap .sub { margin-right: 8px; }
    .refresh.spin { pointer-events:none; }
    .refresh.spin svg { animation: ythspin 1s linear infinite; }
    @keyframes ythspin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .refresh.spin svg { animation: none; opacity:.5; } .ctl, .fold svg { transition: none; } }
    .sub { font-size:12px; color: var(--yt-spec-text-secondary,#aaa); }
    .dcard { position:relative; min-width:0; }
    .why { font-size:12px; line-height:16px; color: var(--yt-spec-text-secondary,#aaa); margin-top:4px; font-style:italic; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
    .acts { position:absolute; top:6px; right:6px; display:flex; gap:4px; opacity:0; transition:opacity .15s; }
    .dcard:hover .acts, .acts:focus-within { opacity:1; }
    .x { display:flex; align-items:center; justify-content:center; width:32px; height:32px; padding:0; border-radius:50%; background:rgba(0,0,0,.75); color:#fff; transition: background .12s; }
    .x:hover { background:#000; }
    .x:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
  `;
  // Small icon next to the News heading; click opens a popover with what yt-home did on this load.
  function statsRows(total, rows, s) {
    return [
      el("div", { class: "pt", text: total ? `Hidden on this page: ${total}` : "Nothing hidden on this page" }),
      ...rows.map(([k, v]) => el("div", { class: "pr" }, el("span", { text: k }), el("b", { text: String(v) }))),
      s.subs ? el("div", { class: "pr add" }, el("span", { text: "Added from subscriptions" }), el("b", { text: "+" + s.subs })) : null,
    ].filter(Boolean);
  }
  function statsData() {
    const s = stats || {};
    const rows = [["Watched", s.watched], ["Seen 3× already", s.seen], ["Duplicates", s.dupe], ["Over channel cap", s.cap], ["Shorts", s.shorts], ["Promo shelves", s.shelves]].filter(r => r[1]);
    return { s, rows, total: rows.reduce((a, r) => a + r[1], 0) };
  }
  function statsInfo() {
    const s = stats || {};
    const rows = [
      ["Watched", s.watched], ["Seen 3× already", s.seen], ["Duplicates", s.dupe],
      ["Over channel cap", s.cap], ["Shorts", s.shorts], ["Promo shelves", s.shelves],
    ].filter(r => r[1]);
    const total = rows.reduce((a, r) => a + r[1], 0);
    const pop = el("div", { class: "pop", popover: "auto", id: "yth-stats" }, ...statsRows(total, rows, s));
    const btn = el("button", { class: "ctl", title: "What yt-home hid", "aria-label": "What yt-home hid", popovertarget: "yth-stats" }, icon("info"));
    return el("span", { class: "infowrap" }, btn, pop);
  }
  const Rows = globalThis.YTH_ROWS; // rows.js
  const minutes = d => { const p = String(d || "").split(":").map(Number); return p.length > 1 && p.every(Number.isFinite) ? Math.max(1, Math.round(p.reduce((a, x) => a * 60 + x, 0) / 60)) : 0; };
  // ---------- Discover (the picks come from the service worker, see sw.js) ----------
  let discover = [];
  let discoverAt = 0, discoverLoaded = false, discoverTries = 0;
  const DISC_MAX = 16;
  const dismissed = new Set();
  const chKey = it => "ch:" + (it.channelId || it.channel);
  function sendEvents(events) { try { chrome.runtime.sendMessage({ type: "discover:events", events }).catch(() => {}); } catch {} }
  // After yt-home is updated or reloaded, this copy of the script is cut off from the extension until the page reloads.
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  const updatedNote = () => el("div", { class: "updated" }, el("span", { text: "yt-home was updated. Reload the page to see Discover." }),
    el("button", { class: "reload", type: "button", text: "Reload", onclick: () => location.reload() }));
  // After yt-home is updated, this page is cut off from it (checked every few seconds; it costs nothing). A home page you can't
  // see then reloads itself; one on screen says so and offers a Reload button, and reloads once you switch away. Videos are left alone.
  function updated() {
    if (!isHome()) return;
    if (document.hidden) return location.reload();
    render();
    document.addEventListener("visibilitychange", () => { if (document.hidden && isHome()) location.reload(); });
  }
  if (alive()) { const watch = setInterval(() => { if (!alive()) { clearInterval(watch); updated(); } }, 3000); }
  function loadDiscover(force) {
    if (!force && Date.now() - discoverAt < 60e3) return;
    discoverAt = Date.now();
    try {
      const failed = () => { // the service worker may still be waking up
        discoverAt = 0;
        if (++discoverTries < 5) setTimeout(() => loadDiscover(true), 1500 * discoverTries); else { discoverLoaded = true; render(); }
      };
      chrome.runtime.sendMessage({ type: "discover:get" }).then(r => {
        if (!r || !Array.isArray(r.items)) return failed();
        discoverLoaded = true; discoverTries = 0;
        const w = LS.read("yth:watched", {});
        discover = r.items.filter(i => !w[i.id] && !dismissed.has(i.id) && !dismissed.has(chKey(i)));
        render();
      }).catch(failed);
    } catch { if (!alive()) { discoverLoaded = true; render(); } }
  }
  // Refresh button: asks for a full run from scratch (new interest profile, full watch
  // history, new searches), then polls until the new feed is written and swaps it in. Dismissals are kept.
  let refreshing = false, refreshNote = "";
  const sendMsg = m => { try { return chrome.runtime.sendMessage(m).catch(() => null); } catch { return Promise.resolve(null); } };
  async function refreshDiscover() {
    if (refreshing) return;
    const before = await sendMsg({ type: "discover:health" });
    if (!before || !before.ok) { refreshNote = before?.reason === "token" ? "the server refused the token, see Customise > Setup in the toolbar popup" : `can't reach ${before?.name || "the server"}, showing the last picks`; render(); return; }
    refreshing = true; refreshNote = "reading your watch history…"; render();
    await syncAccount(true);
    refreshing = false;
    const r = await sendMsg({ type: "discover:run" });
    if (!r || !r.ok) { refreshNote = "couldn't start a search"; render(); return; }
    waitForRun(before.feedAt, r.started ? "finding new videos… (about 2 min)" : "already looking, waiting for it…");
  }
  // Sends the signed-in lists (history, subscriptions, Watch Later) to wherever Discover runs. main.js reads them in the page.
  async function syncAccount(force) {
    const due = await sendMsg({ type: "account:due", force });
    if (!due) return null;
    const m = await new Promise(res => {
      const done = v => { clearTimeout(t); window.removeEventListener("message", on); res(v); };
      const on = e => { if (e.source === window && e.data?.source === "yth-main" && e.data.type === "account") done(e.data); };
      const t = setTimeout(() => done({ error: "timed out" }), 80e3);
      window.addEventListener("message", on);
      window.postMessage({ source: "yth-content", type: "account-read", full: due.full }, location.origin);
    });
    if (!m.data) { console.warn("[yt-home] account read failed:", m.error); return { ok: false, error: m.error }; }
    return sendMsg({ type: "account:save", data: m.data });
  }
  setTimeout(() => { if (document.visibilityState === "visible") syncAccount(false); }, 6000);
  try {
    chrome.runtime.onMessage.addListener((m, _s, reply) => {
      if (m?.type === "popup:sync") { syncAccount(true).then(reply); return true; }
      // Discover in the browser: this tab sends the worker's searches. No cookies, so they don't touch your account.
      if (m?.type === "yt:call" && /^(search|next|browse)$/.test(m.endpoint)) {
        fetch(`/youtubei/v1/${m.endpoint}?prettyPrint=false`, { method: "POST", credentials: "omit", body: JSON.stringify(m.body), headers: { "content-type": "application/json", "x-youtube-client-name": "1", "x-youtube-client-version": m.version } })
          .then(async r => ({ status: r.status, text: r.ok ? await r.text() : "" })).then(reply, () => reply({ status: 0 }));
        return true;
      }
    });
  } catch {}
  async function waitForRun(feedAt, note) {
    refreshing = true; refreshNote = note; render();
    const t0 = Date.now();
    while (Date.now() - t0 < 30 * 60e3) {
      await new Promise(res => setTimeout(res, 5000));
      const h = await sendMsg({ type: "discover:health" });
      if (h && h.ok && !h.running) {
        refreshing = false;
        refreshNote = h.lastRun && h.lastRun.code !== 0 ? "that search failed, showing the previous picks" : h.feedAt !== feedAt ? "" : "no new picks this time";
        loadDiscover(true);
        render();
        if (refreshNote) setTimeout(() => { refreshNote = ""; render(); }, 6000);
        return;
      }
    }
    refreshing = false; refreshNote = "still running in the background"; render();
  }
  // A run may already be going when the page loads (after ↻ then a reload, or the 4-hourly one): show it.
  sendMsg({ type: "discover:health" }).then(h => { if (h && h.ok && h.running && !refreshing) waitForRun(h.feedAt, "finding new videos…"); });
  function refreshBtn() {
    const b = el("button", { class: "ctl refresh" + (refreshing ? " spin" : ""), title: "Find new Discover picks from scratch", "aria-label": "Refresh Discover from scratch", onclick: () => refreshDiscover() }, icon("refresh"));
    if (refreshing) b.setAttribute("aria-busy", "true");
    return el("span", { class: "rwrap" }, b, refreshNote ? el("span", { class: "sub", text: refreshNote }) : null);
  }
  // Discover impressions: once per card per home load, sent in batches.
  let discShown = new Set(), discQueue = [];
  const evOf = (type, it) => ({ type, id: it.id, channelId: it.channelId, channel: it.channel, interest: it.interest });
  const dio = new IntersectionObserver(entries => {
    for (const e of entries) {
      const id = e.target.dataset.ythId;
      if (!e.isIntersecting || !id || discShown.has(id) || document.visibilityState !== "visible") continue;
      discShown.add(id);
      const it = discover.find(x => x.id === id);
      if (it) discQueue.push(evOf("impression", it));
    }
  }, { threshold: 0.6 });
  setInterval(() => { if (discQueue.length) { sendEvents(discQueue); discQueue = []; } }, 5000);
  function dismiss(it, channelToo) {
    dismissed.add(it.id);
    if (channelToo) dismissed.add(chKey(it));
    discover = discover.filter(x => x.id !== it.id && !(channelToo && chKey(x) === chKey(it)));
    sendEvents([evOf(channelToo ? "dismiss_channel" : "dismiss", it)]);
    // Remove the card(s) in place so the row keeps its scroll position, then append whatever
    // moved up into the visible 16 at the end of the row.
    const row = host && host.shadowRoot.querySelector(".dcard")?.parentElement;
    if (!row) { render(); return; }
    const visible = new Set(discover.slice(0, DISC_MAX).map(d => d.id));
    const shown = new Set();
    row.querySelectorAll(".dcard").forEach(c => { const id = c.querySelector("a.yth-card")?.dataset.ythId; if (visible.has(id)) shown.add(id); else c.remove(); });
    for (const d of discover.slice(0, DISC_MAX)) if (!shown.has(d.id)) { const c = discoverCard(d); row.append(c); dio.observe(c.querySelector("a.yth-card")); }
    const h2 = row.closest("section")?.querySelector("h2");
    if (h2) h2.textContent = "Discover" + (visible.size ? " · " + visible.size : "");
    host.dataset.sig = contentSig();
    row.dispatchEvent(new Event("scroll")); // refresh arrow/fade state
  }
  const fmtViews = v => typeof v !== "number" ? String(v) : v >= 1e6 ? (v / 1e6).toFixed(1).replace(/\.0$/, "") + "M views" : v >= 1e3 ? Math.round(v / 1e3) + "K views" : v + " views";
  // ---------- DeArrow for our own cards (dearrow.js) ----------
  const DA = globalThis.YTH_DEARROW;
  const flipped = new Set(); // ids switched with the dot on the card: the opposite of the row's setting
  function daFor(id, row) {
    const s = Rows.dearrow(row), any = s.titles || s.pictures;
    return flipped.has(id) ? { titles: !any, pictures: !any } : s;
  }
  const updateCards = () => host?.shadowRoot.querySelectorAll(".tw").forEach(t => t.update()); // in place: keeps the scroll position and an open panel
  function loadBrand() {
    if (!Rows.isReady()) return; // the saved settings may say not to ask DeArrow
    const ids = [];
    for (const [row, list] of [["news", news.slice(0, NEWS_MAX)], ["discover", discover.slice(0, DISC_MAX)]]) {
      const s = Rows.dearrow(row);
      for (const x of list) if (s.titles || s.pictures || flipped.has(x.id)) ids.push(x.id);
    }
    DA.load(ids, updateCards);
  }
  // Title with the DeArrow dot; clicking it swaps this card between DeArrow and the original.
  function daTitleEl(it, row, img) {
    const txt = el("div", { class: "t" });
    const btn = el("button", { class: "da" });
    const tw = el("div", { class: "tw" }, txt, btn, moreBtn(it.id));
    tw.update = () => {
      const s = daFor(it.id, row), on = s.titles || s.pictures;
      const t = DA.title(it, s.titles); if (txt.textContent !== t) txt.textContent = t;
      DA.picture(img, it.id, s.pictures);
      btn.classList.toggle("orig", !on);
      btn.title = on ? "Show the original title and thumbnail" : "Show the DeArrow title and thumbnail";
      btn.setAttribute("aria-label", btn.title);
    };
    btn.addEventListener("click", e => {
      e.preventDefault(); e.stopPropagation();
      if (!flipped.delete(it.id)) flipped.add(it.id);
      tw.update(); loadBrand();
    });
    tw.update();
    return tw;
  }

  // ⋮ menu, like YouTube's: Watch later / Save to playlist / Share go through YouTube itself (main.js),
  // Discover cards also get Not interested / Don't recommend channel.
  function ytCmd(cmd, id, anchor) {
    host?.shadowRoot.querySelectorAll("[data-yth-anchor]").forEach(e => delete e.dataset.ythAnchor);
    if (anchor) anchor.dataset.ythAnchor = "1";
    window.postMessage({ source: "yth-content", type: "yt-cmd", cmd, id }, location.origin);
  }
  let menuFor = null;
  function toast(text) {
    const root = host && host.shadowRoot; if (!root) return;
    root.getElementById("yth-toast")?.remove();
    const t = el("div", { class: "toast", id: "yth-toast", role: "status", text });
    root.append(t);
    setTimeout(() => t.remove(), 3000);
  }
  function moreBtn(id) {
    const b = el("button", { class: "more", title: "More actions", "aria-label": "More actions", "aria-haspopup": "menu", "aria-expanded": "false" });
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "24"); svg.setAttribute("height", "24"); svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", "M12 16.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm0-6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm0-6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3z");
    p.setAttribute("fill", "currentColor");
    svg.append(p); b.append(svg);
    b.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); openMenu(b, id); });
    return b;
  }
  function openMenu(btn, id) {
    const root = host.shadowRoot;
    let menu = root.getElementById("yth-menu");
    if (!menu) {
      menu = el("div", { class: "menu", id: "yth-menu", popover: "auto", role: "menu" });
      menu.addEventListener("toggle", e => { if (e.newState === "closed" && menuFor) { menuFor.setAttribute("aria-expanded", "false"); menuFor = null; } });
      root.append(menu);
    }
    if (menuFor === btn && menu.matches(":popover-open")) { menu.hidePopover(); return; }
    const it = discover.find(x => x.id === id);
    const act = (label, fn) => el("button", { role: "menuitem", text: label, onclick: e => { e.preventDefault(); menu.hidePopover(); fn(); } });
    menu.replaceChildren(
      act("Save to Watch later", () => { ytCmd("watchLater", id, btn); toast("Saved to Watch later"); }),
      act("Save to playlist", () => ytCmd("playlist", id, btn)),
      act("Share", () => ytCmd("share", id, btn)),
      ...(it ? [el("hr"), act("Not interested", () => dismiss(it, false)), act("Don't recommend channel", () => dismiss(it, true))] : []));
    menuFor = btn; btn.setAttribute("aria-expanded", "true");
    menu.showPopover();
    const r = btn.getBoundingClientRect(), m = menu.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - m.width, innerWidth - m.width - 8));
    const top = r.bottom + 4 + m.height > innerHeight - 8 ? Math.max(8, r.top - 4 - m.height) : r.bottom + 4;
    menu.style.left = left + "px"; menu.style.top = top + "px";
    menu.querySelector("button")?.focus({ preventScroll: true });
  }
  window.addEventListener("scroll", () => host?.shadowRoot.getElementById("yth-menu")?.hidePopover?.(), { passive: true });

  const cardImg = () => el("img", { loading: "lazy", alt: "" });
  function discoverCard(it) {
    const img = cardImg();
    return el("div", { class: "dcard", style: "--min:" + minutes(it.duration) },
      el("a", { class: "yth-card", href: "/watch?v=" + it.id, "data-yth-id": it.id, onclick: () => sendEvents([evOf("click", it)]) },
        el("div", { class: "thumb" }, img, it.duration ? el("span", { class: "dur", text: it.duration }) : null),
        daTitleEl(it, "discover", img),
        el("div", { class: "m ch", text: it.channel || "", title: it.channel || "" }),
        el("div", { class: "m", text: [it.views != null ? fmtViews(it.views) : "", it.age || ""].filter(Boolean).join(" · ") }),
        it.why ? el("div", { class: "why", text: it.why }) : null),
      el("div", { class: "acts" },
        el("button", { class: "x", title: "Not interested", "aria-label": "Not interested", onclick: e => { e.preventDefault(); dismiss(it, false); } }, icon("close", 18)),
        el("button", { class: "x", title: "Never show this channel", "aria-label": "Never show this channel", onclick: e => { e.preventDefault(); dismiss(it, true); } }, icon("block", 18))));
  }
  function newsCard(d) {
    const img = cardImg();
    return el("a", { class: "yth-card", href: `/watch?v=${d.id}`, "data-yth-id": d.id, style: "--min:" + minutes(d.duration) },
      el("div", { class: "thumb" }, img, d.duration ? el("span", { class: "dur", text: d.duration }) : null),
      daTitleEl(d, "news", img),
      el("div", { class: "m ch", text: d.channel || "", title: d.channel || "" }),
      el("div", { class: "m", text: [d.views, d.age].filter(Boolean).join(" · ") }));
  }
  // Row with YouTube-style round chevron buttons at each end; each shows only when it can scroll that way.
  function chevron(dir) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("width", "24"); svg.setAttribute("height", "24"); svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", dir < 0 ? "M14.96 18.96 8 12l6.96-6.96 1.42 1.42L10.84 12l5.54 5.54z" : "m9.04 18.96-1.42-1.42L13.16 12 7.62 6.46l1.42-1.42L16 12z");
    p.setAttribute("fill", "currentColor");
    svg.append(p);
    return svg;
  }
  function scroller(row, collapsed) {
    // Scroll by a whole page of cards and land exactly on a card edge (no half-cut card on the left).
    const step = dir => {
      const card = row.firstElementChild;
      if (!card) return;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 16;
      const unit = card.getBoundingClientRect().width + gap;
      const perPage = Math.max(1, Math.floor((row.clientWidth + gap) / unit));
      const idx = Math.round(row.scrollLeft / unit) + dir * perPage;
      row.scrollTo({ left: Math.max(0, idx * unit), behavior: document.hidden ? "auto" : "smooth" });
    };
    const prev = el("button", { class: "nav prev", "aria-label": "Scroll left", title: "Previous", onclick: () => step(-1) }, chevron(-1));
    const next = el("button", { class: "nav next", "aria-label": "Scroll right", title: "Next", onclick: () => step(1) }, chevron(1));
    const wrap = el("div", { class: "rowwrap" + (collapsed ? " collapsed" : "") }, row, prev, next);
    const update = () => {
      const l = row.scrollLeft > 4, r = row.scrollLeft + row.clientWidth < row.scrollWidth - 4;
      prev.classList.toggle("on", l); next.classList.toggle("on", r);
      wrap.style.setProperty("--fl", l ? 1 : 0); wrap.style.setProperty("--fr", r ? 1 : 0);
      const th = row.querySelector(".thumb");
      if (th) wrap.style.setProperty("--navtop", th.offsetHeight / 2 + "px"); // centre on the thumbnails
    };
    row.addEventListener("scroll", update, { passive: true });
    new ResizeObserver(update).observe(row);
    new IntersectionObserver(update).observe(row);
    requestAnimationFrame(update);
    setTimeout(update, 50); setTimeout(update, 1000); // rAF never fires in background tabs
    return wrap;
  }
  function section(name, title, key, items, makeCard, emptyText, extra) {
    const collapsed = LS.read(key, false);
    const s = el("section", {},
      el("div", { class: "hdr" },
        el("h2", { text: title + (items.length ? ` · ${items.length}` : "") }),
        el("button", { class: "ctl fold", title: collapsed ? "Show row" : "Hide row", "aria-label": `${collapsed ? "Show" : "Hide"} the ${title} row`, "aria-expanded": String(!collapsed), onclick: () => { LS.write(key, !collapsed); render(); } }, icon("fold")),
        extra || null,
        Rows.button(name, icon("sliders"))),
      items.length
        ? scroller(el("div", { class: "row" }, items.map(makeCard)), collapsed)
        : el("div", { class: collapsed ? "empty collapsed" : "empty" }, emptyText));
    Rows.apply(s, name);
    return s;
  }
  const contentSig = () => JSON.stringify([alive(), discoverLoaded, settings.news, settings.discover, refreshing, refreshNote, news.slice(0, NEWS_MAX).map(n => n.id), discover.slice(0, DISC_MAX).map(d => d.id), LS.read("yth:newsCollapsed", false), LS.read("yth:discCollapsed", false)]);
  function render() {
    if (!isHome()) return;
    loadBrand();
    const grid = document.querySelector('ytd-browse[page-subtype="home"] ytd-rich-grid-renderer');
    const contents = grid && grid.querySelector(":scope > #contents");
    if (!grid || !contents) return;
    if (!host || !host.isConnected || host.nextElementSibling !== contents) {
      host?.remove();
      host = el("yth-news");
      document.documentElement.dataset.ythHosts = String(+(document.documentElement.dataset.ythHosts || 0) + 1);
      host.attachShadow({ mode: "open" });
      contents.before(host);
    }
    const root = host.shadowRoot;
    const sig = contentSig();
    if (sig === host.dataset.sig && root.childElementCount) {
      // Same videos: keep the DOM (scroll position, open popover) and only refresh the numbers.
      const pop = root.getElementById("yth-stats");
      if (pop) { const d = statsData(); pop.replaceChildren(...statsRows(d.total, d.rows, d.s)); }
      return;
    }
    host.dataset.sig = sig;
    host.dataset.builds = String(+(host.dataset.builds || 0) + 1);
    const keep = [...root.querySelectorAll(".row")].map(r => r.scrollLeft);
    const openPanel = root.querySelector("#yth-look:popover-open")?.dataset.row;
    root.replaceChildren(
      el("style", { text: CSS + Rows.css }),
      settings.news ? section("news", "News", "yth:newsCollapsed", news.slice(0, NEWS_MAX), newsCard, "No unseen news right now.", statsInfo()) : "",
      settings.discover ? section("discover", "Discover", "yth:discCollapsed", discover.slice(0, DISC_MAX), discoverCard, !alive() ? updatedNote() : discoverLoaded ? "Nothing here yet. New videos are looked for every 4 hours, or when you press ↻." : "Loading…", refreshBtn()) : "");
    root.querySelectorAll(".dcard a.yth-card").forEach(c => dio.observe(c));
    root.querySelectorAll(".row").forEach((r, i) => { if (keep[i]) r.scrollLeft = keep[i]; });
    if (openPanel) root.querySelector(`section[data-row="${openPanel}"] [aria-haspopup="dialog"]`)?.click(); // the rebuild removed it
  }

  onSettings = render;
  // A new look restyles the rows where they are, so the scroll position and the open panel survive.
  Rows.start(() => {
    host?.shadowRoot.querySelectorAll("section").forEach(s => { Rows.apply(s, s.dataset.row); s.querySelector(".row")?.dispatchEvent(new Event("scroll")); });
    updateCards(); loadBrand();
  });

  // The popup shows what was hidden on the last home load.
  let statsTimer = null;
  const saveStats = () => { clearTimeout(statsTimer); statsTimer = setTimeout(() => { const d = statsData(); try { chrome.storage.local.set({ lastHome: { t: Date.now(), total: d.total, rows: d.rows } }); } catch {} }, 1500); };

  window.addEventListener("message", e => {
    const m = e.data;
    if (e.source !== window || !m || m.source !== "yth-main" || !m.news) return;
    if (m.type === "reset") { news = []; counted = new Set(); stats = { ...m.stats }; discShown = new Set(); loadDiscover(false); }
    else if (stats) for (const k of Object.keys(m.stats)) stats[k] = (stats[k] || 0) + m.stats[k];
    const have = new Set(news.map(n => n.id));
    for (const n of m.news) if (!have.has(n.id)) news.push(n);
    news.sort((a, b) => (a.ageH ?? 1e6) - (b.ageH ?? 1e6)); // newest first, stable across refreshes
    render();
    setTimeout(render, 300);
    saveStats();
  });

  // ---------- continuation nudge ----------
  // YouTube loads more on CONTINUATION_TRIGGER_ON_ITEM_SHOWN, i.e. when the spinner *enters* view.
  // After filtering, page 1 can be so short that the spinner is already on screen at load and the
  // page can't scroll, so it never "enters" and the feed stalls. Re-show it to fire the trigger.
  const nudged = new WeakMap(); // continuation element -> { since, tries }
  setInterval(() => {
    if (!isHome() || document.visibilityState !== "visible") return;
    const c = document.querySelector('ytd-browse[page-subtype="home"] ytd-rich-grid-renderer > #contents > ytd-continuation-item-renderer');
    if (!c) return;
    const r = c.getBoundingClientRect();
    if (!r.height || r.top > innerHeight || r.bottom < 0) return;
    const n = c.parentElement.childElementCount; // YouTube may reuse the element; reset when the page grew
    let st = nudged.get(c);
    if (!st || st.n !== n) nudged.set(c, (st = { since: Date.now(), tries: 0, n }));
    if (st.tries >= 5 || Date.now() - st.since < 1500) return;
    st.tries++; st.since = Date.now();
    c.style.display = "none";
    requestAnimationFrame(() => requestAnimationFrame(() => { c.style.display = ""; }));
  }, 500);

  function onNav() {
    trackWatch();
    if (isHome()) { counted = new Set(); loadDiscover(false); setTimeout(() => { render(); observeCards(); }, 50); }
  }
  document.addEventListener("yt-navigate-finish", onNav);
  document.addEventListener("yt-page-data-updated", () => isHome() && render());
  document.addEventListener("DOMContentLoaded", onNav);
})();
