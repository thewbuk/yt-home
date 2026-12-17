// Toolbar popup: the newest picks, the discovery server's status, the switches and the look. All network goes through sw.js.
const $ = id => document.getElementById(id);
const send = m => chrome.runtime.sendMessage(m).catch(() => null);
const DEFAULTS = { enabled: true, news: true, discover: true };
const LABELS = ["#ffffff", "#ffe14a", "#8fe3c0", "#9ad4ff", "#ffc2dc", "#d9ee6b"]; // all ≥ 9:1 with the ink
const THEMES = ["tapes", "track", "album", "slides"];
function setTheme(t) {
  if (!THEMES.includes(t)) t = "tapes";
  document.documentElement.dataset.theme = t;
  for (const b of document.querySelectorAll("[role=radio]")) { const on = b.dataset.theme === t; b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; }
  return t;
}
setTheme(localStorage.theme); // localStorage, not chrome.storage: it must be applied before the first paint
const time = iso => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
function when(iso) {
  const d = new Date(iso), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400e3);
  return days === 0 ? `at ${time(iso)}` : days === 1 ? `yesterday at ${time(iso)}` : `on ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

// ---------- tapes ----------
const colour = new Map(); // interest -> label colour, in order of appearance
function tape(it) {
  if (!colour.has(it.interest)) colour.set(it.interest, LABELS[colour.size % LABELS.length]);
  const a = el("a", "tape");
  a.href = `https://www.youtube.com/watch?v=${it.id}`;
  a.style.setProperty("--label", colour.get(it.interest));
  a.title = [it.title, it.why].filter(Boolean).join("\n\n");
  const img = el("img"); img.alt = ""; img.loading = "lazy"; img.src = it.thumbnail; img.onerror = () => img.replaceWith(el("span", "noimg"));
  const txt = el("div", "txt");
  txt.append(el("div", "t", it.title), el("div", "c", [it.channel, it.age].filter(Boolean).join(", ")));
  const min = Math.max(1, Math.round((it.durationS || 0) / 60));
  a.style.setProperty("--min", min);
  const len = el("div", "len" + (min > 99 ? " long" : ""), String(min)); len.append(el("small", "", "min"));
  a.append(img, txt, len);
  a.addEventListener("click", async e => {
    e.preventDefault();
    await send({ type: "discover:events", events: [{ type: "click", id: it.id, channelId: it.channelId, channel: it.channel, interest: it.interest }] });
    await chrome.tabs.create({ url: a.href });
    window.close();
  });
  return a;
}
function message(title, body) { const m = el("div", "msg"); m.append(el("b", "", title), document.createTextNode(body)); return m; }
async function loadPicks() {
  const feed = await send({ type: "discover:get" });
  const items = feed?.items || [];
  $("shelf").setAttribute("aria-busy", "false");
  $("title").textContent = items.length ? `${items.length} new ${items.length === 1 ? "video" : "videos"}` : "No new videos";
  $("shelf").replaceChildren(...(items.length ? items.map(tape) : [feed?.offline ? message("No discovery server yet", "The home page filter works without one. To get picks here, start the server: see the README.") : message("Nothing here yet", `Press Find more and ${server} will look for new videos. It takes about two minutes.`)]));
}

// ---------- status ----------
let server = "the server"; // its name from server.local.js, e.g. "the Pi"
const cap = s => s[0].toUpperCase() + s.slice(1);
const offline = h => h?.reason === "token" ? `${cap(server)} refused the token. Run tools/discover/deploy.sh.` : `Can't reach ${server}. These are the last picks it sent.`;
let state = "idle", note = "", poll = null, seenFeed = null;
function paint(h) {
  const b = $("run");
  const busy = state === "reading" || state === "running";
  document.body.classList.toggle("running", busy);
  b.disabled = busy;
  if (busy) { $("runLabel").textContent = "Looking"; $("status").textContent = state === "reading" ? `Sending your watch history to ${server}…` : `${cap(server)} is looking for new videos…`; return; }
  if (!h?.ok) { $("runLabel").textContent = "Try again"; $("status").textContent = offline(h); return; }
  $("runLabel").textContent = "Find more";
  $("status").textContent = note || (h.feedAt ? `Found by ${server} ${when(h.feedAt)}.${h.nextRunAt ? ` Next look at ${time(h.nextRunAt)}.` : ""}` : `${cap(server)} hasn't looked yet.`);
}
async function refresh() {
  const h = await send({ type: "discover:health" });
  if (h?.name) server = h.name;
  const was = state;
  state = h?.ok && h.reading ? "reading" : h?.ok && h.running ? "running" : "idle";
  if (was === "running" && state === "idle" && h?.ok && h.lastRun?.code) note = "The last search failed. These are the previous picks.";
  if (h?.ok && h.feedAt !== seenFeed) { seenFeed = h.feedAt; await loadPicks(); }
  paint(h);
  clearTimeout(poll);
  if (state !== "idle") poll = setTimeout(refresh, 2000);
  return h;
}
$("run").addEventListener("click", async () => {
  note = "";
  const h = await refresh();
  if (!h?.ok || state !== "idle") return;
  state = "reading"; paint(h);
  poll = setTimeout(refresh, 2000);
  const r = await send({ type: "discover:refresh" });
  if (!r?.ok) note = "The search didn't start. Try again.";
  refresh();
});

// ---------- switches ----------
const switches = [...document.querySelectorAll("[role=switch]")];
let settings = { ...DEFAULTS };
function paintSwitches() {
  for (const s of switches) { s.setAttribute("aria-checked", String(settings[s.dataset.k])); s.disabled = s.dataset.k !== "enabled" && !settings.enabled; }
}
for (const s of switches) s.addEventListener("click", async () => {
  settings = { ...settings, [s.dataset.k]: !settings[s.dataset.k] };
  paintSwitches();
  await chrome.storage.local.set({ settings });
});

// ---------- look ----------
const looks = [...document.querySelectorAll("[role=radio]")];
for (const [i, b] of looks.entries()) {
  b.addEventListener("click", () => { localStorage.theme = setTheme(b.dataset.theme); $("shelf").scrollTo(0, 0); });
  b.addEventListener("keydown", e => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (d) { e.preventDefault(); const n = looks[(i + d + looks.length) % looks.length]; n.click(); n.focus(); }
  });
}
// Slides runs sideways: let a normal mouse wheel move it, one slide per notch.
let wheelAt = 0;
$("shelf").addEventListener("wheel", e => {
  const s = e.currentTarget;
  if (document.documentElement.dataset.theme !== "slides" || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
  e.preventDefault();
  if (Date.now() - wheelAt < 180) return;
  wheelAt = Date.now();
  s.scrollBy({ left: Math.sign(e.deltaY) * 328, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}, { passive: false });

// ---------- what the last home load hid ----------
const REASON = { "Watched": "watched", "Seen 3× already": "seen before", "Duplicates": "duplicates", "Over channel cap": "over the channel limit", "Shorts": "Shorts", "Promo shelves": "promo shelves" };
function paintHidden(l) {
  if (!l?.total) return;
  const top = [...l.rows].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${n} ${REASON[k] || k}`);
  $("hidden").textContent = `Kept off your home page: ${top.join(", ")}.`;
  $("hidden").hidden = false;
}

(async () => {
  $("shelf").append(...Array.from({ length: 5 }, () => el("div", "tape blank")));
  const s = await chrome.storage.local.get(["settings", "lastHome"]);
  settings = { ...DEFAULTS, ...s.settings }; paintSwitches(); paintHidden(s.lastHome);
  const h = await refresh();
  if (!h?.ok) await loadPicks(); // cached picks
})();
