// Discovery engine, end to end. It runs on the server (run.ts) and inside the extension (browser.ts, built into
// extension/engine.js), so it never touches files: io brings the inputs and stores the results.
//
// 1. account    watch history, subscriptions, home, Watch Later, read by the extension in the signed-in YouTube page
//               (account.ts). Nothing here needs a Google login.
// 2. feedback   dismissed videos/channels, clicks -> affinities
// 3. profile    8-12 learned interests named by the AI (Claude or OpenAI, see ask.ts), or your most-watched channels
//               without one (cached 7 days), plus the low-weight seeds from the config
// 4. candidates anonymous InnerTube: rotating searches per interest, topic searches from top channels' recent
//               titles, related ("up next") of recent watches, Tournesol
// 5. filter     watched / already in YT feeds / dismissed / blocked channels / Shorts / <8 min (unless clearly
//               substantive) / benchmark & patch-test spam / shown too often
// 6. score      hand-tuned score x feedback affinities -> near-duplicate collapse (Jaccard > 0.5)
// 7. enrich     shortlist only: subscriber counts (cached 30 days), original titles via oEmbed
// 8. rank       diversity (gaming <= 8 in shortlist) -> the AI, when there is one -> interleave, caps (gaming <= 4 of 40)
// 9. output     the feed, candidates for tuning, and the state the next run needs
import { search, related, channelSubs, oembedTitle, sleep, SEARCH, stats as itStats, type Video } from "./innertube";
import { buildProfile, fallbackProfile, applyTopics, channelCounts, matchInterest, withSeeds, tokens, jaccard, type Profile, type Topics } from "./profile";
import { AskError, newStats, type Ask } from "./ask";
import type { Account } from "./account";
import type { Ev } from "./events";
import { config } from "./config";

const FEED_SIZE = 40;
const DAY = 86_400_000;
const PICKS_SCHEMA = { type: "object", additionalProperties: false, required: ["picks"], properties: { picks: { type: "array", items: {
  type: "object", additionalProperties: false, required: ["i", "interest", "why"], properties: { i: { type: "integer" }, interest: { type: "string" }, why: { type: "string" } } } } } };

export type State = {
  shown: Record<string, { n: number; first: number; last: number }>;
  runs: any[];
  cache: { subs: Record<string, { n: number | null; at: number }> };
  rotation: Record<string, number>;
  affinity: { interest: Record<string, number>; channel: Record<string, number> };
  feedback: { cursor: string; dismissed: string[]; blockedChannels: { id?: string; name?: string }[] };
};
export type IO = {
  account: Account | null;
  events: Ev[];
  state: State; // {} on the first run
  profile: Profile | null;
  ask: Ask | null; // null: no AI
  topics?: Topics | null; // your changes to the topics
  save(what: "profile" | "candidates" | "feed" | "state", value: any): unknown;
  log(...a: unknown[]): void;
};
export type Opts = { quick?: boolean; reprofile?: boolean };
/** The run can't continue and the previous feed stays. 2: too little history, 3: YouTube gave almost nothing, 4: no history at all. */
export class Abort extends Error { constructor(public code: number, message: string) { super(message); } }
const reasonOf = (e: unknown) => e instanceof AskError ? e.reason : "other";

export async function discover(io: IO, opts: Opts = {}) {
  const GAMING_CAP = config.gamingCap;
  itStats.anon = itStats.errors = 0;
  const T0 = performance.now();
  const timings: Record<string, number> = {};
  let tPhase = performance.now();
  const phase = (name: string) => { const now = performance.now(); timings[name] = Math.round(now - tPhase); tPhase = now; };
  const log = (...a: unknown[]) => io.log(`[${((performance.now() - T0) / 1000).toFixed(1)}s]`, ...a);
  async function pool<T, R>(items: T[], n: number, fn: (x: T, i: number) => Promise<R>): Promise<(R | undefined)[]> {
    const out: (R | undefined)[] = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        try { out[i] = await fn(items[i], i); } catch (e) { log("  !", String(e).slice(0, 120)); }
        await sleep(150 + Math.random() * 350);
      }
    }));
    return out;
  }

  // ---------------- state ----------------
  const state = io.state;
  state.shown ??= {}; state.runs ??= []; state.cache ??= { subs: {} }; state.cache.subs ??= {};
  state.rotation ??= {}; state.affinity ??= { interest: {}, channel: {} };
  state.feedback ??= { cursor: "", dismissed: [], blockedChannels: [] };

  // ---------------- 1. account ----------------
  const account = io.account;
  if (!account) throw new Abort(4, "no watch history yet. Open YouTube in the browser with the extension installed; it sends your lists within seconds.");
  const hist = account.history;
  const histMode = `${((Date.now() - account.at) / 3600e3).toFixed(1)}h old`;
  const subs = account.subscribed;
  const homeIds = new Set(account.home), subsFeedIds = new Set(account.subsFeed), wlIds = new Set(account.watchLater);
  log(`account: history ${hist.length} [${histMode}], subscribed channels ${subs.length}, home ${homeIds.size}, subs feed ${subsFeedIds.size}, WL ${wlIds.size}`);
  if (hist.length < 50) throw new Abort(2, `history returned ${hist.length} items; keeping the previous feed`);
  phase("account");

  // ---------------- 2. feedback ----------------
  const events = io.events;
  const dismissed = new Set(state.feedback.dismissed);
  const blocked = state.feedback.blockedChannels;
  const clicked = new Set<string>();
  const impressed = new Map<string, number>();
  for (const e of events) {
    if (e.type === "dismiss" && e.id) dismissed.add(e.id);
    if (e.type === "dismiss_channel" && (e.channelId || e.channel) && !blocked.some(b => (e.channelId && b.id === e.channelId) || (!e.channelId && b.name === e.channel)))
      blocked.push({ id: e.channelId, name: e.channel });
    if (e.type === "click" && e.id) clicked.add(e.id);
    if (e.type === "impression" && e.id) impressed.set(e.id, (impressed.get(e.id) ?? 0) + 1);
  }
  state.feedback.dismissed = [...dismissed];
  // affinities: decay toward 1 every run, then apply only events newer than the cursor
  const aff = state.affinity;
  for (const m of [aff.interest, aff.channel]) for (const k of Object.keys(m)) { m[k] = 1 + (m[k] - 1) * 0.97; if (Math.abs(m[k] - 1) < 0.01) delete m[k]; }
  const fresh = events.filter(e => e.t > state.feedback.cursor);
  const bumpAff = (m: Record<string, number>, k: string | undefined, f: number, lo: number, hi: number) => { if (k) m[k] = Math.max(lo, Math.min(hi, (m[k] ?? 1) * f)); };
  for (const e of fresh) {
    if (e.type === "click") { bumpAff(aff.interest, e.interest, 1.15, 0.5, 2); bumpAff(aff.channel, e.channelId, 1.3, 0.3, 2.5); }
    if (e.type === "dismiss") { bumpAff(aff.interest, e.interest, 0.92, 0.5, 2); bumpAff(aff.channel, e.channelId, 0.7, 0.3, 2.5); }
  }
  if (events.length) state.feedback.cursor = events.reduce((m, e) => (e.t > m ? e.t : m), state.feedback.cursor);
  const isBlocked = (c: { channelId: string; channel: string }) => blocked.some(b => (b.id && b.id === c.channelId) || (b.name && b.name.toLowerCase() === c.channel.toLowerCase()));
  log(`feedback: ${events.length} events (${fresh.length} new), ${dismissed.size} dismissed videos, ${blocked.length} blocked channels, ${clicked.size} clicks, ${impressed.size} impressed`);
  phase("feedback");

  // ---------------- 3. profile ----------------
  let profile = io.profile;
  let rankError = "";
  if (!profile || (profile.fallback && io.ask) || opts.reprofile || (!opts.quick && Date.now() - Date.parse(profile.builtAt) > 7 * DAY)) {
    log(io.ask ? `profile: asking ${io.ask.label}…` : "profile: building without AI…");
    try {
      if (!io.ask) throw new Error("ranking without AI");
      profile = await buildProfile(hist, subs, io.ask, io.topics?.removed);
    } catch (e) {
      if (io.ask) rankError = reasonOf(e);
      log(`profile: ${io.ask ? `${io.ask.label} failed, ` : ""}${profile && !profile.fallback ? "keeping the previous one" : "using your most-watched channels instead"}:`, String(e).slice(0, 160));
      if (!profile || profile.fallback) profile = fallbackProfile(hist);
    }
  }
  profile = withSeeds(profile);
  await io.save("profile", profile); // as learned: your changes are applied on top every run, so they can be undone
  profile = applyTopics(profile, io.topics);
  const interests = profile.interests;
  const isGaming = (name: string | undefined) => /gam(e|ing)|gta|esport|minecraft|fortnite|open-world/i.test(name ?? "");
  log("interests:", interests.map(i => `${i.name} ${(i.weight * 100).toFixed(1)}%${aff.interest[i.name] ? ` x${aff.interest[i.name].toFixed(2)}` : ""}`).join(" · "));
  phase("profile");

  // ---------------- 4. candidates ----------------
  type Cand = Video & { sources: string[]; seedIds: Set<string>; queryInterests: Set<number>; seedTitle?: string; translatedTitle?: string };
  const cands = new Map<string, Cand>();
  function add(v: Video, source: string, opts: { interest?: number; seed?: Video } = {}) {
    let c = cands.get(v.id);
    if (!c) { c = { ...v, sources: [], seedIds: new Set(), queryInterests: new Set() }; cands.set(v.id, c); }
    else {
      c.views ??= v.views; c.ageDays ??= v.ageDays; c.durationS ??= v.durationS; c.snippet ??= v.snippet;
      if (!c.channelId) { c.channelId = v.channelId; c.channel = v.channel; }
    }
    if (!c.sources.includes(source)) c.sources.push(source);
    if (opts.interest !== undefined) c.queryInterests.add(opts.interest);
    if (opts.seed) { c.seedIds.add(opts.seed.id); c.seedTitle ??= opts.seed.title; }
  }

  // rotating interest queries: each run takes the next 1-3 queries of each interest
  const learned = interests.filter(i => !i.seed);
  const maxW = Math.max(0.01, ...learned.map(i => i.weight));
  const PARAMS = [SEARCH.videoThisMonth, SEARCH.videoAnyDate, SEARCH.videoThisWeek];
  const searchJobs: { q: string; p: string; i: number; src: string }[] = [];
  interests.forEach((it, i) => {
    const k = it.seed ? 1 : it.mine || it.weight >= maxW * 0.6 ? 3 : 2;
    const cur = state.rotation[it.name] ?? 0;
    for (let j = 0; j < k && j < it.queries.length; j++) searchJobs.push({ q: it.queries[(cur + j) % it.queries.length], p: it.seed ? SEARCH.videoAnyDate : PARAMS[j], i, src: it.seed ? "seed" : "search" });
    state.rotation[it.name] = (cur + k) % Math.max(1, it.queries.length);
  });
  // topic queries from the newest watched title of 6 top channels (rotating through the top 20)
  const topCh = profile.topChannels.slice(0, 20);
  const chCur = state.rotation["_channels"] ?? 0;
  for (let j = 0; j < 6 && topCh.length; j++) {
    const ch = topCh[(chCur + j) % topCh.length];
    const v = hist.find(h => (h.channelId || h.channel) === (ch.id || ch.name) && (h.durationS ?? 0) >= 240);
    if (!v) continue;
    const toks = tokens(v.title).filter(t => !/^\d+$/.test(t) && !tokens(ch.name).includes(t)).slice(0, 5);
    if (toks.length < 2) continue;
    const lex = matchInterest(v.title, interests);
    searchJobs.push({ q: toks.join(" "), p: SEARCH.videoThisMonth, i: lex.idx, src: "channel-topic" });
  }
  state.rotation["_channels"] = (chCur + 6) % Math.max(1, topCh.length);
  const hitsBy: Record<string, number> = {};
  await pool(searchJobs, 4, async j => {
    const r = await search(j.q, j.p);
    hitsBy[j.src] = (hitsBy[j.src] ?? 0) + r.length;
    r.forEach(v => add(v, j.src, j.i >= 0 ? { interest: j.i } : {}));
  });
  log(`search: ${searchJobs.length} queries →`, hitsBy);

  let relHits = 0;
  const seeds: Video[] = [];
  if (!opts.quick) {
    const seedChans = new Set<string>();
    for (const v of hist) {
      if ((v.durationS ?? 0) < 240 || seedChans.has(v.channelId || v.channel)) continue;
      seedChans.add(v.channelId || v.channel);
      seeds.push(v);
      if (seeds.length >= 16) break;
    }
    await pool(seeds, 4, async s => { const r = await related(s.id); relHits += r.length; r.forEach(v => add(v, "related", { seed: s })); });
    log(`related: ${seeds.length} seeds → ${relHits} hits`);
  }

  let tnHits = 0;
  try {
    const since = new Date(Date.now() - 120 * DAY).toISOString().slice(0, 10);
    const r = await fetch(`https://api.tournesol.app/polls/videos/recommendations/?limit=80&metadata%5Blanguage%5D=en&date_gte=${since}`);
    const j: any = await r.json();
    for (const e of j.results ?? []) {
      const m = e.entity?.metadata;
      if (!m?.video_id) continue;
      tnHits++;
      add({ id: m.video_id, title: m.name, channel: m.uploader ?? "", channelId: m.channel_id ?? "", durationS: m.duration ?? null, views: m.views ?? null, ageDays: m.publication_date ? (Date.now() - Date.parse(m.publication_date)) / DAY : null }, "tournesol");
    }
  } catch (e) { log("tournesol failed:", String(e).slice(0, 100)); }
  log(`tournesol: ${tnHits} hits`);
  phase("candidates");

  // ---------------- 5. filter ----------------
  const watched = new Set(hist.map(v => v.id));
  const subIds = new Set(subs.map(c => c.id));
  const subNames = new Set(subs.map(c => c.name.toLowerCase()));
  const histChan = new Map(channelCounts(hist).map(c => [c.id || c.name, c.n]));
  const drop: Record<string, number> = {};
  const bump = (k: string) => { drop[k] = (drop[k] ?? 0) + 1; return false; };
  const nonLatin = (s: string) => (s.match(/[^\p{Script=Latin}\p{N}\p{P}\p{S}\s]/gu)?.length ?? 0) / Math.max(1, s.length) > 0.3;
  const HW = /\b(rtx|gtx|rx ?\d{3,4}|radeon|geforce|ryzen|i[3579]-?\d|fps|1080p|1440p|2160p|4k|dlss|fsr|frame ?gen\w*|ray ?tracing|vram|ultra settings|low settings|steam deck|ps5 pro)\b/gi;
  const SPAM = /\b(benchmark\w*|fps test|performance test|tested on|patch( notes)? test|pc port test|settings guide|best settings|gameplay walkthrough|walkthrough|no commentary|full gameplay|let'?s play|part \d+|episode \d+ gameplay|live ?stream|reacts?|reaction|tier list|#shorts)\b/i;
  const SUBSTANTIVE = /\b(explain\w*|why|how|history|documentary|analysis|investigat\w*|lecture|science|engineering|story|inside|interview|essay)\b/i;
  const GAMEY = /\b(gta|minecraft|fortnite|warzone|call of duty|cod|roblox|valorant|gameplay|playthrough|speedrun)\b/i;
  function spamReason(c: Cand): string | null {
    const hw = c.title.match(HW)?.length ?? 0;
    if (SPAM.test(c.title)) return "spamPattern";
    if (hw >= 2) return "hardwareSpam";
    if (/\bvs\.?\b/i.test(c.title) && (hw >= 1 || GAMEY.test(c.title) || /\bv?\d+\.\d+/.test(c.title))) return "versusSpam";
    return null;
  }
  const all = [...cands.values()];
  const pool1 = all.filter(c => {
    if (dismissed.has(c.id)) return bump("dismissed");
    if (isBlocked(c)) return bump("blockedChannel");
    if (watched.has(c.id) || clicked.has(c.id)) return bump("watched");
    if (homeIds.has(c.id) || subsFeedIds.has(c.id) || wlIds.has(c.id)) return bump("alreadyInYTFeeds");
    if (c.durationS == null) return bump("noDuration(live/upcoming)");
    if (c.durationS < 90) return bump("short");
    if (c.durationS < 480 && !((c.views ?? 0) >= 50_000 && SUBSTANTIVE.test(c.title) && !GAMEY.test(c.title))) return bump("under8min");
    if (nonLatin(c.title)) return bump("nonLatin");
    if (c.views != null && c.views < 300) return bump("tooFewViews");
    const sr = spamReason(c);
    if (sr) return bump(sr);
    const s = state.shown[c.id];
    if (s && s.n >= 3 && Date.now() - s.last < 14 * DAY) return bump("shown3x");
    if (s && s.n >= 2 && impressed.has(c.id)) return bump("seenUnclicked"); // rotate: impressed in 2+ feeds, never clicked
    return true;
  });
  log(`filter: ${all.length} unique candidates → ${pool1.length} eligible`, drop);
  if (all.length < 200) throw new Abort(3, `only ${all.length} unique candidates (YouTube JSON change or rate limit?); keeping the previous feed`);
  phase("filter");

  // ---------------- 6. score ----------------
  const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  type Scored = Cand & { interestIdx: number; parts: Record<string, number>; score: number; known: "subscribed" | "watched-channel" | "new"; subsN: number | null; neighbour: number; toks: Set<string> };
  const subsCache = new Map<string, number | null>(subs.map(c => [c.id, c.subs]));
  for (const [id, e] of Object.entries(state.cache.subs)) if (Date.now() - e.at < 30 * DAY && !subsCache.has(id)) subsCache.set(id, e.n);
  const chanSeeds = new Map<string, Set<string>>();
  for (const c of pool1) {
    const k = c.channelId || c.channel;
    const s = chanSeeds.get(k) ?? new Set();
    c.seedIds.forEach(x => s.add(x)); c.queryInterests.forEach(x => s.add("q" + x));
    chanSeeds.set(k, s);
  }

  function score(c: Cand): Scored {
    const lex = matchInterest(`${c.title} ${c.snippet ?? ""}`, interests);
    let interestIdx = lex.idx;
    let interest = 0;
    if (c.queryInterests.size) {
      const qi = [...c.queryInterests].sort((a, b) => interests[b].weight - interests[a].weight)[0];
      if (lex.idx < 0 || lex.score < 0.5) interestIdx = qi;
      const it = interests[interestIdx];
      const w = it.mine ? 1 : it.seed ? 0.55 : it.weight / maxW; // seeds stay in play; topics you added count fully
      interest = (0.5 + 0.5 * w) * (0.6 + 0.4 * Math.max(lex.idx === interestIdx ? lex.score : 0, 0.25));
    } else if (lex.idx >= 0) {
      const it = interests[lex.idx];
      interest = (0.5 + 0.5 * (it.mine ? 1 : it.seed ? 0.55 : it.weight / maxW)) * (0.35 + 0.5 * lex.score);
    } else if (c.seedIds.size) {
      const sm = matchInterest(c.seedTitle ?? "", interests);
      interestIdx = sm.idx;
      interest = sm.idx >= 0 ? 0.3 : 0.2;
    }
    if (c.seedIds.size) interest = Math.min(1, interest + 0.1 * Math.min(c.seedIds.size, 3));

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
    const tinyChannel = subsN != null && subsN < 2000 ? 1 : 0; // very small channels are rarely good picks
    const neighbour = chanSeeds.get(chanKey)?.size ?? 0;
    const multi = clamp((c.sources.length - 1) * 0.5 + (neighbour >= 2 ? 0.5 : 0));
    const d = c.durationS! / 60;
    const durFit = d >= 10 && d <= 60 ? 1 : d >= 8 && d < 10 ? 0.8 : d > 60 && d <= 180 ? 0.75 : 0.4;
    const tn = c.sources.includes("tournesol") ? 1 : 0;
    const affI = aff.interest[interests[interestIdx]?.name ?? ""] ?? 1;
    const affC = aff.channel[c.channelId] ?? 1;
    const parts = { interest, quality, fresh, novelty, smallGood, multi, durFit, tn, tinyChannel, affI, affC };
    let s = 0.38 * interest + 0.2 * quality + 0.12 * fresh + 0.13 * novelty + 0.07 * smallGood + 0.05 * multi + 0.03 * durFit + 0.02 * tn - 0.08 * tinyChannel;
    s *= affI * affC;
    const shown = state.shown[c.id];
    if (shown && Date.now() - shown.last < 14 * DAY) s *= Math.pow(0.7, shown.n);
    return { ...c, interestIdx, parts, score: s, known, subsN, neighbour, toks: new Set(tokens(c.title)) };
  }

  /** Greedy near-duplicate collapse: keep the best-scored title of each cluster (token Jaccard > 0.5). */
  function collapse(list: Scored[]): { kept: Scored[]; dropped: number } {
    const kept: Scored[] = [];
    let dropped = 0;
    for (const c of list) {
      if (kept.some(k => jaccard(k.toks, c.toks) > 0.5)) { dropped++; continue; }
      kept.push(c);
    }
    return { kept, dropped };
  }

  function diverse(list: Scored[], n: number, maxPerChannel: number, maxKnown = Infinity, gamingCap = Infinity): Scored[] {
    const perChan = new Map<string, number>(), perInt = new Map<number, number>();
    const out: Scored[] = [];
    let knownN = 0, gamingN = 0;
    const cap = (i: number) => i < 0 ? Math.ceil(n * 0.15) : Math.max(3, Math.ceil(n * Math.max(interests[i].weight, 0.04) * 1.8));
    for (const pass of [0, 1]) {
      for (const c of list) {
        if (out.length >= n) break;
        if (out.includes(c)) continue;
        const k = c.channelId || c.channel;
        const gaming = isGaming(interests[c.interestIdx]?.name) || GAMEY.test(c.title);
        if ((perChan.get(k) ?? 0) >= maxPerChannel) continue;
        if (c.known === "subscribed" && knownN >= maxKnown) continue;
        if (gaming && gamingN >= gamingCap) continue;
        if (pass === 0 && (perInt.get(c.interestIdx) ?? 0) >= cap(c.interestIdx)) continue;
        out.push(c);
        perChan.set(k, (perChan.get(k) ?? 0) + 1);
        perInt.set(c.interestIdx, (perInt.get(c.interestIdx) ?? 0) + 1);
        if (c.known === "subscribed") knownN++;
        if (gaming) gamingN++;
      }
    }
    return out;
  }

  const rescore = () => collapse(pool1.map(score).sort((a, b) => b.score - a.score));
  let { kept: scored, dropped: dupes } = rescore();
  phase("score");

  // ---------------- 7. enrich shortlist ----------------
  const needSubs = [...new Set(diverse(scored, 90, 2, 6, 10).map(c => c.channelId).filter(id => id && !subsCache.has(id)))].slice(0, 60);
  await pool(needSubs, 4, async id => { const n = await channelSubs(id); subsCache.set(id, n); state.cache.subs[id] = { n, at: Date.now() }; });
  for (const [id, e] of Object.entries(state.cache.subs)) if (Date.now() - e.at > 60 * DAY) delete state.cache.subs[id];
  ({ kept: scored, dropped: dupes } = rescore());
  const short = diverse(scored, 72, 2, 6, 8);

  // original titles: InnerTube with hl=en machine-translates non-English titles; oEmbed returns the real one
  let retitled = 0;
  await pool(short, 8, async c => {
    const o = await oembedTitle(c.id);
    if (o && o.title !== c.title) { c.translatedTitle = c.title; c.title = o.title; retitled++; }
  });
  log(`enrich: ${needSubs.length} channel lookups (${subsCache.size} cached), ${retitled}/${short.length} original titles restored, ${dupes} near-duplicates collapsed`);
  phase("enrich");

  // ---------------- 8. rank ----------------
  const fmtAge = (d: number | null) => d == null ? "?" : d < 1 ? "today" : d < 14 ? `${Math.round(d)}d` : d < 60 ? `${Math.round(d / 7)}w` : d < 730 ? `${Math.round(d / 30)}mo` : `${Math.round(d / 365)}y`;
  const fmtN = (n: number | null) => n == null ? "?" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);
  const fmtDur = (s: number) => `${Math.floor(s / 3600) ? Math.floor(s / 3600) + ":" + String(Math.floor(s / 60) % 60).padStart(2, "0") : Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

  type Pick = { i: number; why: string; interest?: string };
  let picks: Pick[] = [];
  if (io.ask) {
    const list = short.map((c, i) => `${i}. "${c.title}"${c.translatedTitle ? ` (en: "${c.translatedTitle}")` : ""} | ${c.channel} (${fmtN(c.subsN)} subs${c.known !== "new" ? ", " + c.known : ""}) | ${fmtN(c.views)} views, ${fmtAge(c.ageDays)} old, ${fmtDur(c.durationS!)} | guess: ${interests[c.interestIdx]?.name ?? "?"}${c.seedTitle && c.sources.includes("related") ? ` | related to watched: "${c.seedTitle.slice(0, 60)}"` : ""}`).join("\n");
    const clicks = events.filter(e => e.type === "click").slice(-15).map(e => cands.get(e.id ?? "")?.title ?? e.id).filter(Boolean);
    const prompt = `You pick YouTube videos for one person. Their interests (with share of attention):
  ${interests.map(i => `- ${i.name} (${i.seed ? "long-term, low volume" : Math.round(i.weight * 100) + "%"}): ${i.description}`).join("\n")}
  They clearly avoid: ${profile.avoid.join(", ") || "-"}.
  Channels they watch most: ${profile.topChannels.slice(0, 25).map(c => c.name).join(", ")}.${clicks.length ? `\nRecently clicked from this row: ${clicks.join(" | ")}` : ""}

  Goal: a "Discover" row of genuinely good videos they would NOT otherwise see. Prefer: substantive, well-made, from channels new to them; small channels with outsized views are great. Reject: clickbait/rage bait, low-effort compilations, hardware/game benchmarks and settings tests, re-uploads, kids content, reaction videos, news clips with no depth, finance hype/trading predictions, languages other than ${config.languages.join(" or ")}, anything matching the avoid list, near-duplicates of each other (at most 2 videos on the same narrow topic). At most ${GAMING_CAP} gaming videos in total.

  Candidates:
  ${list}

  Choose exactly ${FEED_SIZE} of them (fewer only if there are not enough acceptable ones), best first, spread across interests, max 2 per channel. For each give a concrete "why" of at most 14 words that names what is good about THIS video for THIS person (no generic praise, don't repeat the title).
  Return JSON only: {"picks":[{"i":<number>,"interest":"<interest name>","why":"..."}]}`;
    try {
      const r: { picks: Pick[] } = await io.ask("You are a precise video curator. Output compact JSON only, no markdown.", prompt, PICKS_SCHEMA);
      picks = (r.picks ?? []).filter(p => Number.isInteger(p.i) && short[p.i]);
      rankError = "";
      log(`rank: ${io.ask.label} picked ${picks.length}/${short.length}`);
    } catch (e) { rankError = reasonOf(e); log("rank failed, using the score order:", String(e).slice(0, 160)); }
  }
  phase("rank");

  // ---------------- 9. output ----------------
  const autoWhy = (c: Scored) => c.sources.includes("related") && c.seedTitle ? `Up next from “${c.seedTitle.slice(0, 50)}”, which you watched` : `${c.known === "new" ? "New channel" : "Channel you know"}${c.subsN ? ` (${fmtN(c.subsN)} subs)` : ""}${profile.fallback ? ", because you watch" : " on"} ${interests[c.interestIdx]?.name ?? "your interests"}`;
  type Chosen = { c: Scored; why: string; interest: string; llm: boolean };
  const chosen: Chosen[] = [];
  const usedIdx = new Set<number>();
  const canonInterest = (name: string | undefined, c: Scored) => interests.find(i => i.name.toLowerCase() === (name ?? "").toLowerCase().trim())?.name ?? interests[c.interestIdx]?.name ?? "";
  for (const p of picks) { if (usedIdx.has(p.i)) continue; usedIdx.add(p.i); chosen.push({ c: short[p.i], why: p.why, interest: canonInterest(p.interest, short[p.i]), llm: true }); }
  const spill: Chosen[] = short.filter((_, i) => !usedIdx.has(i)).map(c => ({ c, why: autoWhy(c), interest: interests[c.interestIdx]?.name ?? "", llm: false }));

  // caps (per channel 2, per interest by weight, gaming <= GAMING_CAP), then interleave interests round robin
  const capOf = (name: string) => { const it = interests.find(i => i.name === name); return Math.max(it?.seed ? 2 : 3, Math.ceil(FEED_SIZE * (it?.weight ?? 0.05) * 1.6)); };
  const gamingOf = (x: Chosen) => isGaming(x.interest) || GAMEY.test(x.c.title);
  const final: Chosen[] = [];
  for (const x of [...chosen, ...spill]) {
    if (final.length >= FEED_SIZE) break;
    const k = x.c.channelId || x.c.channel;
    if (final.filter(y => (y.c.channelId || y.c.channel) === k).length >= 2) continue;
    if (final.filter(y => y.interest === x.interest).length >= capOf(x.interest)) continue;
    if (gamingOf(x) && final.filter(gamingOf).length >= GAMING_CAP) continue;
    final.push(x);
  }
  const groups = new Map<string, Chosen[]>();
  for (const x of final) groups.set(x.interest, [...(groups.get(x.interest) ?? []), x]);
  const ordered: Chosen[] = [];
  for (let r = 0; ordered.length < final.length; r++) for (const g of groups.values()) if (g[r]) ordered.push(g[r]);

  // DeArrow only for the final items, and only when it is a real community title (locked or upvoted)
  let dearrowN = 0;
  const dearrow = new Map<string, string>();
  await pool(ordered, 8, async x => {
    const r = await fetch(`https://sponsor.ajay.app/api/branding?videoID=${x.c.id}`);
    if (!r.ok) return;
    const j: any = await r.json();
    const t = j.titles?.find((t: any) => !t.original && (t.locked || t.votes >= 1));
    if (t?.title) { dearrow.set(x.c.id, t.title.replace(/(^|\s)>(\S)/g, "$1$2")); dearrowN++; }
  });

  const now = Date.now();
  const feed = {
    version: 1,
    generatedAt: new Date(now).toISOString(),
    ranked: picks.length > 0, // false: ordered by the score alone
    interests: interests.map(i => ({ name: i.name, weight: +i.weight.toFixed(3), ...(i.seed ? { seed: true } : {}) })),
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
      duration: fmtDur(c.durationS!),
      views: c.views,
      ageDays: c.ageDays == null ? null : +c.ageDays.toFixed(1),
      age: fmtAge(c.ageDays),
      publishedAt: c.ageDays == null ? null : new Date(now - c.ageDays * DAY).toISOString().slice(0, 10), // approximate: YouTube gives "3 days ago"
      interest,
      why,
      whySource: llm ? "llm" : "heuristic",
      score: +c.score.toFixed(3),
      sources: c.sources,
    })),
  };
  await io.save("candidates", scored.slice(0, 400).map(c => ({ id: c.id, title: c.title, channel: c.channel, score: +c.score.toFixed(3), parts: Object.fromEntries(Object.entries(c.parts).map(([k, v]) => [k, +v.toFixed(2)])), known: c.known, subs: c.subsN, views: c.views, age: fmtAge(c.ageDays), dur: fmtDur(c.durationS!), interest: interests[c.interestIdx]?.name, sources: c.sources })));
  phase("output");

  const llm = io.ask?.stats ?? newStats();
  const runInfo = {
    at: feed.generatedAt, quick: !!opts.quick, totalMs: Math.round(performance.now() - T0), timings,
    history: hist.length, historyMode: histMode, subscribedChannels: subs.length, searches: searchJobs.length, seeds: seeds.length,
    hits: { ...hitsBy, related: relHits, tournesol: tnHits }, unique: all.length, eligible: pool1.length, nearDuplicates: dupes, dropped: drop,
    feed: feed.items.length, newChannels: feed.items.filter(i => i.known === "new").length,
    gaming: ordered.filter(gamingOf).length, under10min: feed.items.filter(i => (i.durationS ?? 0) < 600).length,
    feedback: { events: events.length, dismissed: dismissed.size, blockedChannels: blocked.length, clicks: clicked.size },
    calls: { innertube: itStats.anon, errors: itStats.errors, oembed: short.length, dearrow: ordered.length, dearrowUsed: dearrowN },
    rankError, llm: { calls: llm.calls, ms: Math.round(llm.ms), costUsd: +llm.costUsd.toFixed(4), inTok: llm.inTok, outTok: llm.outTok, thinkTok: llm.thinkTok },
  };
  for (const it of feed.items) {
    const s = state.shown[it.id] ?? { n: 0, first: now, last: 0 };
    s.n++; s.last = now; state.shown[it.id] = s;
  }
  for (const [id, s] of Object.entries(state.shown)) if (now - s.last > 60 * DAY) delete state.shown[id];
  state.runs = [...state.runs, runInfo].slice(-50);
  await io.save("feed", feed);
  await io.save("state", state);
  return { feed, runInfo, rankError };
}
