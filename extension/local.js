// Discover inside the browser, for people without a server. It answers the same calls as the server (sw.js picks one) and
// runs the same engine (engine.js). It can only look for videos while a YouTube tab is open, because YouTube refuses
// searches sent by an extension: the tab sends them (content.js, "yt:call"), without your cookies.
{
  const E = self.YTH_ENGINE, Store = self.YTH_STORE;
  const EVERY = 4 * 3600e3, RETRY = 30 * 60e3, HISTORY = { 2: "history", 4: "history" };

  // ---------- searches, through an open YouTube tab ----------
  let noTab = false;
  const within = (p, ms) => Promise.race([p.catch(() => undefined), new Promise(r => setTimeout(r, ms))]);
  async function viaTab(endpoint, body, version) {
    const tabs = (await chrome.tabs.query({ url: "https://www.youtube.com/*", discarded: false })).filter(t => !t.frozen).sort((a, b) => b.active - a.active);
    for (const t of tabs) {
      const r = await within(chrome.tabs.sendMessage(t.id, { type: "yt:call", endpoint, body, version }), 20e3);
      if (!r) continue; // no live content script in this one
      noTab = false;
      if (r.status !== 200) throw new Error(`${endpoint} HTTP ${r.status}`);
      return JSON.parse(r.text);
    }
    noTab = true;
    throw new Error("no YouTube tab open");
  }
  E.setTransport(viaTab);

  function config() {
    const langs = [...new Set((navigator.languages?.length ? navigator.languages : ["en"]).map(l => l.split("-")[0]))];
    const names = new Intl.DisplayNames(["en"], { type: "language" });
    let region = "US";
    try { region = new Intl.Locale(navigator.language).maximize().region || region; } catch {}
    return { region, languages: langs.slice(0, 4).map(l => names.of(l)) };
  }

  // ---------- one run ----------
  let running = false, runStartedAt = null;
  async function start(fresh) {
    if (running) return false;
    running = true;
    const t0 = Date.now();
    runStartedAt = new Date(t0).toISOString();
    // The browser stops an idle worker after 30 seconds. Any extension call resets that clock.
    const awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20e3);
    const done = async (code, reason = "") => {
      clearInterval(awake);
      await Store.set("lastRun", { at: new Date().toISOString(), code, reason, ms: Date.now() - t0 });
      running = false;
    };
    (async () => {
      E.setConfig(config());
      const ranker = await Store.get("ranker"), key = ranker in E.KEYED ? await Store.get("key:" + ranker) : null;
      const r = await E.discover({
        account: await Store.get("account"), events: await Store.get("events", []), state: await Store.get("state", {}), profile: await Store.get("profile"),
        ask: key ? E.askWithKey(ranker, key) : null,
        topics: await Store.get("topics"),
        save: (what, value) => what === "candidates" ? null : Store.set(what, value),
        log: (...a) => console.log(...a),
      }, { reprofile: fresh });
      await Store.set("rankError", r.rankError || null);
      await done(0);
    })().catch(async e => {
      console.warn("[yt-home] search failed:", e);
      await done(e.code || 1, HISTORY[e.code] || (noTab ? "tab" : e.code === 3 ? "youtube" : "other"));
    });
    return true;
  }
  const madeAt = feed => feed ? Date.parse(feed.generatedAt) : 0;
  /** Looks for videos when the picks are 4 hours old. Called whenever a YouTube page asks for them. */
  async function maybeStart() {
    if (running || !(await Store.get("account")) || Date.now() - madeAt(await Store.get("feed")) < EVERY) return;
    const last = await Store.get("lastRun");
    if (last?.code && Date.now() - Date.parse(last.at) < RETRY) return;
    await start(false);
  }

  self.YTH_LOCAL = {
    async health() {
      const [feed, account, lastRun, rankError, ranker, ...keys] = await Promise.all(["feed", "account", "lastRun", "rankError", "ranker", ...Object.keys(E.KEYED).map(k => "key:" + k)].map(k => Store.get(k)));
      const rankers = { ...Object.fromEntries(Object.keys(E.KEYED).map((k, i) => [k, !!keys[i]])), none: true };
      const at = madeAt(feed);
      return { ok: true, feedAt: feed?.generatedAt ?? null, items: feed?.items?.length ?? 0, running, runStartedAt: running ? runStartedAt : null, lastRun, nextRunAt: at ? new Date(Math.max(Date.now(), at + EVERY)).toISOString() : null,
        account: account && { at: account.at, fullAt: account.fullAt, history: account.history.length, subscribed: account.subscribed.length },
        ranker: rankers[ranker] ? ranker : "none", rankers, rankError: rankError ?? "" };
    },
    async feed(n) { maybeStart(); return E.visibleFeed(await Store.get("feed"), await Store.get("events", []), n); },
    run: async fresh => ({ ok: true, started: await start(fresh) }),
    async events(list) { await Store.set("events", (await Store.get("events", [])).concat(E.cleanEvents(list)).slice(-5000)); },
    async account(data) {
      const { next, result } = E.mergeAccount(data, await Store.get("account"));
      if (next) { await Store.set("account", next); await maybeStart(); }
      return result;
    },
    topics: async () => E.topicsView(await Store.get("profile"), await Store.get("topics", { removed: [], added: [] })),
    async setTopics(body) {
      const t = E.cleanTopics(body);
      if (!t) return { ok: false };
      await Store.set("topics", t);
      return E.topicsView(await Store.get("profile"), t);
    },
    setRanker: async r => { await Store.set("ranker", r); await Store.set("rankError", null); return { ok: true, ranker: r }; },
  };
}
