// Interest profile from watch history + subscriptions, named by Claude. Cached for 7 days.
import type { Video } from "./innertube";
import type { Channel } from "./account";
import type { Ask } from "./ask";
import { config } from "./config";

export type Interest = { name: string; weight: number; description: string; queries: string[]; keywords: string[]; exampleChannels: string[]; seed?: boolean; mine?: boolean };
/** Your own changes to the topics, from the popup: names to leave out and names to add. */
export type Topics = { removed: string[]; added: string[] };
export type Profile = { builtAt: string; historyN: number; topChannels: { name: string; id: string; n: number }[]; interests: Interest[]; avoid: string[]; fallback?: boolean };

export function channelCounts(hist: Video[]) {
  const m = new Map<string, { name: string; id: string; n: number }>();
  for (const v of hist) {
    if (!v.channelId && !v.channel) continue;
    const k = v.channelId || v.channel;
    const e = m.get(k) ?? { name: v.channel, id: v.channelId, n: 0 };
    e.n++;
    m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.n - a.n);
}

const LIST = { type: "array", items: { type: "string" } };
const PROFILE_SCHEMA = { type: "object", additionalProperties: false, required: ["interests", "avoid"], properties: { avoid: LIST, interests: { type: "array", items: {
  type: "object", additionalProperties: false, required: ["name", "weight", "description", "queries", "keywords", "exampleChannels"],
  properties: { name: { type: "string" }, weight: { type: "number" }, description: { type: "string" }, queries: LIST, keywords: LIST, exampleChannels: LIST } } } } };

export async function buildProfile(hist: Video[], subs: Channel[], ask: Ask, removed: string[] = []): Promise<Profile> {
  const top = channelCounts(hist);
  const longform = hist.filter(v => (v.durationS ?? 999) >= 90);
  const lines = longform.slice(0, 350).map(v => `- ${v.title} [${v.channel}]`).join("\n");
  const chans = top.slice(0, 50).map(c => `${c.name} (${c.n})`).join(", ");
  const subNames = subs.slice(0, 200).map(c => c.name).join(", ");
  // recent titles per top channel: queries should come from the specific topics the user actually clicks
  const perChan = top.slice(0, 15).map(c => `${c.name}: ${hist.filter(v => (v.channelId || v.channel) === (c.id || c.name)).slice(0, 5).map(v => `"${v.title}"`).join("; ")}`).join("\n");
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

${removed.length ? `The person removed these topics, so leave them out and don't rename them back in: ${removed.join("; ")}.\n\n` : ""}Also give "avoid": up to 8 short phrases for content types this person clearly does NOT watch (inferred, e.g. "reaction videos", "kids content").

Return: {"interests":[...],"avoid":[...]}

MOST-WATCHED CHANNELS: ${chans}

SUBSCRIPTIONS (sample): ${subNames}

RECENT TITLES BY TOP CHANNEL:
${perChan}

HISTORY:
${lines}`;
  const r = await ask(system, prompt, PROFILE_SCHEMA) as { interests: Interest[]; avoid: string[] };
  const interests = (r.interests ?? []).filter(i => i?.name && i.queries?.length).slice(0, 12);
  const sum = interests.reduce((a, i) => a + (i.weight || 0), 0) || 1;
  for (const i of interests) {
    i.weight = (i.weight || 1 / interests.length) / sum;
    i.keywords = (i.keywords ?? []).map(k => k.toLowerCase());
  }
  return withSeeds({ builtAt: new Date().toISOString(), historyN: hist.length, topChannels: top.slice(0, 60), interests, avoid: r.avoid ?? [] });
}

/** Long-term interests from the config. Added at low weight so they stay in the mix when the recent history has none of them. */
const seedInterests = (): Interest[] => config.seeds.map(s => ({ exampleChannels: [], ...s, weight: 0, seed: true }));
export const SEED_WEIGHT = 0.025;

/** Adds the long-term seeds (if missing) and renormalises: learned interests share 1 - seeds. */
export function withSeeds(p: Profile): Profile {
  const learned = p.interests.filter(i => !i.seed);
  const seeds = seedInterests().filter(s => !learned.some(l => l.name.toLowerCase() === s.name.toLowerCase())).map(s => ({ ...s, weight: SEED_WEIGHT }));
  const share = 1 - seeds.length * SEED_WEIGHT;
  const sum = learned.reduce((a, i) => a + i.weight, 0) || 1;
  for (const i of learned) i.weight = (i.weight / sum) * share;
  p.interests = [...learned, ...seeds];
  return p;
}

/** No Claude: one interest per most-watched channel, searched by the words of its recent titles. */
export function fallbackProfile(hist: Video[]): Profile {
  const top = channelCounts(hist);
  const interests: Interest[] = top.slice(0, 10).map(c => {
    const titles = hist.filter(v => (v.channelId || v.channel) === (c.id || c.name) && (v.durationS ?? 999) >= 240).map(v => v.title);
    const own = new Set(tokens(c.name)), freq = new Map<string, number>();
    for (const t of titles) for (const w of new Set(tokens(t))) if (!own.has(w) && !/^\d+$/.test(w)) freq.set(w, (freq.get(w) ?? 0) + 1);
    const queries = titles.slice(0, 6).map(t => tokens(t).filter(w => !own.has(w) && !/^\d+$/.test(w)).slice(0, 5).join(" ")).filter(q => q.includes(" "));
    return { name: c.name, weight: c.n, description: `Videos like those on ${c.name}.`, queries, keywords: [...freq].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w]) => w), exampleChannels: [c.name] };
  }).filter(i => i.queries.length);
  return withSeeds({ builtAt: new Date().toISOString(), historyN: hist.length, topChannels: top.slice(0, 60), interests, avoid: [], fallback: true });
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** A topic you typed in: searched for under its own name, at the weight of an average learned interest. */
function mine(name: string, weight: number): Interest {
  return { name, weight, description: `Videos about ${name}.`, queries: [name, `${name} explained`, `${name} documentary`, `${name} deep dive`, `the history of ${name}`, `${name} in depth`],
    keywords: [...new Set(tokens(name))], exampleChannels: [], mine: true };
}
/** What the popup shows: the topics as they will be searched, and your changes. */
export function topicsView(p: Profile | null, t: Topics) {
  const shown = p ? applyTopics(withSeeds(structuredClone(p)), t).interests : t.added.map(a => mine(a, 1 / Math.max(1, t.added.length)));
  return { ok: true, fallback: !!p?.fallback, learned: !!p, removed: t.removed, added: t.added,
    interests: shown.map(i => ({ name: i.name, weight: +i.weight.toFixed(3), seed: !!i.seed, mine: !!i.mine })) };
}
const list = (x: any) => Array.isArray(x) ? [...new Set(x.filter((s: any) => typeof s === "string").map((s: string) => s.trim().slice(0, 80)).filter(Boolean))].slice(0, 40) as string[] : null;
export function cleanTopics(b: any): Topics | null { const removed = list(b?.removed), added = list(b?.added); return removed && added ? { removed, added } : null; }

/** Applies your changes: removed topics go (and are avoided), added ones come in. */
export function applyTopics(p: Profile, t: Topics | null | undefined): Profile {
  if (!t) return p;
  const kept = p.interests.filter(i => !t.removed.some(r => same(r, i.name)));
  const learned = kept.filter(i => !i.seed);
  const extra = t.added.filter(a => !kept.some(i => same(i.name, a)) && !t.removed.some(r => same(r, a)));
  const each = 1 / Math.max(4, learned.length + extra.length);
  const scale = learned.length ? 1 - each * extra.length : 0;
  const sum = learned.reduce((s, i) => s + i.weight, 0) || 1;
  for (const i of learned) i.weight = i.weight / sum * scale;
  return { ...p, interests: [...learned, ...extra.map(a => mine(a, learned.length ? each : 1 / extra.length)), ...kept.filter(i => i.seed)], avoid: [...new Set([...p.avoid, ...t.removed])] };
}

/** Jaccard similarity of title token sets. */
export function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

const STOP = new Set("the a an and or of to in on for with is are was how why what i my your you this that it its at by from vs new video full episode part".split(" "));
export function tokens(s: string): string[] {
  return s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(t => t.length > 2 && !STOP.has(t));
}

/** Lexical match of a title against each interest; returns best interest index and score 0..1. */
export function matchInterest(title: string, interests: Interest[]): { idx: number; score: number } {
  const t = " " + title.toLowerCase() + " ";
  const toks = new Set(tokens(title));
  let best = { idx: -1, score: 0 };
  interests.forEach((it, idx) => {
    let hits = 0;
    for (const k of it.keywords) {
      if (k.includes(" ") ? t.includes(k) : toks.has(k) || toks.has(k.replace(/s$/, ""))) hits++;
    }
    for (const w of tokens(it.name)) if (toks.has(w)) hits += 0.5;
    const score = Math.min(1, hits / 2);
    if (score > best.score) best = { idx, score };
  });
  return best;
}
