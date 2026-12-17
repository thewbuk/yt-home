// The signed-in half of discovery: watch history, subscriptions, home, subscriptions feed, Watch Later.
// The extension reads these inside the signed-in YouTube page (main.js, readAccount) and POSTs only the video and
// channel cards to /account. We parse them here and keep slim lists, so the server never holds a Google session.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { videosIn, parseCount, type Video } from "./innertube";

export type Channel = { id: string; name: string; subs: number | null };
const FILE = join(import.meta.dir, "..", "..", "data", "discover", "account.json");
export type Account = { at: number; fullAt: number; history: Video[]; subscribed: Channel[]; home: string[]; subsFeed: string[]; watchLater: string[] };

export function readAccount(): Account | null {
  if (!existsSync(FILE)) return null;
  try { const a = JSON.parse(readFileSync(FILE, "utf8")); return Array.isArray(a.history) && a.history.length ? a : null; } catch { return null; }
}

const slim = (v: Video): Video => ({ id: v.id, title: v.title, channel: v.channel, channelId: v.channelId, durationS: v.durationS, views: null, ageDays: null });

/** body: { full, history, channels, home, subsFeed, watchLater }, each a list of raw YouTube cards. Empty lists keep the old value. */
export function saveAccount(body: any): { ok: boolean; error?: string; history?: number; added?: number; subscribed?: number; full?: boolean } {
  const old = readAccount();
  const recent = videosIn(body?.history ?? []).map(slim);
  if (recent.length < (old ? 5 : 50)) return { ok: false, error: `only ${recent.length} history items (signed out, or history paused?)` };
  const seen = new Set(recent.map(v => v.id));
  const known = new Set((old?.history ?? []).map(v => v.id));
  const subscribed: Channel[] = (Array.isArray(body.channels) ? body.channels : []).map((x: any) => x?.channelRenderer).filter((c: any) => c?.channelId).map((c: any) => {
    const subsText = [c.videoCountText?.simpleText, c.subscriberCountText?.simpleText].find((s: string | undefined) => /subscriber/i.test(s ?? ""));
    return { id: c.channelId, name: c.title?.simpleText ?? "", subs: parseCount(subsText) };
  });
  const ids = (cards: any, prev: string[] = []) => { const l = [...videosIn(cards ?? []).map(v => v.id), ...(Array.isArray(cards) ? cards : []).map((c: any) => c?.playlistVideoRenderer?.videoId).filter(Boolean)]; // playlists use their own card
    return l.length ? l : prev; };
  const now = Date.now();
  const next: Account = {
    at: now,
    fullAt: body.full ? now : old?.fullAt ?? 0,
    history: [...recent, ...(old?.history ?? []).filter(v => !seen.has(v.id))].slice(0, 800),
    // a partial channel list (a page failed) must not drop real subscriptions
    subscribed: subscribed.length > (old?.subscribed.length ?? 0) * 0.8 ? subscribed : old?.subscribed ?? [],
    home: ids(body.home, old?.home),
    subsFeed: ids(body.subsFeed, old?.subsFeed),
    watchLater: ids(body.watchLater, old?.watchLater),
  };
  writeFileSync(FILE + ".tmp", JSON.stringify(next));
  renameSync(FILE + ".tmp", FILE);
  return { ok: true, history: next.history.length, added: recent.filter(v => !known.has(v.id)).length, subscribed: next.subscribed.length, full: !!body.full };
}
