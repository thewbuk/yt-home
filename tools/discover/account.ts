// The signed-in half of discovery: watch history, subscriptions, home, subscriptions feed, Watch Later.
// The extension reads these inside the signed-in YouTube page (main.js, readAccount) and POSTs only the video and
// channel cards to the server (POST /account), or keeps them itself when Discover runs in the browser. They are parsed here
// and kept as slim lists, so no server ever holds a Google session.
import { videosIn, parseCount, type Video } from "./innertube";

export type Channel = { id: string; name: string; subs: number | null };
export type Account = { at: number; fullAt: number; history: Video[]; subscribed: Channel[]; home: string[]; subsFeed: string[]; watchLater: string[] };

const slim = (v: Video): Video => ({ id: v.id, title: v.title, channel: v.channel, channelId: v.channelId, durationS: v.durationS, views: null, ageDays: null });

/** body: { full, history, channels, home, subsFeed, watchLater }, each a list of raw YouTube cards. Empty lists keep the old value. */
export type Merged = { next?: Account; result: { ok: boolean; error?: string; history?: number; added?: number; subscribed?: number; full?: boolean } };
export function mergeAccount(body: any, old: Account | null): Merged {
  const recent = videosIn(body?.history ?? []).map(slim);
  if (recent.length < (old ? 5 : 50)) return { result: { ok: false, error: `only ${recent.length} history items (signed out, or history paused?)` } };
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
  return { next, result: { ok: true, history: next.history.length, added: recent.filter(v => !known.has(v.id)).length, subscribed: next.subscribed.length, full: !!body.full } };
}
