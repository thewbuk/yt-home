// The Setup page in the popup: where Discover runs and what picks the videos. sw.js does the work ("setup:" messages).
// Choosing a server only counts once it answers; until then Discover stays where it was and the page says so.
{
  const send = m => chrome.runtime.sendMessage(m).catch(() => null);
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
  const README = "https://github.com/thewbuk/yt-home#set-up-discover";
  const START = "bun tools/discover/autostart.ts";
  const PLACES = {
    browser: ["In this browser", "Nothing to install. Needs YouTube open to look."],
    computer: ["On this computer", "A small server that keeps looking with the browser closed. Can use Claude Code."],
    server: ["On another machine", "The same server, say on a Raspberry Pi."],
  };
  const PICKERS = { none: "A score", "claude-code": "Claude Code", "claude-api": "Claude API", openai: "OpenAI" };
  const KEYED = { "claude-api": { who: "Claude", cost: "about one US cent", env: "ANTHROPIC_API_KEY", hint: "sk-ant-…" }, openai: { who: "OpenAI", cost: "about two US cents", env: "OPENAI_API_KEY", hint: "sk-proj-…" } };
  const WHO = { "claude-code": "Claude Code", "claude-api": "Claude", openai: "OpenAI" };
  /** Why the AI failed, in a sentence. */
  const WHY = (reason, ranker) => { const who = WHO[ranker] || "The AI"; return ({ key: `${who} didn't accept the key.`, credit: "The key's account is out of credit.", limit: "The key has hit its rate limit.", busy: `${who}'s servers were busy.`, network: `Couldn't reach ${who}.`, login: "Claude Code needs a new login there.", missing: "Claude Code isn't installed there.", refused: `${who} turned the request down.`, model: `This key can't use the model yt-home asks for.` })[reason] || `${who} gave no usable answer.`; };

  let page, after, now, place, picker, note = "", keyNote = "", changing = false, busy = false;
  const name = () => now.health.name || "the server";
  const p = text => el("p", { textContent: text });
  const status = text => { const e = p(text); e.setAttribute("role", "status"); return e; };
  const button = (text, onclick) => el("button", { type: "button", className: "file", textContent: text, onclick });
  function field(label, props) { const i = el("input", { className: "box", spellcheck: false, autocomplete: "off", ...props }); return [el("label", { className: "field" }, el("span", { textContent: label }), i), i]; }
  const onEnter = (inputs, go) => { for (const i of inputs) i.onkeydown = e => { if (e.key === "Enter") go(); }; };

  async function move(to) { // to: { mode, host, token }
    if (busy) return;
    busy = true; note = to.mode === "browser" ? "" : "Connecting…"; draw();
    const r = await send({ type: "setup:place", ...to });
    busy = false;
    if (r?.ok) { await load(); if (!now.health.feedAt && !now.health.running) { send({ type: "discover:refresh" }); note = `${to.mode === "browser" ? "Discover runs here now." : "Connected."} The first search has started and takes about two minutes.`; } else note = to.mode === "browser" ? "Discover runs here now." : "Connected."; after(); }
    else note = { address: "That doesn't look like an address. Try 192.168.1.20 or pi.local.", token: "The server answered but refused the token.", other: "Something answered there, but it isn't the yt-home server." }[r?.reason] || (to.mode === "computer" ? "" : "Nothing answered at that address on port 7777.");
    draw();
  }

  function placeDetails() {
    if (place === "browser") return note ? [status(note)] : [];
    const here = now.mode === place;
    if (here && now.health.ok && !changing) return [status(note || `Connected to ${name()}.`), place === "server" ? button("Change the address or token", () => { changing = true; note = ""; draw(); }) : null];
    const still = here ? null : p(`Until it answers, Discover stays ${{ browser: "in this browser", computer: "on this computer", server: `on ${name()}` }[now.mode]}.`);
    if (place === "computer") {
      const copy = button("Copy", async () => { await navigator.clipboard.writeText(START); copy.textContent = "Copied"; });
      return [busy ? status(note) : p("It isn't running yet. With Bun installed, run this in the yt-home folder:"), el("div", { className: "cmd" }, el("code", { textContent: START }), copy), still, el("div", { className: "two" }, button("Check again", () => move({ mode: "computer" })), button("Get Bun", () => chrome.tabs.create({ url: "https://bun.sh" })))];
    }
    const [hostLine, host] = field("Address", { placeholder: "192.168.1.20", value: typed.host ?? now.host, oninput: e => { typed.host = e.target.value; } });
    const [tokenLine, token] = field("Token", { type: "password", placeholder: now.hasToken ? "Saved" : "From the server", value: typed.token ?? "", oninput: e => { typed.token = e.target.value; } });
    const go = () => move({ mode: "server", host: host.value, token: token.value.trim() });
    onEnter([host, token], go);
    return [hostLine, tokenLine, note || (here && !now.health.ok) ? status(note || `${name()} isn't answering.`) : null, still, el("div", { className: "two" }, button("Connect", go), button("How to set one up", () => chrome.tabs.create({ url: README })))];
  }

  async function pick(r) {
    picker = r; keyNote = ""; draw();
    if (!now.health.rankers?.[r]) return; // it needs something first; the page now says what
    const ok = (await send({ type: "setup:ranker", ranker: r }))?.ok;
    keyNote = ok ? "" : `${name()} didn't save that. Try again.`;
    await load(true); draw(); after();
  }
  function pickerDetails() {
    const h = now.health, browser = now.mode === "browser", ready = h.rankers?.[picker];
    const reads = who => `${who} reads your recent video titles and chooses the picks.`;
    if (picker === "none") return [p("Free, with no AI. Videos are ordered by how closely they match what you watch.")];
    const failed = ready && h.ranker === picker && h.rankError ? status(`${WHY(h.rankError, picker)} The last picks are in score order.`) : null;
    if (picker === "claude-code") return [p(ready ? `${reads("Claude")} Uses the Claude Code login on ${name()}.` : `Install Claude Code on ${name()} and sign in, then choose this again.`), failed];
    const k = KEYED[picker], cost = `${reads(k.who)} A search costs ${k.cost}.`;
    if (!browser) return [p(ready ? cost : `Add ${k.env}=your-key to ${now.mode === "computer" ? "a file called .env in the yt-home folder, then run the command that started the server again" : "~/.config/yt-home.env on the server, then restart it"}.`), failed];
    const forget = async () => { await send({ type: "setup:key", ranker: picker, key: "" }); await send({ type: "setup:ranker", ranker: "none" }); await load(); draw(); after(); };
    if (now.hasKey?.[picker]) return [p(cost), failed, keyNote ? status(keyNote) : null, button("Remove the key", forget)];
    const [line, key] = field("API key", { type: "password", placeholder: k.hint });
    const go = async () => {
      const value = key.value.trim();
      if (!value) return key.focus();
      save.textContent = "Checking…"; save.disabled = true;
      const r = await send({ type: "setup:key", ranker: picker, key: value });
      if (r?.ok) { keyNote = "Key saved. It's used from the next search."; await load(true); draw(); after(); return; }
      save.textContent = "Save"; save.disabled = false;
      msg.textContent = WHY(r?.reason || "network", picker); key.focus();
    };
    const save = button("Save", go), msg = status("");
    onEnter([key], go);
    return [p(`${cost} The key stays in this browser.`), el("div", { className: "cmd" }, line, save), msg];
  }

  let typed = {};
  function draw() {
    if (!page.isConnected) return;
    const focused = document.activeElement?.dataset?.id;
    const places = Object.entries(PLACES).map(([mode, [title, text]]) => {
      const i = el("input", { type: "radio", name: "place", value: mode, checked: place === mode, onchange: () => { place = mode; note = ""; typed = {}; changing = false; draw(); if (mode !== now.mode && mode !== "server") move({ mode }); } });
      i.dataset.id = "place-" + mode;
      return el("label", { className: "place" }, i, el("span", { className: "name", textContent: title }), el("span", { textContent: text }));
    });
    const list = el("div", { className: "places" }, ...places); list.setAttribute("role", "radiogroup"); list.setAttribute("aria-label", "Where Discover runs");
    const one = el("div", { className: "grp" }, el("span", { className: "name", textContent: "Where Discover runs" }), list, ...placeDetails());
    const groups = [one];
    if (now.health.ok && place === now.mode) {
      const segs = Object.entries(PICKERS).filter(([r]) => !(r === "claude-code" && now.mode === "browser")).map(([r, text]) => {
        const i = el("input", { type: "radio", name: "picker", value: r, checked: picker === r, onchange: () => pick(r) });
        i.dataset.id = "pick-" + r;
        return el("label", { className: "seg" }, i, text);
      });
      const opts = el("div", { className: "opts" }, ...segs); opts.setAttribute("role", "radiogroup"); opts.setAttribute("aria-label", "What picks the videos");
      groups.push(el("div", { className: "rest" }, el("span", { className: "name", textContent: "What picks the videos" }), ...(now.health.rankers ? [opts, ...pickerDetails()] : [p(`The server on ${name()} is an older version. Update it to choose this here.`)])));
    }
    page.replaceChildren(...groups);
    if (focused) page.querySelector(`[data-id="${focused}"]`)?.focus();
  }
  async function load(keepPicker) {
    now = await send({ type: "setup:get" }) ?? { mode: "browser", health: { ok: false } };
    place = now.mode;
    if (!keepPicker) picker = now.health.ranker || "none";
  }
  /** Draws the page into `into`; `changed` runs after anything was saved. */
  globalThis.YTH_SETUP = {
    WHY,
    async show(into, changed) {
      page = el("div", { className: "setup" }); after = changed; note = keyNote = ""; typed = {}; changing = busy = false;
      into.replaceChildren(page);
      await load();
      draw();
    },
  };
}
