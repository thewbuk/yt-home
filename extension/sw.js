// yt-home service worker: the only part that talks to the discovery server.
// (A youtube.com page can't fetch a LAN address because of Private Network Access; the extension can.)
// Default: a server on this computer. server.local.js (written by tools/discover/deploy.sh, gitignored) points it at
// another machine: { url, token, name }.
try { importScripts("server.local.js"); } catch {}
const { url: SERVER, token: TOKEN, name: NAME } = { url: "http://127.0.0.1:7777", token: "", name: "the server", ...self.YTH_SERVER };
function api(path, init = {}) {
  return fetch(SERVER + path, { cache: "no-store", signal: AbortSignal.timeout(15000), ...init, headers: { ...init.headers, authorization: `Bearer ${TOKEN}` } });
}
async function health() {
  try {
    const r = await api("/health", { signal: AbortSignal.timeout(5000) });
    if (r.status === 401) return { ok: false, reason: "token", name: NAME };
    const { readingSince = 0 } = await chrome.storage.session.get("readingSince");
    return { ...(await r.json()), name: NAME, reading: Date.now() - readingSince < 90e3 };
  } catch { return { ok: false, reason: "unreachable", name: NAME }; }
}

// "Find more" in the popup. It lives here so closing the popup doesn't cancel it. Only a signed-in YouTube tab can
// read the history; without one the server uses the lists it already has.
async function refreshAll() {
  await chrome.storage.session.set({ readingSince: Date.now() });
  try {
    const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*", discarded: false });
    for (const t of tabs) {
      const r = await Promise.race([chrome.tabs.sendMessage(t.id, { type: "popup:sync" }).catch(() => undefined), new Promise(res => setTimeout(() => res(null), 60e3))]);
      if (r !== undefined) break; // undefined = a tab without a live content script, try the next one
    }
    return await (await api("/run?fresh=1", { method: "POST" })).json();
  } catch { return { ok: false }; }
  finally { await chrome.storage.session.remove("readingSince"); }
}

// The server has no Google session, so a signed-in YouTube tab reads history and subscriptions for it (main.js).
// One tab at a time, at most hourly; the whole history weekly.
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
    const r = await api("/account", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
    return await r.json();
  } catch (e) { return { ok: false, error: String(e) }; }
  finally { await chrome.storage.session.remove("syncLock"); }
}

async function getFeed() {
  try {
    const r = await api("/feed?n=40");
    if (!r.ok) throw new Error(String(r.status));
    const feed = await r.json();
    await chrome.storage.local.set({ discoverFeed: feed, discoverAt: Date.now() });
    return feed;
  } catch {
    const { discoverFeed } = await chrome.storage.local.get("discoverFeed");
    return { items: [], ...discoverFeed, offline: true }; // server down: last good feed
  }
}

async function postEvents(events) {
  const { pendingEvents = [] } = await chrome.storage.local.get("pendingEvents");
  const all = pendingEvents.concat(events).slice(-2000);
  try {
    const r = await api("/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(all.map(e => ({ t: new Date().toISOString(), ...e }))) });
    if (!r.ok) throw new Error(String(r.status));
    await chrome.storage.local.set({ pendingEvents: [] });
  } catch {
    await chrome.storage.local.set({ pendingEvents: all }); // retry with the next batch
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "discover:get") { getFeed().then(reply); return true; }
  if (msg?.type === "discover:run") {
    api("/run?fresh=1", { method: "POST" }).then(r => r.json()).then(reply, () => reply({ ok: false }));
    return true;
  }
  if (msg?.type === "discover:health") {
    health().then(reply);
    return true;
  }
  if (msg?.type === "discover:refresh") { refreshAll().then(reply); return true; }
  if (msg?.type === "account:due") { accountDue(msg.force).then(reply, () => reply(null)); return true; }
  if (msg?.type === "account:save") { accountSave(msg.data).then(reply); return true; }
  if (msg?.type === "discover:events" && Array.isArray(msg.events)) { postEvents(msg.events).then(() => reply({ ok: true })); return true; }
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
