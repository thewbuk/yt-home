// Look of the News and Discover rows: style, background, card size. Used by content.js, which draws the rows,
// and by the toolbar popup, which shows the same controls.
// Settings live in chrome.storage.local: "rows" = { news: {...}, discover: {...} }, pictures in "rowPicture:<row>".
(function () {
  "use strict";
  if (globalThis.YTH_ROWS) return;
  const DEFAULT = { style: "plain", bg: "style", colour: "#5b3fd6", size: "medium", why: true };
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
    .look { position: fixed; inset: auto; margin: 0; width: 344px; box-sizing: border-box; padding: 16px; border: 0; border-radius: 12px; background: var(--yt-spec-menu-background, #282828); color: var(--yt-spec-text-primary, #f1f1f1); box-shadow: 0 4px 32px rgba(0,0,0,.5); font-size: 14px; line-height: 20px; }
    .look:focus { outline: none; }
    .look fieldset { border: 0; margin: 0 0 16px; padding: 0; min-width: 0; }
    .look legend { padding: 0; margin-bottom: 8px; font-weight: 500; }
    .look input[type="radio"], .look input[type="file"] { position: absolute; opacity: 0; width: 1px; height: 1px; }
    .look label { cursor: pointer; }
    .look .opts { display: flex; gap: 8px; }
    .look .sty { flex: 1; min-width: 0; text-align: center; font-size: 12px; line-height: 16px; }
    .look .sty i { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; height: 40px; margin-bottom: 4px; padding: 7px; box-sizing: border-box; border-radius: 6px; background: var(--b); outline: 1px solid rgb(128 128 128 / .5); }
    .look .sty i::before, .look .sty i::after { content: ""; border-radius: 2px; background: var(--c1); }
    .look .sty i::after { background: var(--c2); }
    .look input:checked + i { outline: 3px solid var(--yt-spec-text-primary, #f1f1f1); outline-offset: 1px; }
    .look .sty:has(:checked) { font-weight: 700; }
    .look .seg { flex: 1; display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 40px; padding: 0 8px; box-sizing: border-box; border-radius: 8px; background: rgb(128 128 128 / .2); }
    .look .seg:hover { outline: 1px solid var(--yt-spec-text-secondary, #aaa); }
    .look .seg:has(:checked) { background: var(--yt-spec-text-primary, #f1f1f1); color: var(--yt-spec-base-background, #0f0f0f); font-weight: 500; }
    .look :is(.seg, .sty, .file):has(:focus-visible), .look button:focus-visible, .look input:focus-visible { outline: 2px solid var(--yt-spec-text-primary, #f1f1f1); outline-offset: 3px; }
    .look .more-bg { display: flex; align-items: center; gap: 12px; min-height: 40px; margin-top: 8px; }
    .look input[type="color"] { width: 64px; height: 36px; padding: 0; border: 0; border-radius: 6px; background: none; cursor: pointer; }
    .look .check { display: flex; align-items: center; gap: 10px; min-height: 36px; margin-bottom: 8px; }
    .look .check input { width: 18px; height: 18px; accent-color: var(--yt-spec-text-primary, #f1f1f1); }
    .look .foot { display: flex; gap: 8px; padding-top: 12px; border-top: 1px solid rgb(128 128 128 / .35); }
    .look .foot button, .look .file { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; padding: 0 14px; box-sizing: border-box; border: 1px solid rgb(128 128 128 / .7); border-radius: 8px; background: none; color: inherit; font: inherit; font-weight: 500; cursor: pointer; }
    .look .foot button:first-child { flex: 1; }
    .look .foot button:hover, .look .file:hover { background: rgb(128 128 128 / .2); }
    .look .foot button:active, .look .file:active { background: rgb(128 128 128 / .35); }
    .look [hidden] { display: none; }
    .look .err { color: var(--yt-spec-text-secondary, #aaa); font-size: 13px; }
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

  // ---------- storage ----------
  let changed = () => {};
  const ME = crypto.randomUUID(); // marks this tab's writes: its own change events arrive late and would undo newer choices
  const take = (name, v) => { rows[name] = { ...DEFAULT, ...v }; if (!/^#[0-9a-f]{6}$/i.test(rows[name].colour)) rows[name].colour = DEFAULT.colour; };
  function save(name, patch) {
    take(name, { ...rows[name], ...patch });
    changed();
    try { chrome.storage.local.set({ rows: { ...rows, by: ME } }); } catch {}
  }
  function start(onChange) {
    changed = onChange;
    try {
      chrome.storage.local.get(["rows", "rowPicture:news", "rowPicture:discover"]).then(s => {
        for (const n of Object.keys(NAMES)) { take(n, s.rows?.[n]); pictures[n] = s["rowPicture:" + n] || ""; }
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
  function fill(panel, name) {
    const r = rows[name];
    const radio = (group, value, label, cls, icon) => el("label", { class: cls },
      el("input", { type: "radio", name: "yth-" + group, value, checked: r[group] === value, onchange: () => { save(name, { [group]: value }); sync(); } }), icon, label);
    const colour = el("input", { type: "color", value: r.colour, "aria-label": "Background colour", oninput: e => save(name, { colour: e.target.value }) });
    const err = el("span", { class: "err", role: "status" });
    const file = el("input", { type: "file", accept: "image/*", onchange: async e => {
      const f = e.target.files[0]; if (!f) return;
      err.textContent = "Adding…";
      try { await setPicture(name, f); err.textContent = ""; } catch { err.textContent = "Couldn't read that file as a picture."; }
      sync();
    } });
    const fileText = el("span");
    const colourLine = el("div", { class: "more-bg" }, colour, el("span", { text: "Text turns black or white to stay readable." }));
    const picLine = el("div", { class: "more-bg" }, el("label", { class: "file" }, file, fileText), err);
    const sync = () => {
      const now = rows[name];
      colourLine.hidden = now.bg !== "colour"; picLine.hidden = now.bg !== "picture";
      fileText.textContent = pictures[name] ? "Change picture" : "Choose a picture";
      colour.value = now.colour;
    };
    if (panel.getAttribute("role") === "dialog") panel.setAttribute("aria-label", `Customise the ${NAMES[name]} row`);
    panel.replaceChildren(...[
      el("fieldset", {}, el("legend", { text: `${NAMES[name]} row style` }), el("div", { class: "opts" }, STYLES.map(([v, label]) => {
        const [b, c1, c2] = PREVIEW[v];
        return radio("style", v, label, "sty", el("i", { style: `--b:${b};--c1:${c1};--c2:${c2}` }));
      }))),
      el("fieldset", {}, el("legend", { text: "Background" }), el("div", { class: "opts" }, radio("bg", "style", "From style", "seg"), radio("bg", "colour", "Colour", "seg"), radio("bg", "picture", "Picture", "seg")), colourLine, picLine),
      el("fieldset", {}, el("legend", { text: "Card size" }), el("div", { class: "opts" }, radio("size", "small", "Small", "seg"), radio("size", "medium", "Medium", "seg"), radio("size", "large", "Large", "seg"))),
      name === "discover" ? el("label", { class: "check" }, el("input", { type: "checkbox", checked: r.why, onchange: e => save(name, { why: e.target.checked }) }), "Show why each video was picked") : null,
      el("div", { class: "foot" },
        el("button", { type: "button", text: `Use this for ${name === "news" ? "Discover" : "News"} too`, onclick: e => { copy(name); const b = e.currentTarget, was = b.textContent; b.textContent = "Done"; setTimeout(() => { b.textContent = was; }, 1200); } }),
        el("button", { type: "button", text: "Reset", "aria-label": `Reset the ${NAMES[name]} row`, onclick: () => { pictures[name] = ""; try { chrome.storage.local.remove("rowPicture:" + name); } catch {} save(name, DEFAULT); fill(panel, name); panel.querySelector("input:checked").focus(); } }))].filter(Boolean));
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
    fill(panel, name);
    panel.showPopover();
    const b = btn.getBoundingClientRect(), p = panel.getBoundingClientRect();
    panel.style.left = Math.max(8, Math.min(b.left, innerWidth - p.width - 8)) + "px";
    panel.style.top = Math.max(8, Math.min(b.bottom + 8, innerHeight - p.height - 8)) + "px";
    panel.focus({ preventScroll: true });
  }
  const button = name => el("button", { type: "button", text: "customise", "aria-haspopup": "dialog", "aria-label": `Customise the ${NAMES[name]} row`, onclick: e => open(e.currentTarget, name) });

  globalThis.YTH_ROWS = { css: css + panelCss, panelCss, start, apply, button, fill, NAMES };
})();
