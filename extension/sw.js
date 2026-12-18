// yt-home service worker. It gets the Discover picks from wherever you chose to run Discover (the Setup page in the popup):
//   browser   here, with the engine built into the extension (local.js)
//   computer  the server from tools/discover on this machine, http://127.0.0.1:7777
//   server    the same server on another machine, with a token
// A youtube.com page can't fetch a LAN address (Private Network Access); the extension can.
importScripts("store.js", "engine.js", "local.js");
// Written by tools/discover/deploy.sh, gitignored: { url, token, name }. Until you choose something else, it is where Discover runs.
try { importScripts("server.local.js"); } catch {}
const Store = self.YTH_STORE, LOCAL = self.YTH_LOCAL;
const COMPUTER = { mode: "computer", url: "http://127.0.0.1:7777", token: "", name: "this computer" };
const DEPLOYED = self.YTH_SERVER && { mode: "server", name: "the server", token: "", ...self.YTH_SERVER };
async function place() {
  const p = await Store.get("place") ?? DEPLOYED ?? { mode: "browser" };
  return p.mode === "server" && p.url === DEPLOYED?.url ? DEPLOYED : p; // deploy.sh may have renewed the token
}

// ---------- a discovery server, with the same calls as YTH_LOCAL ----------
function remote({ url, token, name }) {
  const api = (path, init = {}) => fetch(url + path, { cache: "no-store", signal: AbortSignal.timeout(15000), ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } });
  const post = async (path, body) => (await api(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
  return {
    async health() {
      try {
        const r = await api("/health", { signal: AbortSignal.timeout(5000) });
        if (r.status === 401) return { ok: false, reason: "token" };
        const h = await r.json();
        return h?.ok && "feedAt" in h ? h : { ok: false, reason: "other" }; // something else is on this port
      } catch { return { ok: false, reason: "unreachable" }; }
    },
    async feed(n) { const r = await api(`/feed?n=${n}`); if (!r.ok) throw new Error(String(r.status)); return r.json(); },
    run: async fresh => (await api(`/run${fresh ? "?fresh=1" : ""}`, { method: "POST" })).json(),
    async events(list) { const r = await post("/events", list); if (!r.ok) throw new Error(r.error); },
    account: data => post("/account", data),
    setRanker: ranker => post("/settings", { ranker }),
    async topics() { const r = await api("/topics"); return r.ok ? r.json() : { ok: false, reason: r.status === 404 ? "old" : "other" }; },
    setTopics: body => post("/topics", body),
    name,
  };
}
const backend = async () => { const p = await place(); return p.mode === "browser" ? { ...LOCAL, name: "this browser" } : remote(p); };

async function health() {
  const [p, b] = [await place(), await backend()];
  const { readingSince = 0, historyProblem = false } = await chrome.storage.session.get(["readingSince", "historyProblem"]);
  return { ...(await b.health()), mode: p.mode, name: b.name, reading: Date.now() - readingSince < 90e3, historyProblem };
}

// "Find more" in the popup. It lives here so closing the popup doesn't cancel it. Only a signed-in YouTube tab can
// read the history; without one the lists from last time are used.
async function refreshAll() {
  await chrome.storage.session.set({ readingSince: Date.now() });
  try {
    const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*", discarded: false });
    for (const t of tabs) {
      const r = await Promise.race([chrome.tabs.sendMessage(t.id, { type: "popup:sync" }).catch(() => undefined), new Promise(res => setTimeout(() => res(null), 60e3))]);
      if (r !== undefined) break; // undefined = a tab without a live content script, try the next one
    }
    const p = await place();
    if (p.mode === "browser" && !tabs.length) return { ok: false, reason: "tab" };
    return await (await backend()).run(true);
  } catch { return { ok: false }; }
  finally { await chrome.storage.session.remove("readingSince"); }
}

// A signed-in YouTube tab reads history and subscriptions (main.js). One tab at a time, at most hourly; the whole history weekly.
const SYNC_EVERY = 3600e3, FULL_EVERY = 7 * 86400e3;
async function accountDue(force) {
  const h = await health();
  if (!h.ok) return null;
  const { syncLock = 0 } = await chrome.storage.session.get("syncLock");
  if (Date.now() - syncLock < 90e3) return null;
  const a = h.account;
  if (!force && a && Date.now() - a.at < SYNC_EVERY) return null;
  await chrome.storage.session.set({ syncLock: Date.now() });
  return { full: !!force || !a || Date.now() - a.fullAt > FULL_EVERY };
}
async function accountSave(data) {
  try {
    const r = await (await backend()).account(data);
    await chrome.storage.session.set({ historyProblem: !r.ok && /history items/.test(r.error || "") });
    // the names of the channels you subscribe to, for the News channels page to suggest
    const names = (data?.channels || []).map(c => c?.channelRenderer?.title?.simpleText).filter(Boolean);
    if (names.length) await chrome.storage.local.set({ subscribedNames: [...new Set(names)].sort((a, b) => a.localeCompare(b)) });
    return r;
  } catch (e) { return { ok: false, error: String(e) }; }
  finally { await chrome.storage.session.remove("syncLock"); }
}

async function getFeed() {
  try {
    const feed = await (await backend()).feed(40);
    await chrome.storage.local.set({ discoverFeed: feed, discoverAt: Date.now() });
    return feed;
  } catch {
    const { discoverFeed } = await chrome.storage.local.get("discoverFeed");
    return { items: [], ...discoverFeed, offline: true }; // server down: last good feed
  }
}

async function postEvents(events) {
  const { pendingEvents = [] } = await chrome.storage.local.get("pendingEvents");
  const all = pendingEvents.concat(events).slice(-2000).map(e => ({ t: new Date().toISOString(), ...e }));
  try {
    await (await backend()).events(all);
    await chrome.storage.local.set({ pendingEvents: [] });
  } catch {
    await chrome.storage.local.set({ pendingEvents: all }); // retry with the next batch
  }
}

// ---------- the Setup page ----------
/** "192.168.1.20", "pi.local" or a whole address -> http://host:7777. The port is fixed in the manifest. */
function serverUrl(text) {
  try {
    const u = new URL(/^\w+:\/\//.test(text.trim()) ? text.trim() : "http://" + text.trim());
    return u.protocol === "http:" && (!u.port || u.port === "7777") && /^[\w.-]+$|^\[[\da-f:]+\]$/i.test(u.hostname) ? `http://${u.hostname}:7777` : null;
  } catch { return null; }
}
const setup = {
  async get() {
    const p = await place(), saved = await Store.get("server") ?? DEPLOYED ?? {};
    return { mode: p.mode, host: saved.url ? new URL(saved.url).hostname : "", hasToken: !!saved.token, hasKey: Object.fromEntries(await Promise.all(Object.keys(self.YTH_ENGINE.KEYED).map(async k => [k, !!(await Store.get("key:" + k))]))), health: await health() }; // never the token or the key themselves
  },
  /** Moves Discover somewhere else. A server has to answer first; until it does, nothing changes. */
  async place({ mode, host, token }) {
    let next = { mode: "browser" };
    if (mode === "computer") next = COMPUTER;
    if (mode === "server") {
      const saved = await Store.get("server") ?? DEPLOYED ?? {}, url = serverUrl(host || "");
      if (!url) return { ok: false, reason: "address" };
      next = { mode, url, token: token || (saved.url === url ? saved.token : "") || "", name: saved.url === url && saved.name || new URL(url).hostname };
    }
    if (mode !== "browser") {
      const h = await remote(next).health();
      if (!h.ok) return h;
      if (mode === "server") await Store.set("server", next);
    }
    const before = await place();
    await Store.set("place", next);
    if (before.mode !== next.mode || before.url !== next.url) await chrome.storage.local.remove("discoverFeed"); // the old place's picks
    return { ok: true };
  },
  /** Saves, or with no key removes, the API key for "claude-api" or "openai". It is checked first, which costs nothing. */
  async key({ ranker, key }) {
    if (!(ranker in self.YTH_ENGINE.KEYED)) return { ok: false, reason: "other" };
    if (!key) { await Store.set("key:" + ranker, null); return { ok: true }; }
    const reason = await self.YTH_ENGINE.checkKey(ranker, key);
    if (reason) return { ok: false, reason };
    await Store.set("key:" + ranker, key);
    await LOCAL.setRanker(ranker);
    return { ok: true };
  },
  ranker: async ({ ranker }) => (await backend()).setRanker(ranker),
  topics: async () => { try { return await (await backend()).topics(); } catch { return { ok: false, reason: "unreachable" }; } },
  setTopics: async ({ removed, added }) => { try { return await (await backend()).setTopics({ removed, added }); } catch { return { ok: false, reason: "unreachable" }; } },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "discover:get") { getFeed().then(reply); return true; }
  if (msg?.type === "discover:run") { backend().then(b => b.run(true)).then(reply, () => reply({ ok: false })); return true; }
  if (msg?.type === "discover:health") { health().then(reply, () => reply({ ok: false, reason: "other" })); return true; }
  if (msg?.type === "discover:refresh") { refreshAll().then(reply); return true; }
  if (msg?.type === "account:due") { accountDue(msg.force).then(reply, () => reply(null)); return true; }
  if (msg?.type === "account:save") { accountSave(msg.data).then(reply); return true; }
  if (msg?.type === "discover:events" && Array.isArray(msg.events)) { postEvents(msg.events).then(() => reply({ ok: true })); return true; }
  const set = sender.url?.startsWith(chrome.runtime.getURL("")) && /^setup:/.test(msg?.type) && setup[msg.type.slice(6)]; // from the popup only, never from a page
  if (set) { set(msg).then(reply, () => reply({ ok: false, reason: "other" })); return true; }
});

// ---- DeArrow for yt-home's own cards (News / Discover) -------------------------------------
// DeArrow only rewrites YouTube's cards, not ours, so we ask its public API ourselves.
const DA_TTL = 6 * 3600e3;
function pickBranding(j) {
  if (!j) return null;
  const ok = x => x && !x.original && (x.locked || x.votes >= 0);
  const t = (j.titles || []).find(ok);
  const th = (j.thumbnails || []).find(ok);
  return { title: t ? t.title : null, time: th && typeof th.timestamp === "number" ? th.timestamp : null, randomTime: j.randomTime ?? null, dur: j.videoDuration ?? null };
}
async function dearrow(ids) {
  const { dearrowCache = {} } = await chrome.storage.local.get("dearrowCache");
  const now = Date.now();
  const need = [...new Set(ids)].filter(id => !(dearrowCache[id] && now - dearrowCache[id].t < DA_TTL)).slice(0, 60);
  await Promise.all(need.map(async id => {
    try {
      const r = await fetch(`https://sponsor.ajay.app/api/branding?videoID=${encodeURIComponent(id)}`);
      // 404 = nothing submitted, but the JSON body still carries randomTime/videoDuration
      const j = (r.headers.get("content-type") || "").includes("json") ? await r.json().catch(() => null) : null;
      dearrowCache[id] = { t: now, d: pickBranding(j) };
    } catch {}
  }));
  const keys = Object.keys(dearrowCache);
  if (keys.length > 800) keys.sort((a, b) => dearrowCache[a].t - dearrowCache[b].t).slice(0, keys.length - 800).forEach(k => delete dearrowCache[k]);
  await chrome.storage.local.set({ dearrowCache });
  return Object.fromEntries(ids.map(id => [id, dearrowCache[id]?.d ?? null]));
}
// Switches the DeArrow extension itself on or off (optional "management" permission, asked for in the popup).
async function switchDeArrow(on) {
  try { await chrome.management.setEnabled("enamippconapkdmgfgjchkhakpfinmaj", on); } catch { return { ok: false }; }
  for (const t of await chrome.tabs.query({ url: "https://www.youtube.com/" })) chrome.tabs.reload(t.id); // the home page only, never a video
  setTimeout(() => chrome.action.openPopup().catch(() => {}), 500); // the toolbar change closes our popup
  return { ok: true };
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "dearrow:switch" && !sender.tab) { switchDeArrow(!!msg.on).then(reply); return true; }
  if (msg?.type === "dearrow:get" && Array.isArray(msg.ids)) { dearrow(msg.ids).then(reply); return true; }
});
