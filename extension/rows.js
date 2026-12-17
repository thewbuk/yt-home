// Look of the News and Discover rows: style, background, card size. Used by content.js, which draws the rows,
// and by the toolbar popup, which shows the same controls.
// Settings live in chrome.storage.local: "rows" = { news: {...}, discover: {...} }, pictures in "rowPicture:<row>".
(function () {
  "use strict";
  if (globalThis.YTH_ROWS) return;
  const DEFAULT = { style: "plain", bg: "style", colour: "#7a1f3d", size: "medium", why: true, daTitles: true, daPictures: true };
  const STYLES = [["plain", "Plain"], ["album", "Album"], ["tapes", "Tapes"], ["track", "Track"], ["slides", "Slides"]];
  const NAMES = { news: "News", discover: "Discover" };
  let rows = { news: { ...DEFAULT }, discover: { ...DEFAULT } };
  const pictures = { news: "", discover: "" };

  // The rows already take every colour from YouTube's own variables, so a style only has to set those on the section.
  const css = `
    section, section .row > * { color: var(--yt-spec-text-primary, #f1f1f1); }
    section[data-panel] { --bg: var(--yt-spec-base-background, #0f0f0f); padding: 12px 20px 16px; border-radius: 12px; background: var(--bg) center / cover no-repeat; --yt-spec-menu-background: var(--yt-spec-base-background); }
    section[data-size="small"] .row { grid-auto-columns: max(136px, calc((100% - 112px) / 8)); }
    section[data-size="small"] .t { -webkit-line-clamp: 3; }
    section[data-size="large"] .row { grid-auto-columns: max(220px, calc((100% - 48px) / 4)); }
    section[data-why="off"] .why { display: none; }

    /* Album: white stickers on a mint page */
    section[data-style="album"] { --bg: #a9e5c8; --yt-spec-base-background: #a9e5c8; --yt-spec-text-primary: #10284a; --yt-spec-text-secondary: #10284a; --yt-spec-badge-chip-background: #86d1ad; }
    [data-style="album"] .row { padding: 8px 4px 12px; }
    [data-style="album"] .row > * { padding: 8px 8px 10px; border-radius: 8px; background: #fff; box-shadow: 0 1px 2px rgb(16 40 74 / .35); --yt-spec-text-primary: #10284a; --yt-spec-text-secondary: #10284a; --yt-spec-badge-chip-background: #d9efe4; }
    [data-style="album"] .row > :nth-child(4n + 1) { transform: rotate(-.7deg); }
    [data-style="album"] .row > :nth-child(4n + 2) { transform: rotate(.5deg); }
    [data-style="album"] .row > :nth-child(4n + 3) { transform: rotate(.3deg); }
    [data-style="album"] .row > :nth-child(4n) { transform: rotate(-.4deg); }
    [data-style="album"] .thumb { border-radius: 4px; }
    [data-style="album"] .dur { inset: 0 auto auto 0; padding: 3px 7px; border-radius: 4px 0 10px; background: #ffe14a; color: #10284a; font-weight: 700; }

    /* Tapes: coloured labels on a dark shelf */
    section[data-style="tapes"] { --bg: #ff9cc6; --yt-spec-base-background: #ff9cc6; --yt-spec-text-primary: #3a0620; --yt-spec-text-secondary: #3a0620; --yt-spec-badge-chip-background: #f57fb1; }
    [data-style="tapes"] .rowwrap { --yt-spec-base-background: #3a0620; margin: 0 -20px; padding: 8px 20px; background: #3a0620; }
    [data-style="tapes"] .nav { --yt-spec-text-primary: #fff; --yt-spec-badge-chip-background: #5c1238; border-color: rgb(255 255 255 / .35); }
    [data-style="tapes"] .row { gap: 6px; padding: 6px 0 2px; }
    [data-style="tapes"] .row > * { --label: #fff; padding-bottom: 10px; border-radius: 3px; background: var(--label); --yt-spec-text-primary: #3a0620; --yt-spec-text-secondary: #3a0620; --yt-spec-badge-chip-background: rgb(58 6 32 / .14); transition: transform .28s cubic-bezier(.16, 1, .3, 1); }
    [data-style="tapes"] .row > :nth-child(6n + 2) { --label: #ffe14a; }
    [data-style="tapes"] .row > :nth-child(6n + 3) { --label: #8fe3c0; }
    [data-style="tapes"] .row > :nth-child(6n + 4) { --label: #9ad4ff; }
    [data-style="tapes"] .row > :nth-child(6n + 5) { --label: #ffc2dc; }
    [data-style="tapes"] .row > :nth-child(6n) { --label: #d9ee6b; }
    [data-style="tapes"] .row > :hover { transform: translateY(-5px); }
    [data-style="tapes"] .thumb { border-radius: 3px 3px 0 0; }
    [data-style="tapes"] .tw, [data-style="tapes"] .m, [data-style="tapes"] .why { margin-left: 10px; margin-right: 10px; }

    /* Track: white lane lines, and a yellow line under each picture as long as the video */
    section[data-style="track"] { --bg: #1f5fd0; --yt-spec-base-background: #1f5fd0; --yt-spec-text-primary: #fff; --yt-spec-text-secondary: #fff; --yt-spec-badge-chip-background: #184ca8; border-radius: 0; }
    [data-style="track"] .row { gap: 0; border-top: 2px solid #fff; border-bottom: 2px solid #fff; padding: 0; }
    [data-style="track"] .row > * { padding: 10px 12px 12px; border-left: 2px solid #fff; }
    [data-style="track"] .row > :first-child { border-left-color: transparent; }
    [data-style="track"] .thumb { border-radius: 0; }
    [data-style="track"] .thumb::after { content: ""; position: absolute; left: 0; bottom: 0; height: 5px; width: min(var(--min, 0) / 60 * 100%, 100%); background: #ffd21f; }
    [data-style="track"] .dur { bottom: 9px; border-radius: 0; }
    [data-style="track"] .acts { top: 14px; right: 16px; }

    /* Slides: white mounts in a dark teal room */
    section[data-style="slides"] { --bg: #0d5c63; --yt-spec-base-background: #0d5c63; --yt-spec-text-primary: #fff; --yt-spec-text-secondary: #fff; --yt-spec-badge-chip-background: #0a474d; }
    [data-style="slides"] .row > * { --yt-spec-text-primary: #07343a; --yt-spec-text-secondary: #07343a; --yt-spec-badge-chip-background: #d5dcda; padding: 12px 12px 14px; border-radius: 10px; background: #f2f4f3; }
    [data-style="slides"] .thumb { border-radius: 4px; }
    [data-style="slides"] .acts { top: 16px; right: 16px; }

    /* Own colour: text switches between black and white (set inline). Own picture: text sits on solid plates. */
    [data-bg="picture"] .hdr { width: max-content; max-width: 100%; box-sizing: border-box; padding: 6px 12px; border-radius: 8px; background: var(--yt-spec-base-background, #0f0f0f); }
    [data-bg="picture"]:not([data-style="tapes"]) .rowwrap::before, [data-bg="picture"]:not([data-style="tapes"]) .rowwrap::after { display: none; }
    [data-bg="picture"]:is([data-style="plain"], [data-style="track"]) .row > * { background: var(--yt-spec-base-background, #0f0f0f); }
    [data-bg="picture"][data-style="plain"] .row > * { padding: 8px 8px 12px; border-radius: 12px; }
    [data-bg="picture"] .empty { width: max-content; padding: 8px 12px; border-radius: 8px; background: var(--yt-spec-base-background, #0f0f0f); }
    @media (prefers-reduced-motion: reduce) { [data-style="tapes"] .row > * { transition: none; } }

  `;
  // The controls. They take their colours from YouTube's variables; popup.css sets the same ones from the popup theme.
  const panelCss = `
    .look { --ink: var(--yt-spec-text-primary, #f1f1f1); --paper: var(--yt-spec-menu-background, #282828); --soft: color-mix(in srgb, var(--ink) 12%, transparent); --line: color-mix(in srgb, var(--ink) 45%, transparent); --r: 8px;
      position: fixed; inset: auto; margin: 0; width: 360px; box-sizing: border-box; padding: 16px; border: 0; border-radius: 12px; background: var(--paper); color: var(--ink); box-shadow: 0 4px 32px rgba(0,0,0,.5); font-size: 14px; line-height: 20px; }
    .look:focus { outline: none; }
    .look [hidden] { display: none !important; }
    .look .grp { margin-bottom: 16px; }
    .look .name { display: block; margin-bottom: 8px; font-weight: 500; }
    .look .line { display: flex; align-items: center; gap: 8px; }
    .look .line .name { flex: none; width: 88px; margin: 0; }
    .look label { cursor: pointer; }
    .look input:is([type="radio"], [type="file"], .tog > *) { position: absolute; opacity: 0; width: 1px; height: 1px; }
    .look .opts { flex: 1; display: flex; gap: 6px; min-width: 0; }
    .look .styles { gap: 8px; }
    .look .sty { flex: 1; min-width: 0; text-align: center; font-size: 12px; line-height: 16px; }
    .look .sty i { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; height: 42px; margin-bottom: 6px; padding: 8px; box-sizing: border-box; border-radius: var(--r); background: var(--b); box-shadow: inset 0 0 0 1px var(--line); }
    .look .sty i::before, .look .sty i::after { content: ""; border-radius: 2px; background: var(--c1); }
    .look .sty i::after { background: var(--c2); }
    .look .sty:hover i { outline: 2px solid var(--line); outline-offset: 2px; }
    .look .sty input:checked + i { outline: 2px solid var(--ink); outline-offset: 2px; }
    .look .sty:has(:checked) { font-weight: 700; }
    .look .seg { flex: 1; display: flex; align-items: center; justify-content: center; min-height: 36px; padding: 0 4px; box-sizing: border-box; border-radius: var(--r); background: var(--soft); transition: background .12s; }
    .look .seg:hover { background: color-mix(in srgb, var(--ink) 22%, transparent); }
    .look .seg:has(:checked) { background: var(--ink); color: var(--paper); font-weight: 500; }
    .look :is(.seg, .sty i, .file):has(:focus-visible), .look .sty :focus-visible + i, .look :is(button, .sv, .why-box, .hex):focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }

    .look .tog { gap: 6px; }
    .look .tog:has(:checked)::before { content: ""; width: 4px; height: 9px; margin: -3px 2px 0 0; border: solid currentColor; border-width: 0 2px 2px 0; transform: rotate(45deg); }

    /* colour: field + hue on the left, ready-made colours + code on the right */
    .look .pick { display: grid; grid-template-columns: 1fr 138px; grid-template-rows: 96px 28px; gap: 10px 12px; margin-top: 10px; }
    .look .sv { position: relative; border-radius: var(--r); cursor: crosshair; touch-action: none; background: linear-gradient(0deg, #000, transparent), linear-gradient(90deg, #fff, transparent), var(--hue); box-shadow: inset 0 0 0 1px var(--line); }
    .look .dot { position: absolute; width: 18px; height: 18px; margin: -9px 0 0 -9px; box-sizing: border-box; border: 2px solid #fff; border-radius: 50%; background: var(--now); box-shadow: 0 0 0 1px rgb(0 0 0 / .55), 0 1px 3px rgb(0 0 0 / .4); pointer-events: none; }
    .look .hue { appearance: none; align-self: center; width: 100%; height: 14px; margin: 0; border-radius: 7px; background: linear-gradient(90deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); box-shadow: inset 0 0 0 1px var(--line); cursor: pointer; }
    .look .hue::-webkit-slider-thumb { appearance: none; width: 20px; height: 20px; border: 2px solid #fff; border-radius: 50%; background: var(--hue); box-shadow: 0 0 0 1px rgb(0 0 0 / .55), 0 1px 3px rgb(0 0 0 / .4); }
    .look .hue:focus-visible { outline: 2px solid var(--ink); outline-offset: 4px; }
    .look .ready { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
    .look .ready button { padding: 0; border: 0; border-radius: min(var(--r), 6px); background: var(--c); box-shadow: inset 0 0 0 1px var(--line); cursor: pointer; }
    .look .ready button:hover { transform: scale(1.1); }
    .look .ready [aria-pressed="true"] { outline: 2px solid var(--ink); outline-offset: 1px; }
    .look .hex { width: 100%; height: 28px; box-sizing: border-box; padding: 0 8px; border: 1px solid var(--line); border-radius: min(var(--r), 6px); background: none; color: inherit; font: inherit; font-size: 13px; font-variant-numeric: tabular-nums; text-transform: uppercase; }
    .look .hex[aria-invalid="true"] { border-style: dashed; border-color: var(--ink); }

    .look .picture { display: flex; align-items: center; gap: 12px; margin-top: 10px; }
    .look .thumbnail { flex: none; width: 96px; height: 40px; border-radius: var(--r); background: center / cover no-repeat; box-shadow: inset 0 0 0 1px var(--line); }
    .look .err { font-size: 13px; line-height: 17px; }
    .look .check { display: flex; align-items: center; gap: 10px; min-height: 32px; margin-bottom: 12px; }
    .look .why-box { appearance: none; position: relative; flex: none; width: 20px; height: 20px; margin: 0; box-sizing: border-box; border: 2px solid var(--ink); border-radius: min(var(--r), 5px); cursor: pointer; }
    .look .why-box:checked { background: var(--ink); }
    .look .why-box:checked::after { content: ""; position: absolute; left: 4px; top: 0; width: 5px; height: 10px; border: solid var(--paper); border-width: 0 2px 2px 0; transform: rotate(45deg); }
    .look .foot { display: flex; gap: 8px; }
    .look .foot button, .look .file { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 14px; box-sizing: border-box; border: 1px solid var(--line); border-radius: var(--r); background: none; color: inherit; font: inherit; font-weight: 500; cursor: pointer; transition: background .12s; }
    .look .foot button:first-child { flex: 1; }
    .look .foot button:hover, .look .file:hover { background: var(--soft); }
    .look .foot button:active, .look .file:active { background: color-mix(in srgb, var(--ink) 22%, transparent); }
    @media (prefers-reduced-motion: reduce) { .look :is(.seg, button, .file) { transition: none; } .look .ready button:hover { transform: none; } }
  `;

  const lum = hex => { const f = i => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(1) + 0.7152 * f(3) + 0.0722 * f(5); };
  const inkOn = hex => lum(hex) > 0.179 ? "#000000" : "#ffffff"; // whichever has more contrast: always 4.5:1 or better
  const INLINE = ["--bg", "--yt-spec-base-background", "--yt-spec-text-primary", "--yt-spec-text-secondary", "--yt-spec-badge-chip-background", "background-image"];

  function apply(section, name) {
    const r = rows[name];
    const bg = r.bg === "picture" && !pictures[name] ? "style" : r.bg;
    Object.assign(section.dataset, { row: name, style: r.style, bg, size: r.size, why: r.why ? "on" : "off" });
    section.toggleAttribute("data-panel", r.style !== "plain" || bg !== "style");
    for (const p of INLINE) section.style.removeProperty(p);
    if (bg === "colour") {
      const ink = inkOn(r.colour);
      const set = { "--bg": r.colour, "--yt-spec-base-background": r.colour, "--yt-spec-text-primary": ink, "--yt-spec-text-secondary": ink, "--yt-spec-badge-chip-background": `color-mix(in srgb, ${r.colour} 82%, ${ink})` };
      for (const [k, v] of Object.entries(set)) section.style.setProperty(k, v);
    }
    if (bg === "picture") section.style.backgroundImage = `url("${pictures[name]}")`;
  }

  // ---------- colour ----------
  const isHex = c => /^#[0-9a-f]{6}$/i.test(c);
  function toHsv(hex) {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const v = Math.max(r, g, b), d = v - Math.min(r, g, b);
    const h = !d ? 0 : v === r ? ((g - b) / d + 6) % 6 : v === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s: v ? d / v : 0, v };
  }
  function toHex({ h, s, v }) {
    const f = n => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, "0"); };
    return "#" + f(5) + f(3) + f(1);
  }
  const READY = [["#a9e5c8", "Mint"], ["#ff9cc6", "Pink"], ["#ffd23f", "Yellow"], ["#ff7a45", "Orange"], ["#c8102e", "Red"], ["#7a1f3d", "Wine"], ["#1f5fd0", "Blue"], ["#9ad4ff", "Sky"], ["#0d5c63", "Teal"], ["#0b7a3b", "Green"], ["#2b2d33", "Charcoal"], ["#f2f4f3", "White"]];
  function colourPicker(value, onPick) {
    let c = toHsv(value);
    const clamp = x => Math.max(0, Math.min(1, x));
    const dot = el("span", { class: "dot" });
    const sv = el("div", { class: "sv", tabindex: "0", role: "slider", "aria-label": "Colour strength and brightness" }, dot);
    const hue = el("input", { class: "hue", type: "range", min: "0", max: "359", "aria-label": "Hue" });
    const hex = el("input", { class: "hex", type: "text", maxlength: "7", spellcheck: "false", autocomplete: "off", "aria-label": "Colour code" });
    const ready = READY.map(([v, label]) => el("button", { type: "button", title: label, "aria-label": label, style: "--c:" + v, "data-colour": v, onclick: () => { c = toHsv(v); pick(); } }));
    const box = el("div", { class: "pick" }, sv, el("div", { class: "ready" }, ready), hue, hex);
    function paint(typing) {
      const now = toHex(c);
      box.style.setProperty("--hue", `hsl(${c.h} 100% 50%)`); box.style.setProperty("--now", now);
      dot.style.left = c.s * 100 + "%"; dot.style.top = (1 - c.v) * 100 + "%";
      hue.value = String(Math.round(c.h));
      sv.setAttribute("aria-valuetext", `${Math.round(c.s * 100)}% strength, ${Math.round(c.v * 100)}% brightness`); sv.setAttribute("aria-valuenow", String(Math.round(c.v * 100)));
      if (!typing) { hex.value = now; hex.removeAttribute("aria-invalid"); }
      for (const b of ready) b.setAttribute("aria-pressed", String(b.dataset.colour === now));
    }
    const pick = typing => { paint(typing); onPick(toHex(c)); };
    const at = e => { const b = sv.getBoundingClientRect(); c.s = clamp((e.clientX - b.left) / b.width); c.v = 1 - clamp((e.clientY - b.top) / b.height); pick(); };
    sv.addEventListener("pointerdown", e => { e.preventDefault(); sv.focus({ preventScroll: true }); try { sv.setPointerCapture(e.pointerId); } catch {} at(e); });
    sv.addEventListener("pointermove", e => { if (e.buttons & 1) at(e); });
    sv.addEventListener("keydown", e => {
      const step = e.shiftKey ? .1 : .02, m = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (!m) return;
      e.preventDefault(); c.s = clamp(c.s + m[0]); c.v = clamp(c.v + m[1]); pick();
    });
    hue.addEventListener("input", () => { c.h = +hue.value; if (c.s < .05 || c.v < .05) { c.s = .8; c.v = .8; } pick(); }); // a grey has no hue to change
    hex.addEventListener("input", () => {
      const v = "#" + hex.value.trim().replace(/^#/, "").toLowerCase(), ok = isHex(v);
      hex.toggleAttribute("aria-invalid", false); if (!ok) hex.setAttribute("aria-invalid", "true");
      if (ok) { c = toHsv(v); pick(true); }
    });
    hex.addEventListener("blur", () => paint());
    paint();
    return box;
  }

  // ---------- storage ----------
  let changed = () => {}, ready = false;
  const ME = crypto.randomUUID(); // marks this tab's writes: its own change events arrive late and would undo newer choices
  const take = (name, v) => { rows[name] = { ...DEFAULT, ...v }; if (!isHex(rows[name].colour)) rows[name].colour = DEFAULT.colour; };
  function save(name, patch) {
    take(name, { ...rows[name], ...patch });
    changed();
    writing ||= setTimeout(write, 120); // dragging across the colour field changes the colour many times a second
  }
  let writing = null;
  function write() {
    clearTimeout(writing); writing = null;
    try { chrome.storage.local.set({ rows: { ...rows, by: ME } }); } catch {}
  }
  addEventListener("pagehide", () => { if (writing) write(); });
  function start(onChange) {
    changed = onChange;
    try {
      chrome.storage.local.get(["rows", "rowPicture:news", "rowPicture:discover"]).then(s => {
        for (const n of Object.keys(NAMES)) { take(n, s.rows?.[n]); pictures[n] = s["rowPicture:" + n] || ""; }
        ready = true;
        changed();
      });
      chrome.storage.onChanged.addListener((c, area) => {
        if (area !== "local" || c.rows?.newValue?.by === ME) return;
        let hit = false;
        for (const n of Object.keys(NAMES)) {
          if (c.rows) { take(n, c.rows.newValue?.[n]); hit = true; }
          const p = c["rowPicture:" + n]; if (p) { pictures[n] = p.newValue || ""; hit = true; }
        }
        if (hit) changed();
      });
    } catch {}
  }
  // Shrinks the picture to what a row can show and keeps it in extension storage. It never leaves the browser.
  async function setPicture(name, file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2400 / bmp.width, 2400 / bmp.height);
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    pictures[name] = c.toDataURL("image/jpeg", 0.85);
    await chrome.storage.local.set({ ["rowPicture:" + name]: pictures[name] });
    save(name, { bg: "picture" });
  }

  // ---------- panel ----------
  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === "class") e.className = v; else if (k === "text") e.textContent = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (typeof v === "boolean") e[k] = v; else e.setAttribute(k, v);
    }
    e.append(...kids.flat().filter(Boolean));
    return e;
  }
  const PREVIEW = { plain: ["var(--yth-plain, var(--yt-spec-base-background))", "#888", "#888"], album: ["#a9e5c8", "#fff", "#fff"], tapes: ["#3a0620", "#ffe14a", "#8fe3c0"], track: ["#1f5fd0", "#fff", "#ffd21f"], slides: ["#0d5c63", "#f2f4f3", "#f2f4f3"] }; // background, card, card
  // Two switches: DeArrow's titles and DeArrow's thumbnails. The popup shows them on its own DeArrow page.
  function dearrowLine(name, label) {
    const tog = (key, text) => el("label", { class: "seg tog" }, el("input", { type: "checkbox", checked: rows[name][key], onchange: e => save(name, { [key]: e.target.checked }) }), text);
    return el("div", { class: "line", role: "group", "aria-label": `DeArrow in the ${NAMES[name]} row` }, el("span", { class: "name", text: label }), el("div", { class: "opts" }, tog("daTitles", "Titles"), tog("daPictures", "Thumbnails")));
  }
  function fill(panel, name, inPopup = false) {
    const r = rows[name];
    const radio = (group, value, label, cls, icon) => el("label", { class: cls },
      el("input", { type: "radio", name: "yth-" + group, value, checked: r[group] === value, onchange: () => { save(name, { [group]: value }); sync(); } }), icon, label);
    const group = (label, cls, opts, kids) => el("div", { class: cls, role: "radiogroup", "aria-label": label }, el("span", { class: "name", text: label }), el("div", { class: opts }, kids));
    const err = el("span", { class: "err", role: "status" });
    const file = el("input", { type: "file", accept: "image/*", onchange: async e => {
      const f = e.target.files[0]; if (!f) return;
      err.textContent = "Adding…";
      try { await setPicture(name, f); err.textContent = ""; } catch { err.textContent = "Couldn't read that file as a picture."; }
      sync();
    } });
    const fileText = el("span");
    const shown = el("span", { class: "thumbnail" });
    const colourLine = colourPicker(r.colour, colour => save(name, { colour }));
    const picLine = el("div", { class: "picture" }, shown, el("label", { class: "file" }, file, fileText), err);
    const sync = () => {
      const now = rows[name];
      colourLine.hidden = now.bg !== "colour"; picLine.hidden = now.bg !== "picture";
      fileText.textContent = pictures[name] ? "Change" : "Choose a picture";
      shown.hidden = !pictures[name]; shown.style.backgroundImage = pictures[name] ? `url("${pictures[name]}")` : "";
      panel.place?.();
    };
    if (panel.getAttribute("role") === "dialog") panel.setAttribute("aria-label", `Customise the ${NAMES[name]} row`);
    panel.replaceChildren(...[
      group(`${NAMES[name]} row style`, "grp", "opts styles", STYLES.map(([v, label]) => {
        const [b, c1, c2] = PREVIEW[v];
        return radio("style", v, label, "sty", el("i", { style: `--b:${b};--c1:${c1};--c2:${c2}` }));
      })),
      el("div", { class: "grp" }, group("Background", "line", "opts", [radio("bg", "style", "Default", "seg"), radio("bg", "colour", "Colour", "seg"), radio("bg", "picture", "Picture", "seg")]), colourLine, picLine),
      el("div", { class: "grp" }, group("Card size", "line", "opts", [radio("size", "small", "Small", "seg"), radio("size", "medium", "Medium", "seg"), radio("size", "large", "Large", "seg")])),
      inPopup ? null : el("div", { class: "grp" }, dearrowLine(name, "DeArrow")),
      name === "discover" ? el("label", { class: "check" }, el("input", { class: "why-box", type: "checkbox", checked: r.why, onchange: e => save(name, { why: e.target.checked }) }), "Show why each video was picked") : null,
      el("div", { class: "foot" },
        el("button", { type: "button", text: `Use this for ${name === "news" ? "Discover" : "News"} too`, onclick: e => { copy(name); const b = e.currentTarget, was = b.textContent; b.textContent = "Done"; setTimeout(() => { b.textContent = was; }, 1200); } }),
        el("button", { type: "button", text: "Reset", "aria-label": `Reset the ${NAMES[name]} row`, onclick: () => { pictures[name] = ""; try { chrome.storage.local.remove("rowPicture:" + name); } catch {} save(name, DEFAULT); fill(panel, name, inPopup); panel.querySelector("input:checked").focus(); } }))].filter(Boolean));
    sync();
  }
  function copy(from) {
    const to = from === "news" ? "discover" : "news";
    pictures[to] = pictures[from];
    try { chrome.storage.local.set({ ["rowPicture:" + to]: pictures[to] }); } catch {}
    save(to, { ...rows[from], why: rows[to].why });
  }
  function open(btn, name) {
    const root = btn.getRootNode();
    let panel = root.getElementById("yth-look");
    if (!panel) {
      panel = el("div", { class: "look", id: "yth-look", popover: "auto", role: "dialog", tabindex: "-1" });
      panel.addEventListener("keydown", e => e.stopPropagation()); // keep YouTube's shortcuts out of the panel
      root.append(panel);
    }
    panel.dataset.row = name;
    fill(panel, name);
    panel.showPopover();
    panel.place = () => { // again whenever the panel grows, so it never runs off the screen
      const b = btn.getBoundingClientRect(), p = panel.getBoundingClientRect();
      panel.style.left = Math.max(8, Math.min(b.left, innerWidth - p.width - 8)) + "px";
      panel.style.top = Math.max(8, Math.min(b.bottom + 8, innerHeight - p.height - 8)) + "px";
    };
    panel.place();
    panel.focus({ preventScroll: true });
  }
  const button = (name, icon) => el("button", { type: "button", class: "ctl labelled", "aria-haspopup": "dialog", "aria-label": `Customise the ${NAMES[name]} row`, onclick: e => open(e.currentTarget, name) }, icon, "Customise");

  globalThis.YTH_ROWS = { css: css + panelCss, panelCss, start, apply, button, fill, dearrowLine, isReady: () => ready, dearrow: name => ({ titles: rows[name].daTitles, pictures: rows[name].daPictures }), NAMES };
})();
