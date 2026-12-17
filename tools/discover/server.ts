// yt-home discovery server: serves data/discover/feed.json to the extension and records feedback.
// Also schedules the discovery job (tools/discover/run.ts) every RUN_EVERY_H hours.
//
//   GET  /health            -> { ok, host, feedAt, items, running, runStartedAt, lastRun, nextRunAt, account }
//   GET  /feed?n=24         -> { generatedAt, items: [...] } minus dismissed videos/channels and clicked videos
//   POST /events            -> body: event or event[]; appended to data/discover/events.jsonl
//   POST /run[?quick=1|fresh=1] -> start a discovery run now (single-flight); fresh = rebuild the interest profile
//
//   POST /account           -> the signed-in lists (history, subscriptions, Watch Later...) the extension read in
//                              Helium; parsed and kept in data/discover/account.json. No cookies ever leave the browser.
//
// Same machine: bun tools/discover/server.ts. Another machine on your network: tools/discover/deploy.sh. Every request needs
// "authorization: Bearer $YTH_TOKEN" when YTH_TOKEN is set; it must be set to listen beyond localhost.
import { appendFileSync, existsSync, readFileSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostname } from "node:os";
import { saveAccount, readAccount } from "./account";

const ROOT = join(import.meta.dir, "..", "..");
const DIR = join(ROOT, "data", "discover");
const FEED = join(DIR, "feed.json");
const EVENTS = join(DIR, "events.jsonl");
const LOG = join(DIR, "server.log");
const PORT = Number(process.env.YTH_PORT ?? 7777);
const HOST = process.env.YTH_HOST ?? "127.0.0.1";
const TOKEN = process.env.YTH_TOKEN ?? "";
if (!TOKEN && HOST !== "127.0.0.1") throw new Error("YTH_TOKEN is required when YTH_HOST is not 127.0.0.1");
const RUN_EVERY_H = Number(process.env.YTH_RUN_EVERY_H ?? 4);
mkdirSync(DIR, { recursive: true });

const log = (...a: any[]) => { const line = `${new Date().toISOString()} ${a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ")}\n`; process.stdout.write(line); try { appendFileSync(LOG, line); } catch {} };

type Ev = { t: string; type: "impression" | "click" | "dismiss" | "dismiss_channel"; id?: string; channelId?: string; channel?: string; interest?: string };
const TYPES = new Set(["impression", "click", "dismiss", "dismiss_channel"]);

function readEvents(): Ev[] {
  if (!existsSync(EVENTS)) return [];
  return readFileSync(EVENTS, "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
function readFeed(): any {
  try { return JSON.parse(readFileSync(FEED, "utf8")); } catch { return { items: [] }; }
}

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
    cwd: ROOT, stdout: Bun.file(join(DIR, "run.log")), stderr: Bun.file(join(DIR, "run.err.log")), windowsHide: true,
  });
  running = proc.exited.then(code => {
    lastRun = { at: new Date().toISOString(), code, ms: Date.now() - t0 };
    log("run end", lastRun);
    running = null;
    return code;
  });
  return true;
}
function feedAgeH() { try { return (Date.now() - statSync(FEED).mtimeMs) / 3600e3; } catch { return Infinity; } }
function tick() {
  if (feedAgeH() >= RUN_EVERY_H) startRun();
}
setTimeout(tick, 15_000);           // let the network come up after a boot
setInterval(tick, 15 * 60e3);

// ---- http ---------------------------------------------------------------------------------
// No CORS headers on purpose: the extension has host permission, and no web page should be able to read this.
const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

Bun.serve({
  hostname: HOST,
  port: PORT,
  maxRequestBodySize: 64 * 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);
    if (TOKEN && req.headers.get("authorization") !== `Bearer ${TOKEN}`) return json({ ok: false, error: "bad token" }, 401);
    if (url.pathname === "/health") {
      const f = readFeed();
      const a = readAccount();
      return json({ ok: true, host: hostname(), feedAt: f.generatedAt ?? null, items: (f.items || []).length, running: !!running, runStartedAt: running ? runStartedAt : null, lastRun,
        account: a && { at: a.at, fullAt: a.fullAt, history: a.history.length, subscribed: a.subscribed.length }, nextRunAt: new Date(Date.now() + Math.max(0, RUN_EVERY_H - Math.min(feedAgeH(), RUN_EVERY_H)) * 3600e3).toISOString() });
    }
    if (url.pathname === "/feed" && req.method === "GET") {
      const n = Math.min(60, Number(url.searchParams.get("n") ?? 24));
      const f = readFeed();
      const ev = readEvents();
      const goneIds = new Set(ev.filter(e => e.type === "dismiss" || e.type === "click").map(e => e.id));
      const goneCh = new Set(ev.filter(e => e.type === "dismiss_channel").map(e => e.channelId || e.channel));
      const items = (f.items || []).filter((it: any) => !goneIds.has(it.id) && !goneCh.has(it.channelId) && !goneCh.has(it.channel)).slice(0, n);
      return json({ generatedAt: f.generatedAt ?? null, items });
    }
    if (url.pathname === "/events" && req.method === "POST") {
      let body: any;
      try { body = await req.json(); } catch { return json({ ok: false, error: "bad json" }, 400); }
      const list = (Array.isArray(body) ? body : [body]).filter(e => e && TYPES.has(e.type) && (e.id || e.channelId || e.channel)).slice(0, 500);
      const now = new Date().toISOString();
      if (list.length) appendFileSync(EVENTS, list.map(e => JSON.stringify({ t: e.t ?? now, type: e.type, id: e.id, channelId: e.channelId, channel: e.channel, interest: e.interest })).join("\n") + "\n");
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
    if (url.pathname === "/run" && req.method === "POST") {
      return json({ ok: true, started: startRun(url.searchParams.get("quick") === "1", url.searchParams.get("fresh") === "1") });
    }
    return json({ ok: false, error: "not found" }, 404);
  },
});
log(`listening on http://${HOST}:${PORT} (runs every ${RUN_EVERY_H}h)`);
if (!existsSync(EVENTS)) writeFileSync(EVENTS, "");
