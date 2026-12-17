#!/usr/bin/env bash
# Deploys the discovery server to an always-on Linux box on your network, e.g. a Raspberry Pi (~/yt-home, systemd
# user service yt-home.service; needs bun, and the claude CLI if you want AI ranking), and writes
# extension/server.local.js, the gitignored file that tells the extension where it is and which token to send.
# Settings: tools/discover/deploy.env (copy deploy.env.example).  Windows: run it from Git Bash.
#   bash tools/discover/deploy.sh [--with-data]     (--with-data: first move only, copies an existing feed + memory)
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f tools/discover/deploy.env ] || { echo "copy tools/discover/deploy.env.example to deploy.env and fill it in" >&2; exit 1; }
. tools/discover/deploy.env
PI="$SSH_HOST"; ADDR="$SERVER_ADDR"; NAME="${SERVER_NAME:-the server}"; PORT=7777   # the port is fixed in the extension's manifest
ssh $PI 'mkdir -p ~/yt-home/tools ~/yt-home/data/discover ~/.config/systemd/user'
tar cf - --exclude=deploy.env tools/discover | ssh $PI 'tar xf - -C ~/yt-home'
if [ "${1:-}" = "--with-data" ]; then
  ssh $PI 'test ! -e ~/yt-home/data/discover/state.json' || { echo "the server already has data; not overwriting it" >&2; exit 1; }
  (cd data/discover && tar cf - feed.json profile.json state.json events.jsonl) | ssh $PI 'tar xf - -C ~/yt-home/data/discover'
fi
ssh $PI "umask 077; test -f ~/.config/yt-home.env || printf 'YTH_HOST=$ADDR\nYTH_PORT=$PORT\nYTH_TOKEN=%s\n' \$(openssl rand -hex 24) > ~/.config/yt-home.env
cp ~/yt-home/tools/discover/yt-home.service ~/.config/systemd/user/ && systemctl --user daemon-reload && systemctl --user enable yt-home.service && systemctl --user restart yt-home.service"
ssh $PI "sed -n 's/^YTH_TOKEN=//p' ~/.config/yt-home.env" | tr -d '\r\n' | { read -r T || true; printf 'self.YTH_SERVER = { url: "http://%s:%s", token: "%s", name: "%s" };\n' $ADDR $PORT "$T" "$NAME" > extension/server.local.js; }
if [ -f data/discover/config.json ]; then ssh $PI 'cat > ~/yt-home/data/discover/config.json' < data/discover/config.json; fi
sleep 2; ssh $PI 'systemctl --user is-active yt-home.service; tail -2 ~/yt-home/data/discover/server.log'
