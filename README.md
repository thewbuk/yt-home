# yt-home

A browser extension that stops the YouTube home page showing you the same videos over and over. It can also go and find new ones for you.

![The popup in its four themes: Album, Tapes, Track and Slides](docs/looks.png)

The videos in these pictures are made up.

## Why I built it

I loaded my YouTube home page nine times in two minutes. Out of 1,466 video slots I got 311 different videos. 84 of them were there on all nine loads, and around 30 per load were videos I'd already watched.

## What it does

The extension hides videos you've watched, along with Shorts, promo shelves and duplicates. If you've seen a video on three loads and never clicked it, it goes away for 14 days. No channel gets more than two cards, and the gaps are filled from your subscriptions. News channels get their own row.

There's also a part called Discover. Every four hours it searches YouTube based on what you watch and picks 40 videos you haven't seen. They show up in a row on the home page and in the toolbar popup. If you dismiss a video or a channel, it won't suggest it again. Clicking one tells it to find more like that.

## Install

You need Chrome, Edge, Brave or another Chromium browser.

1. Download this repo, or run `git clone https://github.com/thewbuk/yt-home`.
2. Open `chrome://extensions` and turn on Developer mode.
3. Click Load unpacked and choose the `extension` folder.
4. Open YouTube.

Everything works from here. Discover reads your watch history and makes its first picks within a few minutes, as long as you're signed in, YouTube stays open and your history has at least 50 videos.

## Set up Discover

Click the yt-home button in the toolbar, then Customise, then Setup. You choose two things there: where Discover runs and what picks the videos.

![The Setup page with Discover in the browser, on this computer and on another machine](docs/setup.png)

| Where it runs | Good for | What you need |
|---|---|---|
| In this browser (default) | Trying it out, or using one browser | Nothing. It searches while YouTube is open. |
| On this computer | Fresh picks waiting when you open YouTube, or using Claude Code | [Bun](https://bun.sh) |
| On another machine | A Raspberry Pi or a server that's always on | Bun and SSH on that machine |

| What picks the videos | Cost | Works in |
|---|---|---|
| A score. It compares each video with the channels you watch most. | Free | All three |
| Claude Code. Claude works out your interests and ranks the videos, using the [Claude Code](https://claude.com/claude-code) login on that machine. | Part of your Claude plan | This computer, another machine |
| Claude API. The same, with your own [API key](https://platform.claude.com/settings/keys). It uses Claude Haiku. | About one US cent per search | All three |
| OpenAI. The same with an [OpenAI key](https://platform.openai.com/api-keys). It uses gpt-5.4-mini. | About two US cents per search | All three |

If the AI can't answer, the score takes over and the popup says why.

### On this computer

Run this in the yt-home folder, then choose "On this computer" in Setup.

```sh
bun tools/discover/autostart.ts
```

It starts the server now and at every login, and restarts it if it crashes. To undo that, add `off` to the end. I've tested it on Windows and Linux. It has macOS support too, but nobody has tried it yet.

To use an API key, put `ANTHROPIC_API_KEY=your-key` or `OPENAI_API_KEY=your-key` in a file called `.env` in the yt-home folder and run the command again.

### On another machine

You need a Linux machine you can reach over SSH, with Bun installed on it. Run this on your own computer. On Windows, use Git Bash.

```sh
cp tools/discover/deploy.env.example tools/discover/deploy.env   # fill in your server
bash tools/discover/deploy.sh
```

The script copies the server over, runs it as a systemd user service and makes a token for it. Reload the extension in `chrome://extensions` and it connects by itself. To have the server start at boot without you logging in, run `loginctl enable-linger` on it once.

To connect a second browser, type the address and token into Setup. The token is in `~/.config/yt-home.env` on the server, and API keys go in the same file.

### Server settings

On a server, copy `tools/discover/config.example.json` to `data/discover/config.json` to set your region and languages. You can also list interests there that you always want included. In the browser, Discover uses your browser's region and languages.

## Choose the news channels and topics

In the popup, Customise opens on the News tab. At the top of that tab is **News channels**: the channels whose videos go in the News row. Remove the ones you don't want, or add any channel by name. As you type, it suggests the channels you subscribe to. Changes show the next time the home page loads.

The Discover tab has **Topics**: what Discover looks for, and how much of each search goes to it. Remove a topic and Discover stops looking for it, even when it learns your interests again the next week. Add your own and it gets three searches every time, so you'll see it in the row. Removed topics stay listed underneath, so you can bring them back.

Both lists keep your changes apart from the defaults, so new built-in news channels still reach you.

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

- Discover keeps your watch history, subscriptions, Watch Later and home feed as lists of videos and channels. They stay in the extension if it runs in this browser, and go to your server if you run one. Your cookies and login never leave the browser.
- YouTube gets signed-out searches based on what you watch, from your YouTube tab or your server.
- [Tournesol](https://tournesol.app) is asked for its current recommendations. It isn't told anything about you.
- Anthropic or OpenAI gets titles and channel names from your history if you choose one of them to pick the videos. With "A score" neither gets anything.
- [DeArrow](https://dearrow.ajay.app) gets the ids of videos in the News and Discover rows and the popup. If you turn DeArrow off for a row, it gets nothing from that row.

An API key you enter in Setup is stored in the extension, where the scripts on YouTube's page can't read it. It isn't encrypted, so anyone who can open your browser profile could find it.

The extension talks to a server over plain HTTP with a token. Run it on a network you trust, and don't open the port to the internet.

## How it works

```
extension/
  main.js      runs in the page, filters YouTube's feed data before YouTube draws it
  filter.js    the rules (pure functions)
  dearrow.js   DeArrow titles and thumbnails for our own cards
  rows.js      styles, backgrounds and the customise panel for the two rows
  content.js   counts what you've seen, draws the News and Discover rows
  sw.js        gets the picks from wherever Discover runs
  local.js     Discover in the browser
  engine.js    the search itself, built from tools/discover
  popup.*      the toolbar popup; setup.js is the Setup page, lists.js the News channels
               and Topics pages, themes.css the themes
tools/discover/
  engine.ts    one search: candidates, filter, score, rank
  ask.ts       Claude API and OpenAI; llm.ts does the same with Claude Code
  server.ts    HTTP server, runs a search every 4 hours
  build.ts     turns engine.ts into extension/engine.js
```

YouTube has no public API for the home page, so yt-home reads the same internal data the site does. It will break when YouTube changes that data.

## Contributing

Issues and pull requests are welcome.

If something broke, say what you see and paste any `[yt-home]` lines from the browser console. Check them for personal data first.

The built-in news channel list in `filter.js` is mostly British. Anyone can change theirs in the popup, but channels from other countries would make a better default. To add another AI that picks the videos, start in `tools/discover/ask.ts`. New popup themes and row styles are welcome too, as long as they have their own layout and don't copy a real brand.

Most of it has no build step. Edit a file, reload the extension, then reload YouTube. The exception is the search: after changing a file in `tools/discover`, run `bun tools/discover/build.ts` to update `extension/engine.js`.

To test the filter offline, run `copy(JSON.stringify(ytInitialData))` in the console on the YouTube home page and save the result as `data/cache/initial.json`. Then run `bun tools/test-filter.ts`. That file holds your own feed, and git ignores it.

## Credits and licence

[MIT](LICENSE).

[DeArrow](https://dearrow.ajay.app) by Ajay Ramachandran supplies the crowdsourced titles and thumbnails ([data licence](https://github.com/ajayyy/SponsorBlock/wiki/Database-and-API-License)). Some of the candidate videos come from [Tournesol](https://tournesol.app). The fonts are Gabarito, Saira, Fredoka and Jost, under the SIL Open Font License (see `extension/fonts`).

yt-home is not affiliated with YouTube or Google.
