// yt-home discovery server: serves data/discover/feed.json to the extension and records feedback.
// Also schedules the discovery job (tools/discover/run.ts) every RUN_EVERY_H hours.
//
//   GET  /health            -> { ok, host, feedAt, items, running, runStartedAt, lastRun, nextRunAt, account, ranker, rankers, rankError }
//   GET  /topics            -> { interests, fallback, removed, added }: what Discover looks for, and your changes
//   POST /topics            -> { removed, added }
//   POST /settings          -> { ranker: "claude-code" | "claude-api" | "openai" | "none" }, what picks the videos
//   GET  /feed?n=24         -> { generatedAt, items: [...] } minus dismissed videos/channels and clicked videos
//   POST /events            -> body: event or event[]; appended to data/discover/events.jsonl
//   POST /run[?quick=1|fresh=1] -> start a discovery run now (single-flight); fresh = rebuild the interest profile
//
//   POST /account           -> the signed-in lists (history, subscriptions, Watch Later...) the extension read
//                              in the browser; parsed and kept in data/discover/account.json. Cookies stay in the browser.
//
// Same machine: bun tools/discover/server.ts. Another machine on your network: tools/discover/deploy.sh. Every request needs
// "authorization: Bearer $YTH_TOKEN" when YTH_TOKEN is set; it must be set to listen beyond localhost.
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";
import { cleanEvents, visibleFeed } from "./events";
import { addEvents, ageH, available, DIR, file, loadConfig, ranker, readAccount, readEvents, readJson, readTopics, ROOT, saveAccount, setRanker, writeTopics } from "./store";
import { topicsView, cleanTopics } from "./profile";

const LOG = file("server.log");
const PORT = Number(process.env.YTH_PORT ?? 7777);
const HOST = process.env.YTH_HOST ?? "127.0.0.1";
const TOKEN = process.env.YTH_TOKEN ?? "";
if (!TOKEN && HOST !== "127.0.0.1") throw new Error("YTH_TOKEN is required when YTH_HOST is not 127.0.0.1");
const RUN_EVERY_H = Number(process.env.YTH_RUN_EVERY_H ?? 4);
loadConfig(); // a broken config.json should stop the server here, not every run

const log = (...a: any[]) => { const line = `${new Date().toISOString()} ${a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ")}\n`; process.stdout.write(line); try { appendFileSync(LOG, line); } catch {} };

const readFeed = () => readJson<any>("feed.json", { items: [] });

// ---- scheduler -----------------------------------------------------------------------------
let running: Promise<number> | null = null;
let lastRun: { at: string; code: number; ms: number } | null = null;
let runStartedAt: string | null = null;
function startRun(quick = false, fresh = false) {
  if (running) return false;
  const t0 = Date.now();
  runStartedAt = new Date(t0).toISOString();
  log("run start", { quick, fresh });
  const flags = fresh ? ["--reprofile"] : quick ? ["--quick"] : [];
  const proc = Bun.spawn([process.execPath, join(ROOT, "tools", "discover", "run.ts"), ...flags], {
    cwd: ROOT, stdout: Bun.file(file("run.log")), stderr: Bun.file(file("run.err.log")), windowsHide: true,
  });
  running = proc.exited.then(code => {
    lastRun = { at: new Date().toISOString(), code, ms: Date.now() - t0 };
    log("run end", lastRun);
    running = null;
    return code;
  });
  return true;
}
const feedAgeH = () => ageH("feed.json");
function tick() {
  if (feedAgeH() >= RUN_EVERY_H) startRun();
}
setTimeout(tick, 15_000);           // let the network come up after a boot
setInterval(tick, 15 * 60e3);

// ---- http ---------------------------------------------------------------------------------
// No CORS headers on purpose: the extension has host permission, and no web page should be able to read this. A page could
// still send a POST blind, so anything that says it comes from a web page is turned away.
const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Bun.serve({
  hostname: HOST,
  port: PORT,
  maxRequestBodySize: 64 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);
    if (/^https?:/.test(req.headers.get("origin") ?? "")) return json({ ok: false, error: "not for web pages" }, 403);
    if (TOKEN && req.headers.get("authorization") !== `Bearer ${TOKEN}`) return json({ ok: false, error: "bad token" }, 401);
    if (url.pathname === "/health") {
      const f = readFeed();
      const a = readAccount();
      const last = readJson<any>("state.json", {}).runs?.at(-1);
      return json({ ok: true, host: hostname(), ranker: ranker(), rankers: available(), rankError: last?.rankError ?? "", feedAt: f.generatedAt ?? null, items: (f.items || []).length, running: !!running, runStartedAt: running ? runStartedAt : null, lastRun,
        account: a && { at: a.at, fullAt: a.fullAt, history: a.history.length, subscribed: a.subscribed.length }, nextRunAt: new Date(Date.now() + Math.max(0, RUN_EVERY_H - Math.min(feedAgeH(), RUN_EVERY_H)) * 3600e3).toISOString() });
    }
    if (url.pathname === "/feed" && req.method === "GET") {
      const n = Math.min(60, Number(url.searchParams.get("n") ?? 24));
      return json(visibleFeed(readFeed(), readEvents(), n));
    }
    if (url.pathname === "/events" && req.method === "POST") {
      let body: any;
      try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
      const list = cleanEvents(body);
      addEvents(list);
      return json({ ok: true, n: list.length });
    }
    if (url.pathname === "/account" && req.method === "POST") {
      let body: any;
      try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
      const r = saveAccount(body);
      log("account", r);
      if (r.ok && feedAgeH() >= RUN_EVERY_H) startRun(); // first install: don't wait for the next tick
      return json(r, r.ok ? 200 : 422);
    }
    if (url.pathname === "/topics" && req.method === "GET") return json(topicsView(readJson("profile.json", null), readTopics()));
    if (url.pathname === "/topics" && req.method === "POST") {
      const t = cleanTopics(await req.json().catch(() => null));
      if (!t) return json({ ok: false, error: "bad topics" }, 400);
      writeTopics(t);
      log("topics", t);
      return json({ ok: true, ...topicsView(readJson("profile.json", null), t) });
    }
    if (url.pathname === "/settings" && req.method === "POST") {
      const want = (await req.json().catch(() => null) as any)?.ranker;
      if (!(want in available())) return json({ ok: false, error: "unknown ranker" }, 400);
      setRanker(want);
      log("ranker", want);
      return json({ ok: true, ranker: want });
    }
    if (url.pathname === "/run" && req.method === "POST") {
      return json({ ok: true, started: startRun(url.searchParams.get("quick") === "1", url.searchParams.get("fresh") === "1") });
    }
    return json({ ok: false, error: "not found" }, 404);
  },
});
log(`listening on http://${HOST}:${PORT} (runs every ${RUN_EVERY_H}h)`);
