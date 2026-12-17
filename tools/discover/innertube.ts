// Minimal InnerTube client (WEB), anonymous only: nothing here is signed in.
import { config } from "./config";

const CLIENT_VERSION = "2.20261201.00.00";
export const stats = { anon: 0, errors: 0 };

/** Sends one InnerTube request and returns the JSON. The server posts it directly; the extension sends it through an open
 *  YouTube tab, because YouTube refuses requests that come from an extension. */
export type Transport = (endpoint: string, body: object, clientVersion: string) => Promise<any>;
let send: Transport = async (endpoint, body, clientVersion) => {
  const r = await fetch(`https://www.youtube.com/youtubei/v1/${endpoint}?prettyPrint=false`, { method: "POST", body: JSON.stringify(body), headers: {
    "content-type": "application/json",
    "x-youtube-client-name": "1",
    "x-youtube-client-version": clientVersion,
    "origin": "https://www.youtube.com",
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",
  } });
  if (!r.ok) throw new Error(`${endpoint} HTTP ${r.status}`);
  return r.json();
};
export const setTransport = (t: Transport) => { send = t; };
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function call(endpoint: string, body: Record<string, unknown>, opts: { retries?: number; hl?: string } = {}): Promise<any> {
  const client = { clientName: "WEB", clientVersion: CLIENT_VERSION, hl: opts.hl ?? "en", gl: config.region };
  for (let attempt = 0; ; attempt++) {
    try {
      const j = await send(endpoint, { context: { client }, ...body }, CLIENT_VERSION);
      stats.anon++;
      return j;
    } catch (e) {
      if (attempt >= (opts.retries ?? 1)) { stats.errors++; throw e; }
      await sleep(1500);
    }
  }
}

// ---------- parsing ----------
export type Video = {
  id: string; title: string; channel: string; channelId: string;
  durationS: number | null; views: number | null; ageDays: number | null;
  ageText?: string; snippet?: string; verified?: boolean;
};

export function collect(obj: any, key: string): any[] {
  const out: any[] = [];
  JSON.stringify(obj, (k, v) => { if (k === key) out.push(v); return v; });
  return out;
}

export function parseCount(s: string | undefined | null): number | null {
  if (!s) return null;
  const m = s.replace(/,/g, "").match(/([\d.]+)\s*([KMB])?/i);
  if (!m) return /no views/i.test(s) ? 0 : null;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || "").toUpperCase() as "K"] ?? 1;
  return Math.round(parseFloat(m[1]) * mult);
}

export function parseAge(s: string | undefined | null): number | null {
  if (!s) return null;
  const m = s.match(/(\d+)\s*(seconds?|minutes?|hours?|days?|weeks?|months?|years?|mo|s|m|h|d|w|y)\b/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const u = m[2].toLowerCase().replace(/(.{2,})s$/, "$1");
  const days: Record<string, number> = { second: 1 / 86400, s: 1 / 86400, minute: 1 / 1440, m: 1 / 1440, hour: 1 / 24, h: 1 / 24, day: 1, d: 1, week: 7, w: 7, month: 30, mo: 30, year: 365, y: 365 };
  return n * (days[u] ?? 1);
}

export function parseDuration(s: string | undefined | null): number | null {
  if (!s || !/^\d+(:\d+)+$/.test(s.trim())) return null;
  return s.trim().split(":").reduce((a, p) => a * 60 + parseInt(p, 10), 0);
}

export function fromVideoRenderer(v: any): Video | null {
  if (!v?.videoId) return null;
  const owner = v.ownerText?.runs?.[0] ?? v.longBylineText?.runs?.[0];
  return {
    id: v.videoId,
    title: v.title?.runs?.map((r: any) => r.text).join("") ?? v.title?.simpleText ?? "",
    channel: owner?.text ?? "",
    channelId: owner?.navigationEndpoint?.browseEndpoint?.browseId ?? JSON.stringify(v.ownerText ?? v.longBylineText ?? {}).match(/"browseId":"(UC[\w-]{22})"/)?.[1] ?? "",
    durationS: parseDuration(v.lengthText?.simpleText),
    views: parseCount(v.viewCountText?.simpleText ?? v.viewCountText?.runs?.map((r: any) => r.text).join("")),
    ageDays: parseAge(v.publishedTimeText?.simpleText),
    ageText: v.publishedTimeText?.simpleText,
    snippet: v.detailedMetadataSnippets?.[0]?.snippetText?.runs?.map((r: any) => r.text).join("")?.slice(0, 200),
    verified: !!v.ownerBadges?.some((b: any) => /VERIFIED/.test(b.metadataBadgeRenderer?.style ?? "")),
  };
}

export function fromLockup(l: any): Video | null {
  if (!l?.contentId || l.contentType !== "LOCKUP_CONTENT_TYPE_VIDEO") return null;
  const md = l.metadata?.lockupMetadataViewModel;
  const rows: string[][] = (md?.metadata?.contentMetadataViewModel?.metadataRows ?? []).map((r: any) => (r.metadataParts ?? []).map((p: any) => p.text?.content ?? ""));
  const flat = rows.flat();
  const viewsPart = flat.find(p => /views?$|^[\d.,]+[KMB]?$/i.test(p.trim()) && !/ago/.test(p));
  const agePart = flat.find(p => /ago|^\d+\s*(mo|y|w|d|h)\b/i.test(p.trim()) || /\d+(mo|y|w|d|h) ago/.test(p));
  const img = JSON.stringify(l.contentImage ?? {});
  const s = JSON.stringify(l);
  const live = /LIVE|UPCOMING/.test(img.match(/"badgeStyle":"([^"]+)"/)?.[1] ?? "") ;
  if (live) return null;
  return {
    id: l.contentId,
    title: md?.title?.content ?? "",
    channel: rows[0]?.[0] ?? "",
    channelId: s.match(/"browseId":"(UC[\w-]{22})"/)?.[1] ?? "",
    durationS: parseDuration(img.match(/"text":"(\d+(?::\d+)+)"/)?.[1]),
    views: parseCount(viewsPart),
    ageDays: parseAge(agePart),
    ageText: agePart,
  };
}

/** All video items anywhere in a response, deduped by id. */
export function videosIn(j: any): Video[] {
  const seen = new Set<string>();
  const out: Video[] = [];
  for (const v of [...collect(j, "videoRenderer").map(fromVideoRenderer), ...collect(j, "lockupViewModel").map(fromLockup)]) {
    if (v && !seen.has(v.id)) { seen.add(v.id); out.push(v); }
  }
  return out;
}

export function continuationToken(j: any): string | null {
  const c = collect(j, "continuationCommand").map((c: any) => c.token).filter(Boolean);
  return c.at(-1) ?? null;
}

// Search filters (2026: "sort by upload date" is gone; these are filter params).
export const SEARCH = {
  videoAnyDate: "EgIQAQ%3D%3D",
  videoThisMonth: "EgQIBBAB",
  videoThisWeek: "EgQIAxAB",
};

export async function search(query: string, params: string, hl = "en"): Promise<Video[]> {
  return videosIn(await call("search", { query, params: decodeURIComponent(params) }, { hl }));
}

export async function related(videoId: string): Promise<Video[]> {
  const j = await call("next", { videoId });
  // The watched video itself shows up in some primary-info renderers; drop it.
  return videosIn(j).filter(v => v.id !== videoId);
}

export async function channelSubs(channelId: string): Promise<number | null> {
  const j = await call("browse", { browseId: channelId });
  const s = JSON.stringify(j.header ?? j.metadata ?? {});
  const m = s.match(/"content":"([\d.,]+[KMB]?) subscribers?"/i) ?? JSON.stringify(j).match(/([\d.,]+[KMB]?) subscribers?/i);
  return m ? parseCount(m[1]) : null;
}

/** Original (untranslated) title + author via oEmbed. InnerTube with hl=en returns machine-translated titles for non-English videos. */
export async function oembedTitle(videoId: string): Promise<{ title: string; author: string } | null> {
  const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + videoId)}`);
  if (!r.ok) return null;
  const j: any = await r.json();
  return j?.title ? { title: j.title, author: j.author_name ?? "" } : null;
}
