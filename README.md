# yt-home

A browser extension that fixes the YouTube home page: no repeats, nothing you've already watched, no Shorts, and new videos worth finding.

![The popup in its four looks: Tapes, Track, Album and Slides](docs/looks.png)

*Demo data. The videos and channels in the picture are made up.*

## Why

I loaded my signed-in YouTube home page nine times in two minutes. It showed 1,466 video slots but only 311 different videos. 84 of them came back on every single load, and about 30 per load were videos I had already watched. Refreshing mostly reshuffles the same pool.

## What it does

**On the home page** (works on its own, nothing to run)

- Removes watched videos, Shorts, promo shelves and duplicate cards.
- Hides a video for 14 days once you've seen it on three loads without clicking.
- Shows at most two cards per channel, and fills the gaps from your subscriptions.
- Moves news channels into their own row.

**Discover** (optional, needs a small server)

- Every four hours it searches YouTube for videos you haven't seen, based on what you watch, and picks 40.
- They appear in a Discover row on the home page and in the toolbar popup.
- Dismissed videos and channels never come back. Clicks teach it what you like.

## Install

You need a Chromium browser (Chrome, Edge, Brave, Helium...).

1. Download this repo, or `git clone https://github.com/thewbuk/yt-home`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Open YouTube.

That's all you need for the home page. For Discover, keep going.

## Discover: run the server

You need [Bun](https://bun.sh). With the [Claude Code](https://claude.com/claude-code) CLI signed in, Claude names your interests and ranks the picks. Without it, Discover uses your most-watched channels and a plain score.

**On the same computer**

```sh
bun tools/discover/server.ts
```

Reload YouTube. The extension finds the server at `127.0.0.1:7777` by itself. The first picks take a minute or two. It needs at least 50 videos in your watch history to go on.

**On a Raspberry Pi or any Linux box on your network** (so it runs all the time)

```sh
cp tools/discover/deploy.env.example tools/discover/deploy.env   # fill in your server
bash tools/discover/deploy.sh
```

This copies the server over SSH, starts it as a systemd user service and creates a token so nothing else on your network can read it. Then reload the extension in `chrome://extensions`. If it should start at boot without you logging in, run `loginctl enable-linger` on the server once.

**Settings** (optional): copy `tools/discover/config.example.json` to `data/discover/config.json` for your region, your languages and interests you always want in the mix.

## Looks

Switch at the bottom of the popup. Each look changes the layout as well as the colours.

| Look | Good for |
|---|---|
| **Tapes** | Titles and pictures together. Label colour is the topic. |
| **Track** | Seeing the most at once. The yellow line is the running time. |
| **Album** | Choosing by picture. |
| **Slides** | One video at a time. |

To add your own, write a `[data-theme="yours"]` block in `extension/themes.css`, then add its name to `THEMES` in `popup.js` and a button in `popup.html`.

## Privacy

- There is no account, no analytics and no server of mine. Everything runs on your machines.
- If you run the Discover server, the extension sends it your watch history, subscriptions, Watch Later and home feed as lists of videos and channels. Your cookies and login never leave the browser.
- The server makes signed-out YouTube searches based on what you watch. With Claude enabled, titles and channel names from your history go to Anthropic.
- Video ids from the News and Discover rows go to the [DeArrow](https://dearrow.ajay.app) API, to get better titles and thumbnails.
- Traffic to a server on your network is plain HTTP with a token. Keep it on a network you trust and don't open the port to the internet.

## How it works

```
extension/
  main.js      runs in the page, filters YouTube's feed data before YouTube draws it
  filter.js    the rules (pure functions)
  content.js   counts what you've seen, draws the News and Discover rows
  sw.js        the only part that talks to the server
  popup.*      the toolbar popup; themes.css holds the looks
tools/discover/
  server.ts    HTTP server and 4-hour schedule
  run.ts       one search: candidates, filter, score, rank, feed.json
  account.ts   stores the lists the extension sends
```

YouTube has no public API for any of this, so yt-home reads the same internal data the site uses. When YouTube changes it, things break.

## Contributing

Issues and pull requests are welcome. Useful places to start:

- **It broke:** YouTube changed something. Say what you see and paste any `[yt-home]` lines from the console. Check them for personal data first.
- **A new look:** see above. Give it its own layout and idea, and don't copy a real brand.
- **News channels:** the list in `filter.js` leans British. Additions for other countries would help.
- **Other rankers:** `tools/discover/llm.ts` is the only file that knows about Claude.

There is no build step. Edit, reload the extension, reload YouTube. To try filter rules offline, save the output of `copy(JSON.stringify(ytInitialData))` from the YouTube home console as `data/cache/initial.json` (gitignored, it contains your feed), then run `bun tools/test-filter.ts`.

## Credits and licence

[MIT](LICENSE). Crowdsourced titles and thumbnails come from [DeArrow](https://dearrow.ajay.app) by Ajay Ramachandran ([data licence](https://github.com/ajayyy/SponsorBlock/wiki/Database-and-API-License)), and some candidates from [Tournesol](https://tournesol.app). The fonts Gabarito, Saira, Fredoka and Jost are under the SIL Open Font License; see `extension/fonts`.

Not affiliated with YouTube or Google.
