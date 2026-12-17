// What you did with the picks: seen, opened, "not interested", "not this channel".
export type Ev = { t: string; type: string; id?: string; channelId?: string; channel?: string; interest?: string };
const TYPES = new Set(["impression", "click", "dismiss", "dismiss_channel"]);

/** One event or a list, as the extension sends it -> clean events. */
export function cleanEvents(body: any): Ev[] {
  const now = new Date().toISOString();
  return (Array.isArray(body) ? body : [body]).filter(e => e && TYPES.has(e.type) && (e.id || e.channelId || e.channel)).slice(0, 2000)
    .map(e => ({ t: e.t ?? now, type: e.type, id: e.id, channelId: e.channelId, channel: e.channel, interest: e.interest }));
}

/** The feed minus the videos you opened or turned down since it was made. */
export function visibleFeed(feed: any, events: Ev[], n = 24) {
  const goneIds = new Set(events.filter(e => e.type === "dismiss" || e.type === "click").map(e => e.id));
  const goneCh = new Set(events.filter(e => e.type === "dismiss_channel").map(e => e.channelId || e.channel));
  const items = (feed?.items ?? []).filter((it: any) => !goneIds.has(it.id) && !goneCh.has(it.channelId) && !goneCh.has(it.channel)).slice(0, n);
  return { generatedAt: feed?.generatedAt ?? null, items };
}
