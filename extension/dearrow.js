// DeArrow titles and thumbnails for yt-home's own cards, shared by the rows on YouTube and the toolbar popup.
// The DeArrow extension only rewrites YouTube's cards, so we apply its crowdsourced data ourselves with its defaults:
// title case, and a frame from inside the video when nobody has submitted a thumbnail.
(function () {
  "use strict";
  if (globalThis.YTH_DEARROW) return;
  const SMALL = new Set("a an the and but or nor for at by in of on to up as vs via".split(" "));
  const ACRO = new Set("AI GTA BYD EU UK US USA F1 F2 NASA TCP CPU GPU PC TV BMW RTX LTT FBI CIA NHS BBC DIY EV UFO MMA NBA NFL HDR OLED SSD USB iOS FAA FCC NATO CEO API DNA UN WW2 WWII DMCA LMG".split(" "));
  function titleCase(t) {
    const L = t.replace(/[^A-Za-z]/g, "");
    const shouting = L.length > 6 && L.replace(/[^A-Z]/g, "").length / L.length > 0.6; // mostly CAPS title
    return t.split(/(\s+)/).map((w, i, arr) => {
      if (/^\s+$/.test(w) || !/[A-Za-z]/.test(w)) return w;
      const letters = w.replace(/[^A-Za-z]/g, "");
      const allCaps = letters.length > 1 && letters === letters.toUpperCase();
      const lower = w.toLowerCase();
      const bare = lower.replace(/[^a-z']/g, "");
      if (allCaps && (ACRO.has(letters) || /\d/.test(w) || (!shouting && letters.length <= 3 && !SMALL.has(bare)))) return w; // acronyms: GTA, BYD, AI, F1
      const first = arr.slice(0, i).every(x => /^\s*$/.test(x) || !/[A-Za-z]/.test(x));
      if (!first && SMALL.has(bare)) return lower;
      if (!allCaps && /[A-Z]/.test(w.slice(1))) return w; // keep iPhone, McLaren, YouTube
      return lower.replace(/^([^a-z0-9]*)([a-z])/, (m, p, c) => p + c.toUpperCase()); // leaves 3rd, 10th alone
    }).join("");
  }
  const data = {}; // video id -> { title, time, randomTime } or null, from the service worker
  const asked = new Set();
  /** Fetches what's missing. Calls back only if something new arrived. */
  function load(ids, done) {
    const need = ids.filter(id => id && !asked.has(id));
    if (!need.length) return;
    need.forEach(id => asked.add(id));
    const failed = () => need.forEach(id => asked.delete(id));
    try {
      chrome.runtime.sendMessage({ type: "dearrow:get", ids: need }).then(map => {
        if (!map) return failed();
        let fresh = false;
        for (const [id, b] of Object.entries(map)) if (b) { data[id] = b; fresh = true; }
        if (fresh) done();
      }).catch(failed);
    } catch { failed(); }
  }
  // item.title may already be a DeArrow title from the discovery server; item.originalTitle is then YouTube's own.
  const original = item => item.originalTitle || item.title || "";
  function title(item, on) {
    if (!on) return original(item);
    const t = data[item.id]?.title;
    return t ? (t.startsWith(">") ? t.slice(1) : titleCase(t)) : titleCase(item.title || "");
  }
  // YouTube keeps three frames per video (hq1-3); take the one nearest DeArrow's random time.
  const frame = (id, rt) => `https://i.ytimg.com/vi/${id}/hq${rt == null ? 2 : rt < 0.375 ? 1 : rt < 0.625 ? 2 : 3}.jpg`;
  /** Points an <img> at the DeArrow or the original picture, falling back if DeArrow's isn't ready. */
  function picture(img, id, on) {
    const b = data[id];
    const fallback = on && b ? frame(id, b.randomTime) : `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
    const src = on && b && b.time != null ? `https://dearrow-thumb.ajay.app/api/v1/getThumbnail?videoID=${id}&time=${b.time}` : fallback;
    if (img.dataset.want === src) return img;
    img.dataset.want = src;
    img.onerror = () => { if (img.src !== fallback) img.src = fallback; else img.dispatchEvent(new Event("missing")); };
    img.onload = () => { if (img.naturalWidth < 10 && img.src !== fallback) img.src = fallback; };
    img.src = src;
    return img;
  }
  globalThis.YTH_DEARROW = { load, title, original, picture };
})();
