// Offline test: run extension/filter.js against a real ytInitialData dump.
import { readFileSync } from "node:fs";
import { join } from "node:path";
new Function(readFileSync(join(import.meta.dir, "../extension/filter.js"), "utf8"))();
const Y = (globalThis as any).YTH;
const data = JSON.parse(readFileSync(join(import.meta.dir, "../data/cache/initial.json"), "utf8"));
const grid = Y.homeGrid(data);
if (!grid) throw new Error("no home grid in dump");
const before = grid.contents.length;
const sample = grid.contents.map((i: any) => i.richItemRenderer?.content?.lockupViewModel).filter(Boolean).slice(0, 5).map(Y.describe);
console.log("describe sample:", sample);
const state = { seen: {}, watched: {}, session: Y.newSession() };
const r = Y.filterItems(grid.contents, Y.DEFAULTS, state);
console.log("items", before, "->", r.items.length, r.stats);
console.log("news:", r.news.map((n: any) => `${n.channel}: ${n.title}`));
console.log("last item kept is continuation:", !!r.items.at(-1).continuationItemRenderer, "tokens:", Y.continuationTokens(r.items).length);
// simulate 3 more loads where every kept video was shown
const seen: any = {};
let ids = r.items.map((i: any) => i.richItemRenderer?.content?.lockupViewModel?.contentId).filter(Boolean);
for (let load = 2; load <= 4; load++) {
  ids.slice(0, 24).forEach((id: string) => seen[id] = { n: (seen[id]?.n ?? 0) + 1, t: Date.now() });
  const r2 = Y.filterItems(grid.contents, Y.DEFAULTS, { seen, watched: {}, session: Y.newSession() });
  const ids2 = r2.items.map((i: any) => i.richItemRenderer?.content?.lockupViewModel?.contentId).filter(Boolean);
  const top = ids2.slice(0, 12), prevTop = ids.slice(0, 12);
  console.log(`load ${load}: kept ${r2.stats.kept}, seen-hidden ${r2.stats.seen}, top12 overlap with previous: ${top.filter((x: string) => prevTop.includes(x)).length}/12`);
  ids = ids2;
}
