# yt-home

A browser extension that stops the YouTube home page showing you the same videos over and over. It can also go and find new ones for you.

![The popup in its four themes: Album, Tapes, Track and Slides](docs/looks.png)

The videos in these pictures are made up.

## Why I built it

I loaded my YouTube home page nine times in two minutes. Out of 1,466 video slots I got 311 different videos. 84 of them were there on all nine loads, and around 30 per load were videos I'd already watched.

## What it does

The extension hides videos you've watched, along with Shorts, promo shelves and duplicates. If you've seen a video on three loads and never clicked it, it goes away for 14 days. No channel gets more than two cards, and the gaps are filled from your subscriptions. News channels get their own row.

There's also an optional part called Discover. A small server searches YouTube every four hours, based on what you watch, and picks 40 videos you haven't seen. They show up in a row on the home page and in the toolbar popup. If you dismiss a video or a channel, it won't suggest it again. Clicking one tells it to find more like that.

## Install

You need Chrome, Edge, Brave or another Chromium browser.

1. Download this repo, or run `git clone https://github.com/thewbuk/yt-home`.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click Load unpacked and choose the `extension` folder.
4. Open YouTube.

The home page part works now. Discover needs the server below.

## Set up Discover

Install [Bun](https://bun.sh) first. If you have the [Claude Code](https://claude.com/claude-code) CLI signed in, Claude works out your interests and ranks the picks. If you don't, Discover goes by your most-watched channels and a simple score.

You need at least 50 videos in your watch history.

### On your own computer

```sh
bun tools/discover/server.ts
```

Reload YouTube and the extension will find the server at `127.0.0.1:7777`. The first picks take a minute or two.

### On a Raspberry Pi or other Linux machine

This way it keeps running when your computer is off.

```sh
cp tools/discover/deploy.env.example tools/discover/deploy.env   # fill in your server
bash tools/discover/deploy.sh
```

The script copies the server over SSH, runs it as a systemd user service and sets up a token for the extension to use. Reload the extension in `chrome://extensions` afterwards. To have it start at boot without you logging in, run `loginctl enable-linger` on the server once.

### Settings

Copy `tools/discover/config.example.json` to `data/discover/config.json` to set your region and languages. You can also list interests there that you always want included.

## Change how the rows look

Click "Customise" next to News or Discover on the YouTube home page, or "Customise" in the toolbar popup. Each row has its own settings, and changes show up straight away.

![News and Discover rows with different styles and backgrounds](docs/rows.png)

You can pick one of five styles, use your own colour or picture as the background, and make the cards smaller or bigger. If you use your own colour, the text turns black or white so you can still read it. Pictures are stored in the extension and aren't uploaded anywhere.

### DeArrow

[DeArrow](https://dearrow.ajay.app) replaces clickbait titles and thumbnails with plainer ones from its community. yt-home uses it in both rows, and you can switch titles and thumbnails on or off for each row. To flip a single card, hover over it and click the dot next to the title.

You don't need the DeArrow extension for that. If you do have it, the popup also shows a switch that turns it on and off for the rest of YouTube. The browser asks for permission the first time. DeArrow doesn't let other extensions change its own settings, so for those there's a button that opens its settings page.

## Popup themes

Choose one from the Theme menu at the bottom of the popup. They differ in layout as well as colour.

| Theme | What you get |
|---|---|
| Album (default) | Two columns of pictures. |
| Tapes | A list with pictures. The label colour is the topic. |
| Track | A compact list with small pictures, so the most videos fit. The yellow line is the running time. |
| Slides | One big picture at a time. |

To add your own, write a `[data-theme="yours"]` block in `extension/themes.css`. Then add its name to `THEMES` in `popup.js` and an `<option>` in `popup.html`.

## Privacy

I don't run a server and there are no analytics, so nothing comes to me. This is where your data does go:

- Your Discover server, if you run one, gets your watch history, subscriptions, Watch Later and home feed as lists of videos and channels. Your cookies and login stay in the browser.
- YouTube gets signed-out searches from that server, based on what you watch.
- Anthropic gets titles and channel names from your history if you use Claude.
- [DeArrow](https://dearrow.ajay.app) gets the ids of videos in the News and Discover rows and the popup. If you turn DeArrow off for a row, it gets nothing from that row.

The extension talks to your server over plain HTTP with a token. Run it on a network you trust, and don't open the port to the internet.

## How it works

```
extension/
  main.js      runs in the page, filters YouTube's feed data before YouTube draws it
  filter.js    the rules (pure functions)
  dearrow.js   DeArrow titles and thumbnails for our own cards
  rows.js      styles, backgrounds and the customise panel for the two rows
  content.js   counts what you've seen, draws the News and Discover rows
  sw.js        the only part that talks to the server
  popup.*      the toolbar popup; themes.css holds the themes
tools/discover/
  server.ts    HTTP server, starts a search every 4 hours
  run.ts       one search: candidates, filter, score, rank, feed.json
  account.ts   stores the lists the extension sends
```

YouTube has no public API for the home page, so yt-home reads the same internal data the site does. It will break when YouTube changes that data.

## Contributing

Issues and pull requests are welcome.

If something broke, say what you see and paste any `[yt-home]` lines from the browser console. Check them for personal data first.

The news channel list in `filter.js` is mostly British, so channels from other countries would help. If you'd like a ranker other than Claude, `tools/discover/llm.ts` is the place to add it. New popup themes and row styles are welcome too, as long as they have their own layout and don't copy a real brand.

There's no build step. Edit a file, reload the extension, then reload YouTube.

To test the filter offline, run `copy(JSON.stringify(ytInitialData))` in the console on the YouTube home page and save the result as `data/cache/initial.json`. Then run `bun tools/test-filter.ts`. That file holds your own feed, and git ignores it.

## Credits and licence

[MIT](LICENSE).

[DeArrow](https://dearrow.ajay.app) by Ajay Ramachandran supplies the crowdsourced titles and thumbnails ([data licence](https://github.com/ajayyy/SponsorBlock/wiki/Database-and-API-License)). Some of the candidate videos come from [Tournesol](https://tournesol.app). The fonts are Gabarito, Saira, Fredoka and Jost, under the SIL Open Font License (see `extension/fonts`).

yt-home is not affiliated with YouTube or Google.
