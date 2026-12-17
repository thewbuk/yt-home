// yt-home filter: pure logic over YouTube's home JSON. Classic script (MAIN world + bun tests).
// Exposes globalThis.YTH = { DEFAULTS, filterItems, describe, ... }.
(function (g) {
  "use strict";

  const DAY = 86400e3;
  const DEFAULTS = {
    hideShorts: true,
    hideShelves: true,           // drop every YouTube promo shelf on home (music, trending, posts, topics)
    hideWatchedPercent: 1,       // hide when YouTube's red progress bar >= this %
    maxImpressions: 3,           // hide after shown (≥50% visible for 1s) on this many home loads...
    impressionWindowDays: 14,    // ...within this window
    channelCap: 2,               // max cards per channel per home session
    newsMaxAgeHours: 168,        // News row: only the last 7 days; older news is dropped
    pageSize: 24,                // aim for this many videos per page, topping up from subscriptions
    minPerPage: 12,              // if fewer videos survive, refill with the least-seen hidden ones (YouTube's pool is only ~300)
    newsChannels: [
      "TLDR News", "TLDR News EU", "TLDR News Global", "TLDR News US", "TLDR Business",
      "BBC News", "Sky News", "Channel 4 News", "ITV News", "GB News", "LBC", "Times Radio",
      "The Guardian", "Guardian News", "Financial Times", "Reuters", "Bloomberg Television",
      "Bloomberg Originals", "Al Jazeera English", "DW News", "CNN", "Associated Press",
      "PBS NewsHour", "NBC News", "ABC News", "CBS News", "Novara Media", "PoliticsJOE",
      "Good Morning Britain", "The Telegraph", "The Independent", "Evening Standard",
      "Politics Explained", "Brian Tyler Cohen", "MeidasTouch", "The Rest Is Politics",
    ],
  };

  const get = (o, path) => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);

  // ---- describe one lockupViewModel -------------------------------------------------------
  function describe(v) {
    const meta = get(v, "metadata.lockupMetadataViewModel");
    const rows = get(meta, "metadata.contentMetadataViewModel.metadataRows") || [];
    const parts = rows.flatMap(r => r.metadataParts || []);
    const chanPart = parts.find(p => get(p, "text.commandRuns.0.onTap.innertubeCommand.browseEndpoint.browseId")) || parts[0];
    const overlays = get(v, "contentImage.thumbnailViewModel.overlays") || [];
    let watched = 0, duration = "";
    for (const o of overlays) {
      const b = o.thumbnailBottomOverlayViewModel;
      if (!b) continue;
      const p = get(b, "progressBar.thumbnailOverlayProgressBarViewModel.startPercent");
      if (typeof p === "number") watched = p;
      const badge = (b.badges || []).find(x => x.thumbnailBadgeViewModel);
      if (badge) duration = badge.thumbnailBadgeViewModel.text || "";
    }
    const url = get(v, "rendererContext.commandContext.onTap.innertubeCommand.commandMetadata.webCommandMetadata.url")
      || get(v, "itemPlayback.inlinePlayerData.onSelect.innertubeCommand.commandMetadata.webCommandMetadata.url") || "";
    const texts = parts.map(p => get(p, "text.content")).filter(Boolean);
    return {
      id: v.contentId,
      type: v.contentType,
      title: get(meta, "title.content") || "",
      channel: get(chanPart, "text.content") || "",
      channelId: get(chanPart, "text.commandRuns.0.onTap.innertubeCommand.browseEndpoint.browseId") || "",
      views: texts.find(t => /view|watching/i.test(t)) || (parts.find(p => /views?$/i.test(p.accessibilityLabel || "")) || {}).text?.content || "",
      age: texts.find(t => /ago|Streamed|Premiere/i.test(t)) || "",
      duration,
      watched,
      shorts: url.includes("/shorts/"),
      live: overlays.some(o => JSON.stringify(o).includes("LIVE")),
    };
  }

  const isShortsSection = s => /shortsLockupViewModel|reelItemRenderer|"isShorts":true|"text":"Shorts"/.test(JSON.stringify(s).slice(0, 20000));

  // ---- the filter ------------------------------------------------------------------------
  const UNIT_H = { second: 0, sec: 0, minute: 1 / 60, min: 1 / 60, hour: 1, hr: 1, day: 24, week: 168, wk: 168, month: 720, mo: 720, year: 8760, yr: 8760 };
  function ageHours(age) {
    const m = (age || '').match(/(\d+)\s*(second|sec|minute|min|hour|hr|day|week|wk|month|mo|year|yr)s?\b/i);
    return m ? +m[1] * UNIT_H[m[2].toLowerCase()] : 1e6;
  }

  // One video card -> what to do with it. Mutates session (ids, channels) only when kept or routed to news.
  function judge(it, cfg, state, now) {
    const v = get(it, 'richItemRenderer.content.lockupViewModel');
    if (!v) return { verdict: 'other' };
    const d = describe(v);
    if (!d.id) return { verdict: 'other' };
    const ses = state.session;
    if (ses.ids.has(d.id)) return { verdict: 'dupe', d };
    if (cfg.hideShorts && d.shorts) { ses.ids.add(d.id); return { verdict: 'shorts', d }; }
    if ((d.watched && d.watched >= cfg.hideWatchedPercent) || state.watched[d.id]) { ses.ids.add(d.id); return { verdict: 'watched', d }; }
    d.ageH = ageHours(d.age);
    // News is its own stable section: newest first, only watched ones removed (no impression rotation).
    if (cfg.newsSet.has(d.channel.toLowerCase())) {
      ses.ids.add(d.id);
      return d.ageH <= cfg.newsMaxAgeHours ? { verdict: 'news', d } : { verdict: 'oldnews', d };
    }
    const s = state.seen[d.id];
    const n = s && now - s.t < cfg.impressionWindowDays * DAY ? s.n : 0;
    if (n >= cfg.maxImpressions) return { verdict: 'seen', d, n };
    const ch = d.channelId || d.channel;
    const c = ses.channels.get(ch) || 0;
    if (ch && c >= cfg.channelCap) return { verdict: 'cap', d };
    ses.ids.add(d.id);
    ses.channels.set(ch, c + 1);
    return { verdict: 'keep', d, n };
  }

  // items: richGridRenderer.contents or continuationItems. pool: extra richItemRenderer cards
  // (the subscriptions feed) used to top a page up to cfg.pageSize when YouTube's own pool runs dry.
  // state: { seen, watched, session } (session from newSession()).
  function filterItems(items, cfg, state, pool = [], now = Date.now()) {
    cfg = Object.assign({}, cfg, { newsSet: new Set((cfg.newsChannels || []).map(x => x.toLowerCase())) });
    const ses = state.session;
    const news = [];
    const stats = { in: 0, kept: 0, dupe: 0, shorts: 0, watched: 0, seen: 0, cap: 0, news: 0, oldnews: 0, subs: 0 };
    const kept = [], tail = [], overflow = [];
    const take = (r, it, src) => {
      if (r.verdict === 'keep') { kept.push({ it, score: r.n, d: r.d, src }); return true; }
      if (r.verdict === 'news') { news.push(r.d); stats.news++; return false; }
      if (r.verdict === 'seen') overflow.push({ it, score: r.n, d: r.d });
      if (r.verdict !== 'other') stats[r.verdict]++;
      return false;
    };

    for (const it of items) {
      if (it.continuationItemRenderer) { tail.push(it); continue; }
      if (it.richSectionRenderer) {
        if (cfg.hideShorts && isShortsSection(it.richSectionRenderer)) { stats.shorts++; continue; }
        if (cfg.hideShelves) { stats.shelves = (stats.shelves || 0) + 1; continue; }
        kept.push({ it, score: 0 });
        continue;
      }
      if (!get(it, 'richItemRenderer.content.lockupViewModel')) {
        if (cfg.hideShorts && get(it, 'richItemRenderer.content.shortsLockupViewModel')) { stats.shorts++; continue; }
        kept.push({ it, score: 0 }); // ads and unknown types: leave alone
        continue;
      }
      stats.in++;
      const r = judge(it, cfg, state, now);
      if (r.verdict === 'other') kept.push({ it, score: 0 }); else take(r, it, 'home');
    }

    // On a fresh home load, sweep the whole pool once for news so the News row is complete and stable.
    if (ses.fresh) {
      ses.fresh = false;
      for (const it of pool) { const v = get(it, 'richItemRenderer.content.lockupViewModel'); if (!v) continue; const d = describe(v); if (cfg.newsSet.has(d.channel.toLowerCase())) take(judge(it, cfg, state, now), it, 'subs'); }
    }

    // Top up from the subscriptions pool.
    const videos = () => kept.filter(k => k.d).length;
    while (videos() < cfg.pageSize && ses.poolIdx < pool.length) {
      const it = pool[ses.poolIdx++];
      if (take(judge(it, cfg, state, now), it, 'subs')) stats.subs++;
    }
    // Last resort: least-seen hidden ones.
    overflow.sort((a, b) => a.score - b.score);
    while (videos() < cfg.minPerPage && overflow.length) {
      const o = overflow.shift();
      kept.push(o); stats.seen--; stats.refill = (stats.refill || 0) + 1;
      ses.ids.add(o.d.id);
    }
    // Never-shown first, then shown once, then twice; stable within groups so source order decides among equals.
    kept.sort((a, b) => a.score - b.score);
    stats.kept = videos();
    news.sort((a, b) => a.ageH - b.ageH);
    return { items: kept.map(k => k.it).concat(tail), news, stats };
  }

  function newSession() { return { ids: new Set(), channels: new Map(), poolIdx: 0, fresh: true }; }

  // Locate the home items array in a browse response / ytInitialData.
  function homeGrid(json) {
    const tabs = get(json, "contents.twoColumnBrowseResultsRenderer.tabs") || [];
    for (const t of tabs) {
      const grid = get(t, "tabRenderer.content.richGridRenderer");
      if (grid && Array.isArray(grid.contents)) return grid;
    }
    return null;
  }
  function continuationArrays(json) {
    const acts = [].concat(json.onResponseReceivedActions || [], json.onResponseReceivedCommands || []);
    return acts.map(a => a.appendContinuationItemsAction || a.reloadContinuationItemsCommand).filter(a => a && Array.isArray(a.continuationItems));
  }
  function continuationTokens(items) {
    return items.map(i => get(i, "continuationItemRenderer.continuationEndpoint.continuationCommand.token")).filter(Boolean);
  }

  g.YTH = { DEFAULTS, describe, filterItems, ageHours, newSession, homeGrid, continuationArrays, continuationTokens, get };
})(typeof window !== "undefined" ? window : globalThis);
