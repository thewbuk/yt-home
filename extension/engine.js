// Built from tools/discover/*.ts by tools/discover/build.ts. Edit those files, not this one.
(() => {
  // tools/discover/config.ts
  var config = { region: "US", languages: ["English"], gamingCap: 4, seeds: [] };
  var setConfig = (c) => {
    Object.assign(config, c);
  };

  // tools/discover/innertube.ts
  var CLIENT_VERSION = "2.20261201.00.00";
  var stats = { anon: 0, errors: 0 };
  var send = async (endpoint, body, clientVersion) => {
    const r = await fetch(`https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, { method: "POST", body: JSON.stringify(body), headers: {
      "content-type": "application/json",
      "x-youtube-client-name": "1",
      "x-youtube-client-version": clientVersion,
      origin: "https://www.youtube.com",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36"
    } });
    if (!r.ok)
      throw new Error(`${endpoint} HTTP ${r.status}`);
    return r.json();
  };
  var setTransport = (t) => {
    send = t;
  };
  var sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function call(endpoint, body, opts = {}) {
    const client = { clientName: "WEB", clientVersion: CLIENT_VERSION, hl: opts.hl ?? "en", gl: config.region };
    for (let attempt = 0;; attempt++) {
      try {
        const j = await send(endpoint, { context: { client }, ...body }, CLIENT_VERSION);
        stats.anon++;
        return j;
      } catch (e) {
        if (attempt >= (opts.retries ?? 1)) {
          stats.errors++;
          throw e;
        }
        await sleep(1500);
      }
    }
  }
  function collect(obj, key) {
    const out = [];
    JSON.stringify(obj, (k, v) => {
      if (k === key)
        out.push(v);
      return v;
    });
    return out;
  }
  function parseCount(s) {
    if (!s)
      return null;
    const m = s.replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
    if (!m)
      return /no views/i.test(s) ? 0 : null;
    const mult = { K: 1000, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase()] ?? 1;
    return Math.round(parseFloat(m[1]) * mult);
  }
  function parseAge(s) {
    if (!s)
      return null;
    const m = s.match(/(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?|mo|s|m|h|d|w|y)\b/i);
    if (!m)
      return null;
    const n = parseInt(m[1], 10);
    const u = m[2].toLowerCase().replace(/(.{2,})s$/, "$1");
    const days = { second: 1 / 86400, s: 1 / 86400, minute: 1 / 1440, m: 1 / 1440, hour: 1 / 24, h: 1 / 24, day: 1, d: 1, week: 7, w: 7, month: 30, mo: 30, year: 365, y: 365 };
    return n * (days[u] ?? 1);
  }
  function parseDuration(s) {
    if (!s || !/^\d+(:\d+)+$/.test(s.trim()))
      return null;
    return s.trim().split(":").reduce((a, p) => a * 60 + parseInt(p, 10), 0);
  }
  function fromVideoRenderer(v) {
    if (!v?.videoId)
      return null;
    const owner = v.ownerText?.runs?.[0] ?? v.longBylineText?.runs?.[0];
    return {
      id: v.videoId,
      title: v.title?.runs?.map((r) => r.text).join("") ?? v.title?.simpleText ?? "",
      channel: owner?.text ?? "",
      channelId: owner?.navigationEndpoint?.browseEndpoint?.browseId ?? JSON.stringify(v.ownerText ?? v.longBylineText ?? {}).match(/"browseId":"(UC[\w-]{22})"/)?.[1] ?? "",
      durationS: parseDuration(v.lengthText?.simpleText),
      views: parseCount(v.viewCountText?.simpleText ?? v.viewCountText?.runs?.map((r) => r.text).join("")),
      ageDays: parseAge(v.publishedTimeText?.simpleText),
      ageText: v.publishedTimeText?.simpleText,
      snippet: v.detailedMetadataSnippets?.[0]?.snippetText?.runs?.map((r) => r.text).join("")?.slice(0, 200),
      verified: !!v.ownerBadges?.some((b) => /VERIFIED/.test(b.metadataBadgeRenderer?.style ?? ""))
    };
  }
  function fromLockup(l) {
    if (!l?.contentId || l.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO")
      return null;
    const md = l.metadata?.lockupMetadataViewModel;
    const rows = (md?.metadata?.contentMetadataViewModel?.metadataRows ?? []).map((r) => (r.metadataParts ?? []).map((p) => p.text?.content ?? ""));
    const flat = rows.flat();
    const viewsPart = flat.find((p) => /views?$|^[\d.,]+[KMB]?$/i.test(p.trim()) && !/ago/.test(p));
    const agePart = flat.find((p) => /ago|^\d+\s*(mo|y|w|d|h)\b/i.test(p.trim()) || /\d+(mo|y|w|d|h) ago/.test(p));
    const img = JSON.stringify(l.contentImage ?? {});
    const s = JSON.stringify(l);
    const live = /LIVE|UPCOMING/.test(img.match(/"badgeStyle":"([^"]+)"/)?.[1] ?? "");
    if (live)
      return null;
    return {
      id: l.contentId,
      title: md?.title?.content ?? "",
      channel: rows[0]?.[0] ?? "",
      channelId: s.match(/"browseId":"(UC[\w-]{22})"/)?.[1] ?? "",
      durationS: parseDuration(img.match(/"text":"(\d+(?::\d+)+)"/)?.[1]),
      views: parseCount(viewsPart),
      ageDays: parseAge(agePart),
      ageText: agePart
    };
  }
  function videosIn(j) {
    const seen = new Set;
    const out = [];
    for (const v of [...collect(j, "videoRenderer").map(fromVideoRenderer), ...collect(j, "lockupViewModel").map(fromLockup)]) {
      if (v && !seen.has(v.id)) {
        seen.add(v.id);
        out.push(v);
      }
    }
    return out;
  }
  var SEARCH = {
    videoAnyDate: "EgIQAQ%3D%3D",
    videoThisMonth: "EgQIBBAB",
    videoThisWeek: "EgQIAxAB"
  };
  async function search(query, params, hl = "en") {
    return videosIn(await call("search", { query, params: decodeURIComponent(params) }, { hl }));
  }
  async function related(videoId) {
    const j = await call("next", { videoId });
    return videosIn(j).filter((v) => v.id !== videoId);
  }
  async function channelSubs(channelId) {
    const j = await call("browse", { browseId: channelId });
    const s = JSON.stringify(j.header ?? j.metadata ?? {});
    const m = s.match(/"content":"([\d.,]+[KMB]?) subscribers?"/i) ?? JSON.stringify(j).match(/([\d.,]+[KMB]?) subscribers?/i);
    return m ? parseCount(m[1]) : null;
  }
  async function oembedTitle(videoId) {
    const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + videoId)}`);
    if (!r.ok)
      return null;
    const j = await r.json();
    return j?.title ? { title: j.title, author: j.author_name ?? "" } : null;
  }

  // tools/discover/profile.ts
  function channelCounts(hist) {
    const m = new Map;
    for (const v of hist) {
      if (!v.channelId && !v.channel)
        continue;
      const k = v.channelId || v.channel;
      const e = m.get(k) ?? { name: v.channel, id: v.channelId, n: 0 };
      e.n++;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => b.n - a.n);
  }
  var LIST = { type: "array", items: { type: "string" } };
  var PROFILE_SCHEMA = { type: "object", additionalProperties: false, required: ["interests", "avoid"], properties: { avoid: LIST, interests: { type: "array", items: {
    type: "object",
    additionalProperties: false,
    required: ["name", "weight", "description", "queries", "keywords", "exampleChannels"],
    properties: { name: { type: "string" }, weight: { type: "number" }, description: { type: "string" }, queries: LIST, keywords: LIST, exampleChannels: LIST }
  } } } };
  async function buildProfile(hist, subs, ask, removed = []) {
    const top = channelCounts(hist);
    const longform = hist.filter((v) => (v.durationS ?? 999) >= 90);
    const lines = longform.slice(0, 350).map((v) => `- ${v.title} [${v.channel}]`).join(`
`);
    const chans = top.slice(0, 50).map((c) => `${c.name} (${c.n})`).join(", ");
    const subNames = subs.slice(0, 200).map((c) => c.name).join(", ");
    const perChan = top.slice(0, 15).map((c) => `${c.name}: ${hist.filter((v) => (v.channelId || v.channel) === (c.id || c.name)).slice(0, 5).map((v) => `"${v.title}"`).join("; ")}`).join(`
`);
    const system = "You analyse a person's YouTube watch history and return compact JSON only. No prose, no markdown fences.";
    const prompt = `Below is one person's recent YouTube watch history (newest first, Shorts removed), the channels they watched most (with counts), and channels they subscribe to.

Derive 8-12 distinct INTERESTS that explain what they actually watch (weight by how much of the history each covers). Prefer specific interests ("commercial aviation incidents & pilot explainers") over vague ones ("education"). Ignore one-off videos.

For each interest give:
- name: short label (2-5 words)
- weight: 0..1 share of attention (all weights roughly sum to 1)
- description: one sentence of what kind of video fits
- queries: 6 YouTube search queries that would surface NEW, high-quality long-form videos on it from channels they may not know. Base them on the SPECIFIC topics in the titles they actually watched (see RECENT TITLES BY TOP CHANNEL), phrased the way an explainer/documentary title would be. Never use a channel name, never generic ("news explained", "why the currency is falling"), never hardware benchmark queries (fps, rtx, settings).
- keywords: 8-15 lowercase words/short phrases typical of titles in this interest
- exampleChannels: up to 4 channels from the history that fit

${removed.length ? `The person removed these topics, so leave them out and don't rename them back in: ${removed.join("; ")}.

` : ""}Also give "avoid": up to 8 short phrases for content types this person clearly does NOT watch (inferred, e.g. "reaction videos", "kids content").

Return: {"interests":[...],"avoid":[...]}

MOST-WATCHED CHANNELS: ${chans}

SUBSCRIPTIONS (sample): ${subNames}

RECENT TITLES BY TOP CHANNEL:
${perChan}

HISTORY:
${lines}`;
    const r = await ask(system, prompt, PROFILE_SCHEMA);
    const interests = (r.interests ?? []).filter((i) => i?.name && i.queries?.length).slice(0, 12);
    const sum = interests.reduce((a, i) => a + (i.weight || 0), 0) || 1;
    for (const i of interests) {
      i.weight = (i.weight || 1 / interests.length) / sum;
      i.keywords = (i.keywords ?? []).map((k) => k.toLowerCase());
    }
    return withSeeds({ builtAt: new Date().toISOString(), historyN: hist.length, topChannels: top.slice(0, 60), interests, avoid: r.avoid ?? [] });
  }
  var seedInterests = () => config.seeds.map((s) => ({ exampleChannels: [], ...s, weight: 0, seed: true }));
  var SEED_WEIGHT = 0.025;
  function withSeeds(p) {
    const learned = p.interests.filter((i) => !i.seed);
    const seeds = seedInterests().filter((s) => !learned.some((l) => l.name.toLowerCase() === s.name.toLowerCase())).map((s) => ({ ...s, weight: SEED_WEIGHT }));
    const share = 1 - seeds.length * SEED_WEIGHT;
    const sum = learned.reduce((a, i) => a + i.weight, 0) || 1;
    for (const i of learned)
      i.weight = i.weight / sum * share;
    p.interests = [...learned, ...seeds];
    return p;
  }
  function fallbackProfile(hist) {
    const top = channelCounts(hist);
    const interests = top.slice(0, 10).map((c) => {
      const titles = hist.filter((v) => (v.channelId || v.channel) === (c.id || c.name) && (v.durationS ?? 999) >= 240).map((v) => v.title);
      const own = new Set(tokens(c.name)), freq = new Map;
      for (const t of titles)
        for (const w of new Set(tokens(t)))
          if (!own.has(w) && !/^\d+$/.test(w))
            freq.set(w, (freq.get(w) ?? 0) + 1);
      const queries = titles.slice(0, 6).map((t) => tokens(t).filter((w) => !own.has(w) && !/^\d+$/.test(w)).slice(0, 5).join(" ")).filter((q) => q.includes(" "));
      return { name: c.name, weight: c.n, description: `Videos like those on ${c.name}.`, queries, keywords: [...freq].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w]) => w), exampleChannels: [c.name] };
    }).filter((i) => i.queries.length);
    return withSeeds({ builtAt: new Date().toISOString(), historyN: hist.length, topChannels: top.slice(0, 60), interests, avoid: [], fallback: true });
  }
  var same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  function mine(name, weight) {
    return {
      name,
      weight,
      description: `Videos about ${name}.`,
      queries: [name, `${name} explained`, `${name} documentary`, `${name} deep dive`, `the history of ${name}`, `${name} in depth`],
      keywords: [...new Set(tokens(name))],
      exampleChannels: [],
      mine: true
    };
  }
  function topicsView(p, t) {
    const shown = p ? applyTopics(withSeeds(structuredClone(p)), t).interests : t.added.map((a) => mine(a, 1 / Math.max(1, t.added.length)));
    return {
      ok: true,
      fallback: !!p?.fallback,
      learned: !!p,
      removed: t.removed,
      added: t.added,
      interests: shown.map((i) => ({ name: i.name, weight: +i.weight.toFixed(3), seed: !!i.seed, mine: !!i.mine }))
    };
  }
  var list = (x) => Array.isArray(x) ? [...new Set(x.filter((s) => typeof s === "string").map((s) => s.trim().slice(0, 80)).filter(Boolean))].slice(0, 40) : null;
  function cleanTopics(b) {
    const removed = list(b?.removed), added = list(b?.added);
    return removed && added ? { removed, added } : null;
  }
  function applyTopics(p, t) {
    if (!t)
      return p;
    const kept = p.interests.filter((i) => !t.removed.some((r) => same(r, i.name)));
    const learned = kept.filter((i) => !i.seed);
    const extra = t.added.filter((a) => !kept.some((i) => same(i.name, a)) && !t.removed.some((r) => same(r, a)));
    const each = 1 / Math.max(4, learned.length + extra.length);
    const scale = learned.length ? 1 - each * extra.length : 0;
    const sum = learned.reduce((s, i) => s + i.weight, 0) || 1;
    for (const i of learned)
      i.weight = i.weight / sum * scale;
    return { ...p, interests: [...learned, ...extra.map((a) => mine(a, learned.length ? each : 1 / extra.length)), ...kept.filter((i) => i.seed)], avoid: [...new Set([...p.avoid, ...t.removed])] };
  }
  function jaccard(a, b) {
    if (!a.size || !b.size)
      return 0;
    let inter = 0;
    for (const t of a)
      if (b.has(t))
        inter++;
    return inter / (a.size + b.size - inter);
  }
  var STOP = new Set("the a an and or of to in on for with is are was how why what i my your you this that it its at by from vs new video full episode part".split(" "));
  function tokens(s) {
    return s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((t) => t.length > 2 && !STOP.has(t));
  }
  function matchInterest(title, interests) {
    const t = " " + title.toLowerCase() + " ";
    const toks = new Set(tokens(title));
    let best = { idx: -1, score: 0 };
    interests.forEach((it, idx) => {
      let hits = 0;
      for (const k of it.keywords) {
        if (k.includes(" ") ? t.includes(k) : toks.has(k) || toks.has(k.replace(/s$/, "")))
          hits++;
      }
      for (const w of tokens(it.name))
        if (toks.has(w))
          hits += 0.5;
      const score = Math.min(1, hits / 2);
      if (score > best.score)
        best = { idx, score };
    });
    return best;
  }

  // tools/discover/ask.ts
  var newStats = () => ({ calls: 0, costUsd: 0, ms: 0, inTok: 0, outTok: 0, thinkTok: 0 });
  var KEYED = {
    "claude-api": { label: "Claude", model: "claude-haiku-5-5", usd: { in: 0.1, out: 0.5 }, env: "ANTHROPIC_API_KEY" },
    openai: { label: "OpenAI", model: "gpt-5.4-mini", usd: { in: 0.75, out: 4.5 }, env: "OPENAI_API_KEY" }
  };

  class AskError extends Error {
    reason;
    constructor(reason, message) {
      super(message);
      this.reason = reason;
    }
  }
  var httpReason = (status, e) => status === 401 || status === 403 ? "key" : status === 402 || /credit balance|insufficient_quota|billing/i.test(`${e?.message} ${e?.code} ${e?.type}`) ? "credit" : status === 429 ? "limit" : status >= 500 ? "busy" : "other";
  async function events(r, on) {
    const dec = new TextDecoder;
    let buf = "";
    for (const reader = r.body.getReader();; ) {
      const { done, value } = await reader.read();
      buf += dec.decode(value, { stream: !done });
      const lines = buf.split(`
`);
      buf = lines.pop();
      for (const l of lines)
        if (l.startsWith("data:") && l.slice(5).trim() !== "[DONE]")
          on(l.slice(5));
      if (done)
        break;
    }
  }
  function keyedAsk(which, call) {
    const { label, usd } = KEYED[which], stats = newStats();
    const ask = async (system, prompt, schema) => {
      const t0 = performance.now();
      try {
        const text = await call(system, prompt, schema, stats).catch(async (e) => {
          if (!(e instanceof AskError) || !["busy", "network"].includes(e.reason))
            throw e;
          await new Promise((r) => setTimeout(r, 3000));
          return call(system, prompt, schema, stats);
        });
        return JSON.parse(text);
      } finally {
        stats.calls++;
        stats.ms += performance.now() - t0;
        stats.costUsd = (stats.inTok * usd.in + stats.outTok * usd.out) / 1e6;
      }
    };
    return Object.assign(ask, { stats, label });
  }
  async function post(label, url, headers, body) {
    let r;
    try {
      r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(240000), headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    } catch (e) {
      throw new AskError("network", `${label}: ${e}`);
    }
    if (!r.ok) {
      const e = (await r.json().catch(() => null))?.error ?? {};
      throw new AskError(httpReason(r.status, e), `${label} ${r.status}: ${e.message ?? "no details"}`);
    }
    return r;
  }
  var askClaudeApi = (key) => keyedAsk("claude-api", async (system, prompt, schema, stats) => {
    const r = await post("Claude API", "https://api.anthropic.com/v1/messages", { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }, { model: KEYED["claude-api"].model, max_tokens: 32000, stream: true, system, messages: [{ role: "user", content: prompt }], output_config: { effort: "low", format: { type: "json_schema", schema } } });
    let text = "", stop = "";
    await events(r, (data) => {
      const j = JSON.parse(data);
      if (j.type === "message_start")
        stats.inTok += j.message?.usage?.input_tokens ?? 0;
      else if (j.type === "content_block_delta" && j.delta?.type === "text_delta")
        text += j.delta.text;
      else if (j.type === "message_delta") {
        stop = j.delta?.stop_reason ?? stop;
        stats.outTok += j.usage?.output_tokens ?? 0;
      } else if (j.type === "error")
        throw new AskError(j.error?.type === "overloaded_error" ? "busy" : "other", `Claude API: ${j.error?.message}`);
    });
    if (stop === "refusal")
      throw new AskError("refused", "Claude declined the request");
    if (stop !== "end_turn")
      throw new AskError("other", `Claude stopped early (${stop || "connection closed"})`);
    return text;
  });
  var askOpenAI = (key) => keyedAsk("openai", async (system, prompt, schema, stats) => {
    const r = await post("OpenAI", "https://api.openai.com/v1/chat/completions", { authorization: `Bearer ${key}` }, {
      model: KEYED.openai.model,
      stream: true,
      stream_options: { include_usage: true },
      reasoning_effort: "low",
      max_completion_tokens: 32000,
      messages: [{ role: "system", content: system }, { role: "user", content: prompt }],
      response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } }
    });
    let text = "", stop = "", refusal = "";
    await events(r, (data) => {
      const j = JSON.parse(data), c = j.choices?.[0];
      if (j.error)
        throw new AskError("other", `OpenAI: ${j.error.message}`);
      if (c?.delta?.content)
        text += c.delta.content;
      if (c?.delta?.refusal)
        refusal += c.delta.refusal;
      if (c?.finish_reason)
        stop = c.finish_reason;
      if (j.usage) {
        stats.inTok += j.usage.prompt_tokens ?? 0;
        stats.outTok += j.usage.completion_tokens ?? 0;
        stats.thinkTok += j.usage.completion_tokens_details?.reasoning_tokens ?? 0;
      }
    });
    if (refusal || stop === "content_filter")
      throw new AskError("refused", `OpenAI declined the request${refusal ? `: ${refusal.slice(0, 120)}` : ""}`);
    if (stop !== "stop")
      throw new AskError("other", `OpenAI stopped early (${stop || "connection closed"})`);
    return text;
  });
  var askWithKey = (which, key) => which === "openai" ? askOpenAI(key) : askClaudeApi(key);
  async function checkKey(which, key) {
    const { model } = KEYED[which];
    const [url, headers] = which === "openai" ? [`https://api.openai.com/v1/models/${model}`, { authorization: `Bearer ${key}` }] : [`https://api.anthropic.com/v1/models/${model}`, { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }];
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(15000), headers });
      return r.ok ? "" : r.status === 404 ? "model" : httpReason(r.status, (await r.json().catch(() => null))?.error);
    } catch {
      return "network";
    }
  }

  // tools/discover/engine.ts
  var FEED_SIZE = 40;
  var DAY = 86400000;
  var PICKS_SCHEMA = { type: "object", additionalProperties: false, required: ["picks"], properties: { picks: { type: "array", items: {
    type: "object",
    additionalProperties: false,
    required: ["i", "interest", "why"],
    properties: { i: { type: "integer" }, interest: { type: "string" }, why: { type: "string" } }
  } } } };

  class Abort extends Error {
    code;
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  var reasonOf = (e) => e instanceof AskError ? e.reason : "other";
  async function discover(io, opts = {}) {
    const GAMING_CAP = config.gamingCap;
    stats.anon = stats.errors = 0;
    const T0 = performance.now();
    const timings = {};
    let tPhase = performance.now();
    const phase = (name) => {
      const now = performance.now();
      timings[name] = Math.round(now - tPhase);
      tPhase = now;
    };
    const log = (...a) => io.log(`[${((performance.now() - T0) / 1000).toFixed(1)}s]`, ...a);
    async function pool(items, n, fn) {
      const out = new Array(items.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
        while (next < items.length) {
          const i = next++;
          try {
            out[i] = await fn(items[i], i);
          } catch (e) {
            log("  !", String(e).slice(0, 120));
          }
          await sleep(150 + Math.random() * 350);
        }
      }));
      return out;
    }
    const state = io.state;
    state.shown ??= {};
    state.runs ??= [];
    state.cache ??= { subs: {} };
    state.cache.subs ??= {};
    state.rotation ??= {};
    state.affinity ??= { interest: {}, channel: {} };
    state.feedback ??= { cursor: "", dismissed: [], blockedChannels: [] };
    const account = io.account;
    if (!account)
      throw new Abort(4, "no watch history yet. Open YouTube in the browser with the extension installed; it sends your lists within seconds.");
    const hist = account.history;
    const histMode = `${((Date.now() - account.at) / 3600000).toFixed(1)}h old`;
    const subs = account.subscribed;
    const homeIds = new Set(account.home), subsFeedIds = new Set(account.subsFeed), wlIds = new Set(account.watchLater);
    log(`account: history ${hist.length} [${histMode}], subscribed channels ${subs.length}, home ${homeIds.size}, subs feed ${subsFeedIds.size}, WL ${wlIds.size}`);
    if (hist.length < 50)
      throw new Abort(2, `history returned ${hist.length} items; keeping the previous feed`);
    phase("account");
    const events = io.events;
    const dismissed = new Set(state.feedback.dismissed);
    const blocked = state.feedback.blockedChannels;
    const clicked = new Set;
    const impressed = new Map;
    for (const e of events) {
      if (e.type === "dismiss" && e.id)
        dismissed.add(e.id);
      if (e.type === "dismiss_channel" && (e.channelId || e.channel) && !blocked.some((b) => e.channelId && b.id === e.channelId || !e.channelId && b.name === e.channel))
        blocked.push({ id: e.channelId, name: e.channel });
      if (e.type === "click" && e.id)
        clicked.add(e.id);
      if (e.type === "impression" && e.id)
        impressed.set(e.id, (impressed.get(e.id) ?? 0) + 1);
    }
    state.feedback.dismissed = [...dismissed];
    const aff = state.affinity;
    for (const m of [aff.interest, aff.channel])
      for (const k of Object.keys(m)) {
        m[k] = 1 + (m[k] - 1) * 0.97;
        if (Math.abs(m[k] - 1) < 0.01)
          delete m[k];
      }
    const fresh = events.filter((e) => e.t > state.feedback.cursor);
    const bumpAff = (m, k, f, lo, hi) => {
      if (k)
        m[k] = Math.max(lo, Math.min(hi, (m[k] ?? 1) * f));
    };
    for (const e of fresh) {
      if (e.type === "click") {
        bumpAff(aff.interest, e.interest, 1.15, 0.5, 2);
        bumpAff(aff.channel, e.channelId, 1.3, 0.3, 2.5);
      }
      if (e.type === "dismiss") {
        bumpAff(aff.interest, e.interest, 0.92, 0.5, 2);
        bumpAff(aff.channel, e.channelId, 0.7, 0.3, 2.5);
      }
    }
    if (events.length)
      state.feedback.cursor = events.reduce((m, e) => e.t > m ? e.t : m, state.feedback.cursor);
    const isBlocked = (c) => blocked.some((b) => b.id && b.id === c.channelId || b.name && b.name.toLowerCase() === c.channel.toLowerCase());
    log(`feedback: ${events.length} events (${fresh.length} new), ${dismissed.size} dismissed videos, ${blocked.length} blocked channels, ${clicked.size} clicks, ${impressed.size} impressed`);
    phase("feedback");
    let profile = io.profile;
    let rankError = "";
    if (!profile || profile.fallback && io.ask || opts.reprofile || !opts.quick && Date.now() - Date.parse(profile.builtAt) > 7 * DAY) {
      log(io.ask ? `profile: asking ${io.ask.label}…` : "profile: building without AI…");
      try {
        if (!io.ask)
          throw new Error("ranking without AI");
        profile = await buildProfile(hist, subs, io.ask, io.topics?.removed);
      } catch (e) {
        if (io.ask)
          rankError = reasonOf(e);
        log(`profile: ${io.ask ? `${io.ask.label} failed, ` : ""}${profile && !profile.fallback ? "keeping the previous one" : "using your most-watched channels instead"}:`, String(e).slice(0, 160));
        if (!profile || profile.fallback)
          profile = fallbackProfile(hist);
      }
    }
    profile = withSeeds(profile);
    await io.save("profile", profile);
    profile = applyTopics(profile, io.topics);
    const interests = profile.interests;
    const isGaming = (name) => /gam(e|ing)|gta|esport|minecraft|fortnite|open-world/i.test(name ?? "");
    log("interests:", interests.map((i) => `${i.name} ${(i.weight * 100).toFixed(1)}%${aff.interest[i.name] ? ` x${aff.interest[i.name].toFixed(2)}` : ""}`).join(" · "));
    phase("profile");
    const cands = new Map;
    function add(v, source, opts = {}) {
      let c = cands.get(v.id);
      if (!c) {
        c = { ...v, sources: [], seedIds: new Set, queryInterests: new Set };
        cands.set(v.id, c);
      } else {
        c.views ??= v.views;
        c.ageDays ??= v.ageDays;
        c.durationS ??= v.durationS;
        c.snippet ??= v.snippet;
        if (!c.channelId) {
          c.channelId = v.channelId;
          c.channel = v.channel;
        }
      }
      if (!c.sources.includes(source))
        c.sources.push(source);
      if (opts.interest !== undefined)
        c.queryInterests.add(opts.interest);
      if (opts.seed) {
        c.seedIds.add(opts.seed.id);
        c.seedTitle ??= opts.seed.title;
      }
    }
    const learned = interests.filter((i) => !i.seed);
    const maxW = Math.max(0.01, ...learned.map((i) => i.weight));
    const PARAMS = [SEARCH.videoThisMonth, SEARCH.videoAnyDate, SEARCH.videoThisWeek];
    const searchJobs = [];
    interests.forEach((it, i) => {
      const k = it.seed ? 1 : it.mine || it.weight >= maxW * 0.6 ? 3 : 2;
      const cur = state.rotation[it.name] ?? 0;
      for (let j = 0;j < k && j < it.queries.length; j++)
        searchJobs.push({ q: it.queries[(cur + j) % it.queries.length], p: it.seed ? SEARCH.videoAnyDate : PARAMS[j], i, src: it.seed ? "seed" : "search" });
      state.rotation[it.name] = (cur + k) % Math.max(1, it.queries.length);
    });
    const topCh = profile.topChannels.slice(0, 20);
    const chCur = state.rotation["_channels"] ?? 0;
    for (let j = 0;j < 6 && topCh.length; j++) {
      const ch = topCh[(chCur + j) % topCh.length];
      const v = hist.find((h) => (h.channelId || h.channel) === (ch.id || ch.name) && (h.durationS ?? 0) >= 240);
      if (!v)
        continue;
      const toks = tokens(v.title).filter((t) => !/^\d+$/.test(t) && !tokens(ch.name).includes(t)).slice(0, 5);
      if (toks.length < 2)
        continue;
      const lex = matchInterest(v.title, interests);
      searchJobs.push({ q: toks.join(" "), p: SEARCH.videoThisMonth, i: lex.idx, src: "channel-topic" });
    }
    state.rotation["_channels"] = (chCur + 6) % Math.max(1, topCh.length);
    const hitsBy = {};
    await pool(searchJobs, 4, async (j) => {
      const r = await search(j.q, j.p);
      hitsBy[j.src] = (hitsBy[j.src] ?? 0) + r.length;
      r.forEach((v) => add(v, j.src, j.i >= 0 ? { interest: j.i } : {}));
    });
    log(`search: ${searchJobs.length} queries →`, hitsBy);
    let relHits = 0;
    const seeds = [];
    if (!opts.quick) {
      const seedChans = new Set;
      for (const v of hist) {
        if ((v.durationS ?? 0) < 240 || seedChans.has(v.channelId || v.channel))
          continue;
        seedChans.add(v.channelId || v.channel);
        seeds.push(v);
        if (seeds.length >= 16)
          break;
      }
      await pool(seeds, 4, async (s) => {
        const r = await related(s.id);
        relHits += r.length;
        r.forEach((v) => add(v, "related", { seed: s }));
      });
      log(`related: ${seeds.length} seeds → ${relHits} hits`);
    }
    let tnHits = 0;
    try {
      const since = new Date(Date.now() - 120 * DAY).toISOString().slice(0, 10);
      const r = await fetch(`https://api.tournesol.app/polls/videos/recommendations/?limit=80&metadata%5Blanguage%5D=en&date_gte=${since}`);
      const j = await r.json();
      for (const e of j.results ?? []) {
        const m = e.entity?.metadata;
        if (!m?.video_id)
          continue;
        tnHits++;
        add({ id: m.video_id, title: m.name, channel: m.uploader ?? "", channelId: m.channel_id ?? "", durationS: m.duration ?? null, views: m.views ?? null, ageDays: m.publication_date ? (Date.now() - Date.parse(m.publication_date)) / DAY : null }, "tournesol");
      }
    } catch (e) {
      log("tournesol failed:", String(e).slice(0, 100));
    }
    log(`tournesol: ${tnHits} hits`);
    phase("candidates");
    const watched = new Set(hist.map((v) => v.id));
    const subIds = new Set(subs.map((c) => c.id));
    const subNames = new Set(subs.map((c) => c.name.toLowerCase()));
    const histChan = new Map(channelCounts(hist).map((c) => [c.id || c.name, c.n]));
    const drop = {};
    const bump = (k) => {
      drop[k] = (drop[k] ?? 0) + 1;
      return false;
    };
    const nonLatin = (s) => (s.match(/[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/gu)?.length ?? 0) / Math.max(1, s.length) > 0.3;
    const HW = /\b(rtx|gtx|rx ?\d{3,4}|radeon|geforce|ryzen|i[3579]-?\d|fps|1080p|1440p|2160p|4k|dlss|fsr|frame ?gen\w*|ray ?tracing|vram|ultra settings|low settings|steam deck|ps5 pro)\b/gi;
    const SPAM = /\b(benchmark\w*|fps test|performance test|tested on|patch( notes)? test|pc port test|settings guide|best settings|gameplay walkthrough|walkthrough|no commentary|full gameplay|let'?s play|part \d+|episode \d+ gameplay|live ?stream|reacts?|reaction|tier list|#shorts)\b/i;
    const SUBSTANTIVE = /\b(explain\w*|why|how|history|documentary|analysis|investigat\w*|lecture|science|engineering|story|inside|interview|essay)\b/i;
    const GAMEY = /\b(gta|minecraft|fortnite|warzone|call of duty|cod|roblox|valorant|gameplay|playthrough|speedrun)\b/i;
    function spamReason(c) {
      const hw = c.title.match(HW)?.length ?? 0;
      if (SPAM.test(c.title))
        return "spamPattern";
      if (hw >= 2)
        return "hardwareSpam";
      if (/\bvs\.?\b/i.test(c.title) && (hw >= 1 || GAMEY.test(c.title) || /\bv?\d+\.\d+/.test(c.title)))
        return "versusSpam";
      return null;
    }
    const all = [...cands.values()];
    const pool1 = all.filter((c) => {
      if (dismissed.has(c.id))
        return bump("dismissed");
      if (isBlocked(c))
        return bump("blockedChannel");
      if (watched.has(c.id) || clicked.has(c.id))
        return bump("watched");
      if (homeIds.has(c.id) || subsFeedIds.has(c.id) || wlIds.has(c.id))
        return bump("alreadyInYTFeeds");
      if (c.durationS == null)
        return bump("noDuration(live/upcoming)");
      if (c.durationS < 90)
        return bump("short");
      if (c.durationS < 480 && !((c.views ?? 0) >= 50000 && SUBSTANTIVE.test(c.title) && !GAMEY.test(c.title)))
        return bump("under8min");
      if (nonLatin(c.title))
        return bump("nonLatin");
      if (c.views != null && c.views < 300)
        return bump("tooFewViews");
      const sr = spamReason(c);
      if (sr)
        return bump(sr);
      const s = state.shown[c.id];
      if (s && s.n >= 3 && Date.now() - s.last < 14 * DAY)
        return bump("shown3x");
      if (s && s.n >= 2 && impressed.has(c.id))
        return bump("seenUnclicked");
      return true;
    });
    log(`filter: ${all.length} unique candidates → ${pool1.length} eligible`, drop);
    if (all.length < 200)
      throw new Abort(3, `only ${all.length} unique candidates (YouTube JSON change or rate limit?); keeping the previous feed`);
    phase("filter");
    const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
    const subsCache = new Map(subs.map((c) => [c.id, c.subs]));
    for (const [id, e] of Object.entries(state.cache.subs))
      if (Date.now() - e.at < 30 * DAY && !subsCache.has(id))
        subsCache.set(id, e.n);
    const chanSeeds = new Map;
    for (const c of pool1) {
      const k = c.channelId || c.channel;
      const s = chanSeeds.get(k) ?? new Set;
      c.seedIds.forEach((x) => s.add(x));
      c.queryInterests.forEach((x) => s.add("q" + x));
      chanSeeds.set(k, s);
    }
    function score(c) {
      const lex = matchInterest(`${c.title} ${c.snippet ?? ""}`, interests);
      let interestIdx = lex.idx;
      let interest = 0;
      if (c.queryInterests.size) {
        const qi = [...c.queryInterests].sort((a, b) => interests[b].weight - interests[a].weight)[0];
        if (lex.idx < 0 || lex.score < 0.5)
          interestIdx = qi;
        const it = interests[interestIdx];
        const w = it.mine ? 1 : it.seed ? 0.55 : it.weight / maxW;
        interest = (0.5 + 0.5 * w) * (0.6 + 0.4 * Math.max(lex.idx === interestIdx ? lex.score : 0, 0.25));
      } else if (lex.idx >= 0) {
        const it = interests[lex.idx];
        interest = (0.5 + 0.5 * (it.mine ? 1 : it.seed ? 0.55 : it.weight / maxW)) * (0.35 + 0.5 * lex.score);
      } else if (c.seedIds.size) {
        const sm = matchInterest(c.seedTitle ?? "", interests);
        interestIdx = sm.idx;
        interest = sm.idx >= 0 ? 0.3 : 0.2;
      }
      if (c.seedIds.size)
        interest = Math.min(1, interest + 0.1 * Math.min(c.seedIds.size, 3));
      const views = c.views ?? 0, age = c.ageDays;
      const qTotal = clamp((Math.log10(views + 1) - 3) / 3.5);
      const qRate = age != null ? clamp((Math.log10(views / Math.max(age, 1) + 1) - 1) / 3.5) : qTotal;
      const quality = 0.5 * qTotal + 0.5 * qRate;
      const fresh = age == null ? 0.3 : age <= 14 ? 1 : Math.max(0.05, Math.exp(-(age - 14) / 120));
      const chanKey = c.channelId || c.channel;
      const known = subIds.has(c.channelId) || subNames.has(c.channel.toLowerCase()) ? "subscribed" : (histChan.get(chanKey) ?? 0) >= 2 ? "watched-channel" : "new";
      const novelty = known === "new" ? 1 : known === "watched-channel" ? 0.4 : 0;
      const subsN = subsCache.get(c.channelId) ?? null;
      const smallGood = subsN != null && subsN < 1e6 && views > 0 ? clamp(views / subsN) * (subsN < 1e5 ? 1 : 0.6) : 0;
      const tinyChannel = subsN != null && subsN < 2000 ? 1 : 0;
      const neighbour = chanSeeds.get(chanKey)?.size ?? 0;
      const multi = clamp((c.sources.length - 1) * 0.5 + (neighbour >= 2 ? 0.5 : 0));
      const d = c.durationS / 60;
      const durFit = d >= 10 && d <= 60 ? 1 : d >= 8 && d < 10 ? 0.8 : d > 60 && d <= 180 ? 0.75 : 0.4;
      const tn = c.sources.includes("tournesol") ? 1 : 0;
      const affI = aff.interest[interests[interestIdx]?.name ?? ""] ?? 1;
      const affC = aff.channel[c.channelId] ?? 1;
      const parts = { interest, quality, fresh, novelty, smallGood, multi, durFit, tn, tinyChannel, affI, affC };
      let s = 0.38 * interest + 0.2 * quality + 0.12 * fresh + 0.13 * novelty + 0.07 * smallGood + 0.05 * multi + 0.03 * durFit + 0.02 * tn - 0.08 * tinyChannel;
      s *= affI * affC;
      const shown = state.shown[c.id];
      if (shown && Date.now() - shown.last < 14 * DAY)
        s *= Math.pow(0.7, shown.n);
      return { ...c, interestIdx, parts, score: s, known, subsN, neighbour, toks: new Set(tokens(c.title)) };
    }
    function collapse(list) {
      const kept = [];
      let dropped = 0;
      for (const c of list) {
        if (kept.some((k) => jaccard(k.toks, c.toks) > 0.5)) {
          dropped++;
          continue;
        }
        kept.push(c);
      }
      return { kept, dropped };
    }
    function diverse(list, n, maxPerChannel, maxKnown = Infinity, gamingCap = Infinity) {
      const perChan = new Map, perInt = new Map;
      const out = [];
      let knownN = 0, gamingN = 0;
      const cap = (i) => i < 0 ? Math.ceil(n * 0.15) : Math.max(3, Math.ceil(n * Math.max(interests[i].weight, 0.04) * 1.8));
      for (const pass of [0, 1]) {
        for (const c of list) {
          if (out.length >= n)
            break;
          if (out.includes(c))
            continue;
          const k = c.channelId || c.channel;
          const gaming = isGaming(interests[c.interestIdx]?.name) || GAMEY.test(c.title);
          if ((perChan.get(k) ?? 0) >= maxPerChannel)
            continue;
          if (c.known === "subscribed" && knownN >= maxKnown)
            continue;
          if (gaming && gamingN >= gamingCap)
            continue;
          if (pass === 0 && (perInt.get(c.interestIdx) ?? 0) >= cap(c.interestIdx))
            continue;
          out.push(c);
          perChan.set(k, (perChan.get(k) ?? 0) + 1);
          perInt.set(c.interestIdx, (perInt.get(c.interestIdx) ?? 0) + 1);
          if (c.known === "subscribed")
            knownN++;
          if (gaming)
            gamingN++;
        }
      }
      return out;
    }
    const rescore = () => collapse(pool1.map(score).sort((a, b) => b.score - a.score));
    let { kept: scored, dropped: dupes } = rescore();
    phase("score");
    const needSubs = [...new Set(diverse(scored, 90, 2, 6, 10).map((c) => c.channelId).filter((id) => id && !subsCache.has(id)))].slice(0, 60);
    await pool(needSubs, 4, async (id) => {
      const n = await channelSubs(id);
      subsCache.set(id, n);
      state.cache.subs[id] = { n, at: Date.now() };
    });
    for (const [id, e] of Object.entries(state.cache.subs))
      if (Date.now() - e.at > 60 * DAY)
        delete state.cache.subs[id];
    ({ kept: scored, dropped: dupes } = rescore());
    const short = diverse(scored, 72, 2, 6, 8);
    let retitled = 0;
    await pool(short, 8, async (c) => {
      const o = await oembedTitle(c.id);
      if (o && o.title !== c.title) {
        c.translatedTitle = c.title;
        c.title = o.title;
        retitled++;
      }
    });
    log(`enrich: ${needSubs.length} channel lookups (${subsCache.size} cached), ${retitled}/${short.length} original titles restored, ${dupes} near-duplicates collapsed`);
    phase("enrich");
    const fmtAge = (d) => d == null ? "?" : d < 1 ? "today" : d < 14 ? `${Math.round(d)}d` : d < 60 ? `${Math.round(d / 7)}w` : d < 730 ? `${Math.round(d / 30)}mo` : `${Math.round(d / 365)}y`;
    const fmtN = (n) => n == null ? "?" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);
    const fmtDur = (s) => `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ":" + String(Math.floor(s / 60) % 60).padStart(2, "0") : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    let picks = [];
    if (io.ask) {
      const list = short.map((c, i) => `${i}. "${c.title}"${c.translatedTitle ? ` (en: "${c.translatedTitle}")` : ""} | ${c.channel} (${fmtN(c.subsN)} subs${c.known !== "new" ? ", " + c.known : ""}) | ${fmtN(c.views)} views, ${fmtAge(c.ageDays)} old, ${fmtDur(c.durationS)} | guess: ${interests[c.interestIdx]?.name ?? "?"}${c.seedTitle && c.sources.includes("related") ? ` | related to watched: "${c.seedTitle.slice(0, 60)}"` : ""}`).join(`
`);
      const clicks = events.filter((e) => e.type === "click").slice(-15).map((e) => cands.get(e.id ?? "")?.title ?? e.id).filter(Boolean);
      const prompt = `You pick YouTube videos for one person. Their interests (with share of attention):
  ${interests.map((i) => `- ${i.name} (${i.seed ? "long-term, low volume" : Math.round(i.weight * 100) + "%"}): ${i.description}`).join(`
`)}
  They clearly avoid: ${profile.avoid.join(", ") || "-"}.
  Channels they watch most: ${profile.topChannels.slice(0, 25).map((c) => c.name).join(", ")}.${clicks.length ? `
Recently clicked from this row: ${clicks.join(" | ")}` : ""}

  Goal: a "Discover" row of genuinely good videos they would NOT otherwise see. Prefer: substantive, well-made, from channels new to them; small channels with outsized views are great. Reject: clickbait/rage bait, low-effort compilations, hardware/game benchmarks and settings tests, re-uploads, kids content, reaction videos, news clips with no depth, finance hype/trading predictions, languages other than ${config.languages.join(" or ")}, anything matching the avoid list, near-duplicates of each other (at most 2 videos on the same narrow topic). At most ${GAMING_CAP} gaming videos in total.

  Candidates:
  ${list}

  Choose exactly ${FEED_SIZE} of them (fewer only if there are not enough acceptable ones), best first, spread across interests, max 2 per channel. For each give a concrete "why" of at most 14 words that names what is good about THIS video for THIS person (no generic praise, don't repeat the title).
  Return JSON only: {"picks":[{"i":<number>,"interest":"<interest name>","why":"..."}]}`;
      try {
        const r = await io.ask("You are a precise video curator. Output compact JSON only, no markdown.", prompt, PICKS_SCHEMA);
        picks = (r.picks ?? []).filter((p) => Number.isInteger(p.i) && short[p.i]);
        rankError = "";
        log(`rank: ${io.ask.label} picked ${picks.length}/${short.length}`);
      } catch (e) {
        rankError = reasonOf(e);
        log("rank failed, using the score order:", String(e).slice(0, 160));
      }
    }
    phase("rank");
    const autoWhy = (c) => c.sources.includes("related") && c.seedTitle ? `Up next from “${c.seedTitle.slice(0, 50)}”, which you watched` : `${c.known === "new" ? "New channel" : "Channel you know"}${c.subsN ? ` (${fmtN(c.subsN)} subs)` : ""}${profile.fallback ? ", because you watch" : " on"} ${interests[c.interestIdx]?.name ?? "your interests"}`;
    const chosen = [];
    const usedIdx = new Set;
    const canonInterest = (name, c) => interests.find((i) => i.name.toLowerCase() === (name ?? "").toLowerCase().trim())?.name ?? interests[c.interestIdx]?.name ?? "";
    for (const p of picks) {
      if (usedIdx.has(p.i))
        continue;
      usedIdx.add(p.i);
      chosen.push({ c: short[p.i], why: p.why, interest: canonInterest(p.interest, short[p.i]), llm: true });
    }
    const spill = short.filter((_, i) => !usedIdx.has(i)).map((c) => ({ c, why: autoWhy(c), interest: interests[c.interestIdx]?.name ?? "", llm: false }));
    const capOf = (name) => {
      const it = interests.find((i) => i.name === name);
      return Math.max(it?.seed ? 2 : 3, Math.ceil(FEED_SIZE * (it?.weight ?? 0.05) * 1.6));
    };
    const gamingOf = (x) => isGaming(x.interest) || GAMEY.test(x.c.title);
    const final = [];
    for (const x of [...chosen, ...spill]) {
      if (final.length >= FEED_SIZE)
        break;
      const k = x.c.channelId || x.c.channel;
      if (final.filter((y) => (y.c.channelId || y.c.channel) === k).length >= 2)
        continue;
      if (final.filter((y) => y.interest === x.interest).length >= capOf(x.interest))
        continue;
      if (gamingOf(x) && final.filter(gamingOf).length >= GAMING_CAP)
        continue;
      final.push(x);
    }
    const groups = new Map;
    for (const x of final)
      groups.set(x.interest, [...groups.get(x.interest) ?? [], x]);
    const ordered = [];
    for (let r = 0;ordered.length < final.length; r++)
      for (const g of groups.values())
        if (g[r])
          ordered.push(g[r]);
    let dearrowN = 0;
    const dearrow = new Map;
    await pool(ordered, 8, async (x) => {
      const r = await fetch(`https://sponsor.ajay.app/api/branding?videoID=${x.c.id}`);
      if (!r.ok)
        return;
      const j = await r.json();
      const t = j.titles?.find((t) => !t.original && (t.locked || t.votes >= 1));
      if (t?.title) {
        dearrow.set(x.c.id, t.title.replace(/(^|\s)>(\S)/g, "$1$2"));
        dearrowN++;
      }
    });
    const now = Date.now();
    const feed = {
      version: 1,
      generatedAt: new Date(now).toISOString(),
      ranked: picks.length > 0,
      interests: interests.map((i) => ({ name: i.name, weight: +i.weight.toFixed(3), ...i.seed ? { seed: true } : {} })),
      items: ordered.map(({ c, why, interest, llm }) => ({
        id: c.id,
        url: `https://www.youtube.com/watch?v=${c.id}`,
        thumbnail: `https://i.ytimg.com/vi/${c.id}/mqdefault.jpg`,
        title: dearrow.get(c.id) ?? c.title,
        originalTitle: dearrow.has(c.id) ? c.title : undefined,
        channel: c.channel,
        channelId: c.channelId,
        channelSubs: c.subsN,
        known: c.known,
        durationS: c.durationS,
        duration: fmtDur(c.durationS),
        views: c.views,
        ageDays: c.ageDays == null ? null : +c.ageDays.toFixed(1),
        age: fmtAge(c.ageDays),
        publishedAt: c.ageDays == null ? null : new Date(now - c.ageDays * DAY).toISOString().slice(0, 10),
        interest,
        why,
        whySource: llm ? "llm" : "heuristic",
        score: +c.score.toFixed(3),
        sources: c.sources
      }))
    };
    await io.save("candidates", scored.slice(0, 400).map((c) => ({ id: c.id, title: c.title, channel: c.channel, score: +c.score.toFixed(3), parts: Object.fromEntries(Object.entries(c.parts).map(([k, v]) => [k, +v.toFixed(2)])), known: c.known, subs: c.subsN, views: c.views, age: fmtAge(c.ageDays), dur: fmtDur(c.durationS), interest: interests[c.interestIdx]?.name, sources: c.sources })));
    phase("output");
    const llm = io.ask?.stats ?? newStats();
    const runInfo = {
      at: feed.generatedAt,
      quick: !!opts.quick,
      totalMs: Math.round(performance.now() - T0),
      timings,
      history: hist.length,
      historyMode: histMode,
      subscribedChannels: subs.length,
      searches: searchJobs.length,
      seeds: seeds.length,
      hits: { ...hitsBy, related: relHits, tournesol: tnHits },
      unique: all.length,
      eligible: pool1.length,
      nearDuplicates: dupes,
      dropped: drop,
      feed: feed.items.length,
      newChannels: feed.items.filter((i) => i.known === "new").length,
      gaming: ordered.filter(gamingOf).length,
      under10min: feed.items.filter((i) => (i.durationS ?? 0) < 600).length,
      feedback: { events: events.length, dismissed: dismissed.size, blockedChannels: blocked.length, clicks: clicked.size },
      calls: { innertube: stats.anon, errors: stats.errors, oembed: short.length, dearrow: ordered.length, dearrowUsed: dearrowN },
      rankError,
      llm: { calls: llm.calls, ms: Math.round(llm.ms), costUsd: +llm.costUsd.toFixed(4), inTok: llm.inTok, outTok: llm.outTok, thinkTok: llm.thinkTok }
    };
    for (const it of feed.items) {
      const s = state.shown[it.id] ?? { n: 0, first: now, last: 0 };
      s.n++;
      s.last = now;
      state.shown[it.id] = s;
    }
    for (const [id, s] of Object.entries(state.shown))
      if (now - s.last > 60 * DAY)
        delete state.shown[id];
    state.runs = [...state.runs, runInfo].slice(-50);
    await io.save("feed", feed);
    await io.save("state", state);
    return { feed, runInfo, rankError };
  }

  // tools/discover/account.ts
  var slim = (v) => ({ id: v.id, title: v.title, channel: v.channel, channelId: v.channelId, durationS: v.durationS, views: null, ageDays: null });
  function mergeAccount(body, old) {
    const recent = videosIn(body?.history ?? []).map(slim);
    if (recent.length < (old ? 5 : 50))
      return { result: { ok: false, error: `only ${recent.length} history items (signed out, or history paused?)` } };
    const seen = new Set(recent.map((v) => v.id));
    const known = new Set((old?.history ?? []).map((v) => v.id));
    const subscribed = (Array.isArray(body.channels) ? body.channels : []).map((x) => x?.channelRenderer).filter((c) => c?.channelId).map((c) => {
      const subsText = [c.videoCountText?.simpleText, c.subscriberCountText?.simpleText].find((s) => /subscriber/i.test(s ?? ""));
      return { id: c.channelId, name: c.title?.simpleText ?? "", subs: parseCount(subsText) };
    });
    const ids = (cards, prev = []) => {
      const l = [...videosIn(cards ?? []).map((v) => v.id), ...(Array.isArray(cards) ? cards : []).map((c) => c?.playlistVideoRenderer?.videoId).filter(Boolean)];
      return l.length ? l : prev;
    };
    const now = Date.now();
    const next = {
      at: now,
      fullAt: body.full ? now : old?.fullAt ?? 0,
      history: [...recent, ...(old?.history ?? []).filter((v) => !seen.has(v.id))].slice(0, 800),
      subscribed: subscribed.length > (old?.subscribed.length ?? 0) * 0.8 ? subscribed : old?.subscribed ?? [],
      home: ids(body.home, old?.home),
      subsFeed: ids(body.subsFeed, old?.subsFeed),
      watchLater: ids(body.watchLater, old?.watchLater)
    };
    return { next, result: { ok: true, history: next.history.length, added: recent.filter((v) => !known.has(v.id)).length, subscribed: next.subscribed.length, full: !!body.full } };
  }

  // tools/discover/events.ts
  var TYPES = new Set(["impression", "click", "dismiss", "dismiss_channel"]);
  function cleanEvents(body) {
    const now = new Date().toISOString();
    return (Array.isArray(body) ? body : [body]).filter((e) => e && TYPES.has(e.type) && (e.id || e.channelId || e.channel)).slice(0, 2000).map((e) => ({ t: e.t ?? now, type: e.type, id: e.id, channelId: e.channelId, channel: e.channel, interest: e.interest }));
  }
  function visibleFeed(feed, events, n = 24) {
    const goneIds = new Set(events.filter((e) => e.type === "dismiss" || e.type === "click").map((e) => e.id));
    const goneCh = new Set(events.filter((e) => e.type === "dismiss_channel").map((e) => e.channelId || e.channel));
    const items = (feed?.items ?? []).filter((it) => !goneIds.has(it.id) && !goneCh.has(it.channelId) && !goneCh.has(it.channel)).slice(0, n);
    return { generatedAt: feed?.generatedAt ?? null, items };
  }

  // tools/discover/browser.ts
  globalThis.YTH_ENGINE = { discover, Abort, mergeAccount, cleanEvents, visibleFeed, askWithKey, checkKey, KEYED, setConfig, setTransport, topicsView, cleanTopics };
})();
