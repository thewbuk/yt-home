// The two list pages in the popup: News channels (which channels go in the News row) and Topics (what Discover looks
// for). Both keep your changes apart from the defaults, so a removed default can come back and new defaults still arrive.
{
  const send = m => chrome.runtime.sendMessage(m).catch(() => null);
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
  const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const BUILT_IN = globalThis.YTH.DEFAULTS.newsChannels; // filter.js
  let page, back, note = "";
  const status = text => { const p = el("p", { textContent: text }); p.setAttribute("role", "status"); return p; };
  const icon = () => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.innerHTML = '<path d="M7 7l10 10M17 7L7 17"/>'; return s; };

  /** The page frame: a way back, a title, a line about it, then the page itself. */
  function frame(title, about, ...body) {
    const b = el("button", { type: "button", className: "up", onclick: back }, el("span", { textContent: "‹" }), title);
    b.setAttribute("aria-label", `Back from ${title}`);
    page.replaceChildren(el("div", { className: "list-page" }, b, el("p", { className: "about", textContent: about }), ...body));
  }
  /** One name per line, with a button to take it off. */
  function items(names, remove, label, extra = () => null) {
    const ul = el("ul", { className: "items" });
    ul.setAttribute("aria-label", label);
    ul.append(...names.map(n => el("li", {}, el("span", { className: "nm", textContent: n }), extra(n), el("button", { type: "button", className: "x", title: `Remove ${n}`, onclick: () => remove(n) }, icon()))));
    return ul;
  }
  function adder(label, hint, add, suggest = []) {
    const id = "suggest-" + Math.random().toString(36).slice(2);
    const box = el("input", { className: "box", placeholder: hint, spellcheck: false, autocomplete: "off" });
    if (suggest.length) { box.setAttribute("list", id); }
    const go = () => { const v = box.value.trim(); if (!v) return box.focus(); add(v); };
    box.onkeydown = e => { if (e.key === "Enter") go(); };
    box.setAttribute("aria-label", label);
    return el("div", { className: "cmd" }, box, el("button", { type: "button", className: "file", textContent: "Add", onclick: go }),
      suggest.length ? el("datalist", { id }, ...suggest.map(n => el("option", { value: n }))) : null);
  }
  const focusAdd = () => page.querySelector(".cmd .box")?.focus();

  // ---------- News channels ----------
  async function news() {
    const { news: n = { added: [], removed: [] }, subscribedNames: subs = [] } = await chrome.storage.local.get(["news", "subscribedNames"]);
    const list = [...BUILT_IN.filter(b => !n.removed.some(r => same(r, b))), ...n.added].sort((a, b) => a.localeCompare(b));
    const save = async next => { await chrome.storage.local.set({ news: next }); note = "Saved. It shows the next time the home page loads."; news(); };
    const remove = name => save(BUILT_IN.some(b => same(b, name)) ? { ...n, removed: [...n.removed, name] } : { ...n, added: n.added.filter(a => !same(a, name)) });
    const add = name => {
      const known = subs.find(s => same(s, name)) || name;
      if (list.some(l => same(l, known))) { note = `${known} is already on the list.`; return news(); }
      save(BUILT_IN.some(b => same(b, known)) ? { ...n, removed: n.removed.filter(r => !same(r, known)) } : { ...n, added: [...n.added, known] });
      note = subs.length && !subs.some(s => same(s, known)) ? `Added. You don't subscribe to ${known}, so its videos only show up when YouTube puts them on your home page.` : "Added. It shows the next time the home page loads.";
    };
    const changed = n.added.length + n.removed.length > 0;
    frame("News channels", "Videos from these channels go in the News row instead of the main grid. Type a name exactly as YouTube shows it.",
      adder("Add a channel", subs.length ? "Start typing a channel you follow" : "Channel name", add, subs.filter(s => !list.some(l => same(l, s)))),
      note ? status(note) : null,
      items(list, remove, "News channels"),
      changed ? el("button", { type: "button", className: "file", textContent: "Back to the built-in list", onclick: () => { note = "The built-in list is back."; chrome.storage.local.set({ news: { added: [], removed: [] } }).then(news); } }) : null);
  }

  // ---------- Topics ----------
  async function topics() {
    const t = await send({ type: "setup:topics" });
    if (!t?.ok) return frame("Topics", "", status(t?.reason === "old" ? "Your server is an older version. Update it to change topics here." : "Couldn't reach the place Discover runs. Check Setup."));
    const save = async next => {
      const r = await send({ type: "setup:setTopics", ...next });
      note = r?.ok ? "Saved. The next search uses it." : "That didn't save. Try again.";
      topics();
    };
    const learned = t.interests.filter(i => !i.mine);
    const remove = name => save({ removed: t.interests.find(i => i.name === name)?.mine ? t.removed : [...t.removed, name], added: t.added.filter(a => !same(a, name)) });
    const add = name => {
      if (t.interests.some(i => same(i.name, name))) { note = `${name} is already a topic.`; return topics(); }
      save({ removed: t.removed.filter(r => !same(r, name)), added: [...t.added, name] });
    };
    const share = name => { const i = t.interests.find(x => x.name === name); return el("span", { className: "share", textContent: i.seed ? "always" : i.mine ? "yours" : `${Math.max(1, Math.round(i.weight * 100))}%` }); };
    const label = name => t.fallback && !t.added.some(a => same(a, name)) ? `Like ${name}` : name;
    const about = !t.learned ? "Discover hasn't looked yet, so it has no topics of its own. You can add some now." :
      t.fallback ? "Without AI, Discover looks for videos like the channels you watch most. Add topics to widen it." :
      "What Discover looks for, worked out from your watch history and learned again each week. The share is how much of the search each one gets.";
    const ul = items(t.interests.map(i => i.name), remove, "Topics", share);
    ul.querySelectorAll(".nm").forEach(s => { s.textContent = label(s.textContent); });
    frame("Topics", about, adder("Add a topic", "Add a topic, e.g. bridge engineering", add), note ? status(note) : null, ul,
      t.removed.length ? el("div", { className: "gone" }, el("span", { className: "name", textContent: "Removed. Click one to bring it back." }),
        ...t.removed.map(r => el("button", { type: "button", className: "chip", title: `Bring back ${label(r)}`, textContent: label(r), onclick: () => save({ removed: t.removed.filter(x => x !== r), added: t.added }) }))) : null,
      learned.length === 0 && !t.added.length && t.learned ? status("Every topic is removed, so Discover only uses its score.") : null);
  }

  globalThis.YTH_LISTS = {
    /** Draws a list page into `into`. `onBack` returns to the row it came from. */
    show(into, which, onBack) {
      page = into; back = onBack; note = "";
      return (which === "news" ? news : topics)().then(() => page.querySelector(".up")?.focus());
    },
    /** The line at the top of the News and Discover tabs that opens the page. */
    async entry(which, open) {
      let count = "";
      if (which === "news") {
        const { news: n = { added: [], removed: [] } } = await chrome.storage.local.get("news");
        count = String(BUILT_IN.filter(b => !n.removed.some(r => same(r, b))).length + n.added.length);
      } else {
        const t = await send({ type: "setup:topics" });
        count = t?.ok && t.interests.length ? String(t.interests.length) : "";
      }
      const b = el("button", { type: "button", className: "open-list", onclick: open }, el("span", { textContent: which === "news" ? "News channels" : "Topics" }), el("b", { textContent: count }), el("i", { textContent: "›" }));
      return b;
    },
  };
}
