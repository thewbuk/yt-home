// Toolbar popup: the newest picks, what Discover is doing, the switches and the theme. All network goes through sw.js.
const Rows = globalThis.YTH_ROWS, DA = globalThis.YTH_DEARROW; // rows.js and dearrow.js, shared with the YouTube page
const $ = id => document.getElementById(id);
const send = m => chrome.runtime.sendMessage(m).catch(() => null);
const DEFAULTS = { enabled: true, news: true, discover: true };
const LABELS = ["#ffffff", "#ffe14a", "#8fe3c0", "#9ad4ff", "#ffc2dc", "#d9ee6b"]; // all ≥ 9:1 with the ink
const THEMES = ["album", "tapes", "track", "slides"];
function setTheme(t) {
  if (!THEMES.includes(t)) t = "album";
  document.documentElement.dataset.theme = t;
  $("theme").value = t;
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
  const img = el("img"); img.alt = ""; img.loading = "lazy"; img.addEventListener("missing", () => img.replaceWith(el("span", "noimg")));
  const txt = el("div", "txt");
  txt.append(el("div", "t"), el("div", "c", [it.channel, it.age].filter(Boolean).join(", ")));
  const min = Math.max(1, Math.round((it.durationS || 0) / 60));
  a.style.setProperty("--min", min);
  const len = el("div", "len" + (min > 99 ? " long" : ""), String(min)); len.append(el("small", "", "min"));
  a.append(img, txt, len);
  a.update = () => { // the popup follows the Discover row's DeArrow setting
    const s = Rows.dearrow("discover"), t = DA.title(it, s.titles);
    txt.firstChild.textContent = t; a.title = [t, it.why].filter(Boolean).join("\n\n");
    DA.picture(img, it.id, s.pictures);
  };
  a.update();
  a.addEventListener("click", async e => {
    e.preventDefault();
    await send({ type: "discover:events", events: [{ type: "click", id: it.id, channelId: it.channelId, channel: it.channel, interest: it.interest }] });
    await chrome.tabs.create({ url: a.href });
    window.close();
  });
  return a;
}
function message(title, body, setup) {
  const m = el("div", "msg"); m.append(el("b", "", title), document.createTextNode(body));
  if (setup) { const b = el("button", "", "Open Setup"); b.type = "button"; b.onclick = openSetup; m.append(b); }
  return m;
}
function openSetup() { row = "setup"; showView(true); }
function empty(offline) {
  if (offline) return message(`${cap(server)} isn't answering`, "The home page filter works without it. To get picks, start the server or run Discover in this browser.", true);
  if (last?.historyProblem) return message("Not enough to go on yet", "Discover needs at least 50 videos in your YouTube watch history. Check that you're signed in and that history isn't paused.");
  return message("Nothing here yet", last?.mode === "browser" ? "Open YouTube and press Find more. The first search takes about two minutes." : `Press Find more and ${server} will look for new videos. It takes about two minutes.`, true);
}
let shown = [];
function updateTapes() {
  for (const a of document.querySelectorAll("a.tape")) a.update();
  const s = Rows.dearrow("discover");
  if (Rows.isReady() && (s.titles || s.pictures)) DA.load(shown, () => { for (const a of document.querySelectorAll("a.tape")) a.update(); });
}
async function loadPicks() {
  const feed = await send({ type: "discover:get" });
  const items = feed?.items || [];
  shown = items.map(i => i.id);
  $("shelf").setAttribute("aria-busy", "false");
  $("title").textContent = items.length ? `${items.length} new ${items.length === 1 ? "video" : "videos"}` : last?.feedAt ? "No new videos" : "Discover";
  $("shelf").replaceChildren(...(items.length ? items.map(tape) : [empty(feed?.offline)]));
  updateTapes();
}

// ---------- status ----------
let server = "the server", last = null; // what runs Discover, e.g. "this browser" or "the Pi", and its last health answer
const cap = s => s[0].toUpperCase() + s.slice(1);
const offline = h => h?.reason === "token" ? `${cap(server)} refused the token. Check it under Customise, Setup.` : `Can't reach ${server}. These are the last picks it sent.`;
const FAILED = { tab: "Open YouTube first. The search runs through that tab.", history: "Discover needs your watch history, at least 50 videos. Are you signed in to YouTube?", youtube: "YouTube gave almost no results. Try again later." };
const doing = h => h?.mode === "browser" ? (state === "reading" ? "Reading your watch history…" : "Looking for new videos. Keep YouTube open.") : state === "reading" ? `Sending your watch history to ${server}…` : `${cap(server)} is looking for new videos…`;
const by = h => h.mode === "browser" ? "Found" : `Found by ${server}`;
const next = h => h.rankError ? ` ${YTH_SETUP.WHY(h.rankError, h.ranker)}` : !h.nextRunAt ? "" : h.mode === "browser" && Date.parse(h.nextRunAt) <= Date.now() + 60e3 ? " Looks again when you open YouTube." : ` Next look at ${time(h.nextRunAt)}.`;
let state = "idle", note = "", poll = null, seenFeed; // undefined until the first answer, null = no picks yet
function paint(h) {
  const b = $("run");
  const busy = state === "reading" || state === "running";
  document.body.classList.toggle("running", busy);
  b.disabled = busy;
  if (busy) { $("runLabel").textContent = "Looking"; $("status").textContent = doing(h); return; }
  if (!h?.ok) { $("runLabel").textContent = "Try again"; $("status").textContent = offline(h); return; }
  $("runLabel").textContent = "Find more";
  $("status").textContent = note || (h.feedAt ? `${by(h)} ${when(h.feedAt)}.${next(h)}` : "No search has run yet.");
}
async function refresh() {
  const h = await send({ type: "discover:health" });
  last = h;
  if (h?.name) server = h.name;
  const was = state;
  state = h?.ok && h.reading ? "reading" : h?.ok && h.running ? "running" : "idle";
  if (was === "running" && state === "idle" && h?.ok && h.lastRun?.code) note = FAILED[h.lastRun.reason || { 2: "history", 3: "youtube", 4: "history" }[h.lastRun.code]] || (h.feedAt ? "The last search failed. These are the previous picks." : "The search failed. Try again in a few minutes.");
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
  if (!r?.ok) note = FAILED[r?.reason] || "The search didn't start. Try again.";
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

// ---------- theme ----------
$("theme").addEventListener("change", e => { localStorage.theme = setTheme(e.target.value); $("shelf").scrollTo(0, 0); });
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

// ---------- row looks ----------
document.head.prepend(Object.assign(el("style"), { textContent: Rows.panelCss })); // first, so popup.css and themes.css win
let row = "news", listOpen = null; // listOpen: "news" or "discover" while its list page is showing
const tabs = [...document.querySelectorAll(".which button")];
function showRow(r) {
  row = r; listOpen = null;
  for (const b of tabs) { const on = b.dataset.row === r; b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; }
  $("rowPanel").onclick = null;
  if (r === "dearrow") showDeArrow(); else if (r === "setup") YTH_SETUP.show($("rowPanel"), () => { seenFeed = undefined; refresh(); }); else { Rows.fill($("rowPanel"), r, true); addEntry(r); }
}
function showView(rows, focus = true) {
  for (const e of document.querySelectorAll(".v-main")) e.hidden = rows;
  $("rowsView").hidden = !rows;
  if (rows) { showRow(row); if (focus) $("back").focus(); } else $("openRows").focus();
}
// News channels and Topics: a line at the top of the row's tab opens its list page (lists.js).
async function addEntry(r) {
  const b = await YTH_LISTS.entry(r, () => openList(r));
  if (row === r && !listOpen && !$("rowPanel").querySelector(".open-list")) $("rowPanel").prepend(b);
}
function openList(r) {
  listOpen = r;
  YTH_LISTS.show($("rowPanel"), r, () => { showRow(r); setTimeout(() => $("rowPanel").querySelector(".open-list")?.focus(), 50); });
}
for (const [i, b] of tabs.entries()) {
  b.addEventListener("click", () => { daNote = ""; showRow(b.dataset.row); });
  b.addEventListener("keydown", e => { if (/^Arrow/.test(e.key)) { e.preventDefault(); const n = tabs[(i + (/Right|Down/.test(e.key) ? 1 : tabs.length - 1)) % tabs.length]; n.click(); n.focus(); } });
}
$("openRows").addEventListener("click", () => showView(true));
$("back").addEventListener("click", () => showView(false));
let rowsReady = false;
Rows.start(() => {
  updateTapes();
  if (!rowsReady) { rowsReady = true; if (!$("rowsView").hidden && !listOpen) showRow(row); }
});

// ---------- DeArrow page ----------
// Other extensions can't change DeArrow's own settings, so for the rest of YouTube we can only switch the whole
// extension on or off. That needs the optional "management" permission, asked for here and nowhere else.
const DEARROW_ID = "enamippconapkdmgfgjchkhakpfinmaj";
const MANAGE = { permissions: ["management"] };
async function dearrowExtension() {
  if (!(await chrome.permissions.contains(MANAGE))) return { state: (await chrome.storage.local.get("dearrowHere")).dearrowHere ? "ask" : "missing" };
  try { const i = await chrome.management.get(DEARROW_ID); return { state: i.enabled ? "on" : "off", options: i.optionsUrl }; } catch { return { state: "missing" }; }
}
function button(text, onclick) { const b = el("button", "file", text); b.type = "button"; b.onclick = onclick; return b; }
let drawing = 0, daNote = ""; // the note stays through redraws until you leave the page
async function showDeArrow(note = daNote) {
  daNote = note;
  const mine = ++drawing, x = await dearrowExtension();
  if (row !== "dearrow" || mine !== drawing) return; // left the page, or a newer call is drawing it
  const rest = el("div", "rest");
  if (x.state === "on" || x.state === "off") {
    const seg = (value, text) => {
      const l = el("label", "seg"), i = el("input"); i.type = "radio"; i.name = "rest"; i.value = value; i.checked = x.state === value;
      i.onchange = async () => {
        const done = "Reload any open videos to see the change there.";
        localStorage.reopen = "dearrow"; localStorage.reopenNote = done; // the browser usually closes the popup here; sw.js reopens it
        const r = await send({ type: "dearrow:switch", on: value === "on" });
        setTimeout(forgetReopen, 2000); // still here after that: the popup wasn't closed
        showDeArrow(r?.ok ? done : "The browser didn't allow that.");
      };
      l.append(i, text); return l;
    };
    const line = el("div", "line"), opts = el("div", "opts"); line.setAttribute("role", "radiogroup"); line.setAttribute("aria-label", "DeArrow on the rest of YouTube");
    opts.append(seg("on", "On"), seg("off", "Off")); line.append(el("span", "name", "Other videos"), opts);
    rest.append(line);
    if (x.state === "on") rest.append(button("Open DeArrow's own settings", () => { chrome.tabs.create({ url: x.options }); window.close(); }));
  } else if (x.state === "ask") {
    rest.append(el("span", "name", "Other videos"), el("p", "", "The DeArrow extension covers the rest of YouTube. To switch it on and off here, the browser needs your permission for yt-home to manage extensions."),
      button("Allow", async () => { localStorage.reopen = "dearrow"; const ok = await chrome.permissions.request(MANAGE); forgetReopen(); if (ok) showDeArrow(); }));
  }
  if (note) { const p = el("p", "", note); p.setAttribute("role", "status"); rest.append(p); }
  const lines = ["news", "discover"].map(n => { const g = el("div", "grp"); g.append(Rows.dearrowLine(n, Rows.NAMES[n])); return g; });
  $("rowPanel").replaceChildren(el("p", "about", "DeArrow swaps clickbait titles and thumbnails for plainer ones from its community."), ...lines, ...(x.state === "missing" ? [] : [rest])); // no DeArrow extension, nothing to switch
}
function forgetReopen() { delete localStorage.reopen; delete localStorage.reopenNote; }
if (localStorage.reopen) { // the browser closed the popup halfway: carry on where it was
  daNote = localStorage.reopenNote || "";
  row = localStorage.reopen; forgetReopen(); showView(true, false);
}

// ---------- what the last home load hid ----------
const REASON = { "Watched": "watched", "Seen 3× already": "seen before", "Duplicates": ["duplicate", "duplicates"], "Over channel cap": "over the channel limit", "Shorts": ["Short", "Shorts"], "Promo shelves": ["promo shelf", "promo shelves"] };
function paintHidden(l) {
  if (!l?.total) return;
  const top = [...l.rows].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${n} ${[REASON[k] ?? k].flat().at(n === 1 ? 0 : -1)}`.replaceAll(" ", "\u00a0"));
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
