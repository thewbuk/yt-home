// yt-home MAIN-world hook: filters YouTube's home feed JSON before YouTube renders it.
// Covers the first load (ytInitialData), logo clicks / back to home (fetch /youtubei/v1/browse)
// and infinite scroll (continuations). State lives in youtube.com localStorage, shared with content.js.
(function () {
  "use strict";
  if (window.__ythMain) return;
  window.__ythMain = true;
  const Y = window.YTH;
  if (!Y) { console.warn("[yt-home] filter.js missing"); return; }

  const LS = {
    read(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  };
  // The built-in news channels, with your changes from the popup ("yth:news", written by content.js).
  function newsChannels() {
    const { added = [], removed = [] } = LS.read("yth:news", {}), gone = new Set(removed.map(n => n.toLowerCase()));
    return [...Y.DEFAULTS.newsChannels.filter(n => !gone.has(n.toLowerCase())), ...added];
  }
  const cfg = () => Object.assign({}, Y.DEFAULTS, { newsChannels: newsChannels() }, LS.read("yth:cfg", {}));
  if (LS.read("yth:off", false)) { console.info("[yt-home] disabled (localStorage yth:off)"); return; }

  let session = Y.newSession();
  // Subscriptions pool: cards from the subscriptions feed (same lockupViewModel format as home),
  // used to top up pages once YouTube's own home pool runs dry. Cached in localStorage.
  const SUBS_KEY = 'yth:subs', SUBS_TTL = 10 * 60e3, SUBS_MAX = 150;
  let pool = (LS.read(SUBS_KEY, null) || {}).items || [];
  let subsTok = null; // continuation of the subscriptions feed (in memory only)
  let extending = false;
  // Pull the next page of the subscriptions feed when the pool is nearly used up.
  async function extendPool() {
    if (extending || !subsTok) return;
    extending = true;
    try {
      const more = await browse({ continuation: subsTok });
      let add = [];
      for (const a of Y.continuationArrays(more)) add = add.concat(a.continuationItems);
      subsTok = Y.continuationTokens(add)[0] || null;
      add = add.filter(i => i.richItemRenderer && i.richItemRenderer.content && i.richItemRenderer.content.lockupViewModel);
      pool = pool.concat(add);
      log('extend', { n: add.length, pool: pool.length });
    } catch (e) { console.warn('[yt-home] extend failed', e); }
    finally { extending = false; }
  }
  async function authHeaders() {
    const c = document.cookie;
    const sapisid = (c.match(/(?:^|;\s*)SAPISID=([^;]+)/) || c.match(/__Secure-3PAPISID=([^;]+)/) || [])[1];
    const h = { 'content-type': 'application/json', 'x-youtube-client-name': '1', 'x-youtube-client-version': window.ytcfg?.get('INNERTUBE_CLIENT_VERSION') || '2.20261201', 'x-goog-authuser': String(window.ytcfg?.get('SESSION_INDEX') ?? 0), 'x-origin': location.origin };
    if (sapisid) {
      const ts = Math.floor(Date.now() / 1000);
      const dig = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(ts + ' ' + sapisid + ' ' + location.origin));
      h.authorization = 'SAPISIDHASH ' + ts + '_' + [...new Uint8Array(dig)].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return h;
  }
  async function browse(body) {
    const r = await origFetch.call(window, '/youtubei/v1/browse?prettyPrint=false', { method: 'POST', credentials: 'include', headers: await authHeaders(), body: JSON.stringify(Object.assign({ context: window.ytcfg.get('INNERTUBE_CONTEXT') }, body)) });
    if (!r.ok) throw new Error('browse ' + r.status);
    return r.json();
  }
  // Reads the signed-in lists the server needs to pick Discover videos. It runs here because this page is already
  // signed in. It passes on video and channel cards and leaves out cookies and headers.
  async function readAccount(full) {
    if (!window.ytcfg?.get?.("LOGGED_IN")) throw new Error("signed out of YouTube");
    const cards = (o, keys) => { const out = []; JSON.stringify(o, (k, v) => { if (v && keys.includes(k)) { out.push({ [k]: v }); return undefined; } return v; }); return out; };
    const VIDEO = ["videoRenderer", "lockupViewModel"];
    const pages = async (browseId, max, keys) => {
      let j = await browse({ browseId }), out = cards(j, keys);
      for (let i = 1; i < max; i++) {
        let tok = null;
        JSON.stringify(j, (k, v) => { if (k === "continuationCommand" && v && v.token) tok = v.token; return v; });
        if (!tok) break;
        // a short pause between pages, but not in a background tab: the browser slows timers there to about one a minute
        if (!document.hidden) await new Promise(r => setTimeout(r, 400 + Math.random() * 400));
        j = await browse({ continuation: tok });
        out = out.concat(cards(j, keys));
      }
      return out;
    };
    const soft = p => p.catch(() => []); // the history is essential, the other lists are not
    return {
      full,
      history: await pages("FEhistory", full ? 4 : 1, VIDEO),
      channels: await soft(pages("FEchannels", 8, ["channelRenderer"])),
      home: await soft(pages("FEwhat_to_watch", 1, VIDEO)),
      subsFeed: await soft(pages("FEsubscriptions", 2, VIDEO)),
      watchLater: await soft(pages("VLWL", 1, [...VIDEO, "playlistVideoRenderer"])),
    };
  }
  window.addEventListener("message", e => {
    const m = e.data;
    if (e.source !== window || !m || m.source !== "yth-content" || m.type !== "account-read") return;
    readAccount(!!m.full).then(data => post("account", { data }), err => post("account", { error: err.message }));
  });
  let subsBusy = false;
  async function refreshSubs(force) {
    const cached = LS.read(SUBS_KEY, null);
    if (subsBusy || (!force && cached && Date.now() - cached.t < SUBS_TTL && subsTok) || !window.ytcfg?.get) return;
    subsBusy = true;
    try {
      const first = await browse({ browseId: 'FEsubscriptions' });
      const grid = Y.homeGrid(first);
      let items = grid ? grid.contents : [];
      const tok = Y.continuationTokens(items)[0];
      let next = null;
      if (tok) { const more = await browse({ continuation: tok }); let add = []; for (const a of Y.continuationArrays(more)) add = add.concat(a.continuationItems); next = Y.continuationTokens(add)[0] || null; items = items.concat(add); }
      items = items.filter(i => i.richItemRenderer && i.richItemRenderer.content && i.richItemRenderer.content.lockupViewModel);
      // The cache is trimmed (localStorage is ~5 MB) and carries no cursor; the in-memory pool keeps everything + the cursor.
      try { localStorage.setItem(SUBS_KEY, JSON.stringify({ t: Date.now(), items: items.slice(0, SUBS_MAX) })); }
      catch { try { localStorage.setItem(SUBS_KEY, JSON.stringify({ t: Date.now(), items: items.slice(0, 60) })); } catch {} }
      // Swap in right away: the feed is chronological, so indices stay roughly aligned and session dedupe covers overlap.
      const wasEmpty = !pool.length;
      pool = items; subsTok = next;
      if (wasEmpty) newsFromPool();
      log('subs', { n: items.length });
    } catch (e) { console.warn('[yt-home] subscriptions fetch failed', e); }
    finally { subsBusy = false; }
  }
  // First-ever run had no pool yet: send the news found in it without touching the grid.
  function newsFromPool() {
    if (!/^\/?$/.test(location.pathname)) return;
    const state = { seen: LS.read('yth:seen', {}), watched: LS.read('yth:watched', {}), session };
    session.fresh = true;
    const res = Y.filterItems([], Object.assign(cfg(), { pageSize: 0, minPerPage: 0 }), state, pool);
    post('more', { news: res.news, stats: {} });
  }
  function log(kind, data) { const l = (window.__ythLog ||= []); l.push(Object.assign({ t: Date.now(), kind }, data)); if (l.length > 50) l.shift(); }
  const homeTokens = new Set();
  const post = (type, data) => window.postMessage({ source: "yth-main", type, ...data }, location.origin);

  function run(items, isInitial) {
    if (isInitial) { session = Y.newSession(); homeTokens.clear(); setTimeout(() => refreshSubs(false), 1500); }
    const state = { seen: LS.read("yth:seen", {}), watched: LS.read("yth:watched", {}), session };
    const res = Y.filterItems(items, cfg(), state, pool);
    Y.continuationTokens(res.items).forEach(t => homeTokens.add(t));
    if (session.poolIdx > pool.length - 40) extendPool();
    post(isInitial ? "reset" : "more", { news: res.news, stats: res.stats });
    console.debug("[yt-home]", isInitial ? "home" : "more", res.stats);
    log(isInitial ? 'home' : 'more', Object.assign({ n: items.length, pool: pool.length }, res.stats));
    return res.items;
  }

  // YouTube's top-of-home banners ("Melt into raclette season", masthead ads, doodles).
  function stripPromos(grid) { if (cfg().hideShelves) { delete grid.masthead; delete grid.bigYoodle; } }

  function patchInitial(data) {
    try {
      const grid = data && Y.homeGrid(data);
      if (grid && /^\/?$/.test(location.pathname)) { stripPromos(grid); grid.contents = run(grid.contents, true); }
    } catch (e) { console.warn("[yt-home] initial patch failed", e); }
    return data;
  }

  // 1. First load: trap the ytInitialData assignment.
  if (window.ytInitialData) patchInitial(window.ytInitialData);
  else {
    let _d;
    try {
      Object.defineProperty(window, "ytInitialData", {
        configurable: true, enumerable: true,
        get: () => _d,
        set: v => { _d = patchInitial(v); },
      });
    } catch (e) { console.warn("[yt-home] cannot trap ytInitialData", e); }
  }

  // 2. SPA navigation + continuations: wrap fetch.
  const origFetch = window.fetch;
  // YouTube gzips request bodies (2026), so read bytes and inflate when needed.
  async function bodyText(input, init) {
    try {
      let b = init && init.body != null ? init.body : input instanceof Request ? await input.arrayBuffer() : null;
      if (b == null) return "";
      if (typeof b === "string") return b;
      if (b instanceof Blob) b = await b.arrayBuffer();
      const u8 = b instanceof ArrayBuffer ? new Uint8Array(b) : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : null;
      if (!u8) return "";
      if (u8[0] === 0x1f && u8[1] === 0x8b) {
        return await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
      }
      return new TextDecoder().decode(u8);
    } catch (e) { console.debug("[yt-home] body read failed", e); }
    return "";
  }
  window.fetch = new Proxy(origFetch, {
    apply(target, self, args) {
      const [input, init] = args;
      const url = input instanceof Request ? input.url : String(input);
      if (!url.includes("/youtubei/v1/browse")) return Reflect.apply(target, self, args);
      // Read the body BEFORE the real fetch consumes a Request's stream.
      const bodyP = bodyText(input instanceof Request ? input.clone() : input, init);
      const p = Reflect.apply(target, self, args);
      return Promise.all([p, bodyP]).then(async ([res, body]) => {
        const isHome = body.includes('"FEwhat_to_watch"');
        let tok = null;
        if (!isHome) { try { tok = JSON.parse(body).continuation; } catch {} }
        const isMore = tok && homeTokens.has(tok);
        if (!isHome && !isMore) return res;
        try {
          const json = await res.clone().json();
          if (isHome) { const grid = Y.homeGrid(json); if (grid) { stripPromos(grid); grid.contents = run(grid.contents, true); } }
          else for (const a of Y.continuationArrays(json)) a.continuationItems = run(a.continuationItems, false);
          const headers = new Headers(res.headers); headers.delete("content-length"); headers.delete("content-encoding");
          return new Response(JSON.stringify(json), { status: res.status, statusText: res.statusText, headers });
        } catch (e) { console.warn("[yt-home] browse patch failed", e); return res; }
      });
    },
  });
  // Commands from yt-home's own cards (⋮ menu): run them through YouTube itself, so Share, Save to
  // playlist and Watch later use YouTube's real dialogs, toasts and auth.
  const YT_CMDS = {
    share: id => ({ commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: "/youtubei/v1/share/get_share_panel" } },
      shareEntityServiceEndpoint: { serializedShareEntity: btoa(String.fromCharCode(0x0a, id.length, ...new TextEncoder().encode(id))),
        commands: [{ openPopupAction: { popup: { unifiedSharePanelRenderer: { showLoadingSpinner: true } }, popupType: "DIALOG", beReused: true } }] } }),
    watchLater: id => ({ commandMetadata: { webCommandMetadata: { sendPost: true, apiUrl: "/youtubei/v1/browse/edit_playlist" } },
      playlistEditEndpoint: { playlistId: "WL", actions: [{ addedVideoId: id, action: "ACTION_ADD_VIDEO" }] } }),
    // Same sheet YouTube's own ⋮ > Save opens; params = protobuf {101: {1: videoId}}, base64url.
    playlist: id => ({ commandMetadata: { interactionLoggingCommandMetadata: { screenVisualElement: { uiType: 264491 } } },
      showSheetCommand: { panelLoadingStrategy: { requestTemplate: { panelId: "PAadd_to_playlist",
        params: encodeURIComponent(btoa(String.fromCharCode(0xfa, 0x06, id.length + 2, 0x0a, id.length, ...new TextEncoder().encode(id))).replace(/\+/g, "-").replace(/\//g, "_")) }, screenVe: 264491 },
        contextualSheetPresentationConfig: { expandToFullWidth: true } } }),
  };
  window.addEventListener("message", e => {
    const m = e.data;
    if (e.source !== window || !m || m.source !== "yth-content" || m.type !== "yt-cmd" || !YT_CMDS[m.cmd] || !/^[\w-]{11}$/.test(m.id || "")) return;
    // ytd-app resolves any command; the element is the anchor for popups (the Save sheet opens under our ⋮).
    const anchor = document.querySelector("yth-news")?.shadowRoot?.querySelector("[data-yth-anchor]") || document.querySelector("ytd-rich-grid-renderer");
    const app = document.querySelector("ytd-app");
    const cmd = YT_CMDS[m.cmd](m.id);
    if (app && typeof app.handleCommandWithCommandHandler === "function") app.handleCommandWithCommandHandler(cmd, anchor);
    else anchor && anchor.dispatchEvent(new CustomEvent("yt-action", { bubbles: true, composed: true,
      detail: { actionName: "yt-service-request", optionalAction: false, args: [anchor, cmd], returnValue: [] } }));
  });
})();
