// One discovery run on this machine:
//   bun tools/discover/run.ts [--quick] [--reprofile] [--no-llm] [--dry]
// The work is in engine.ts; this file gives it the files in data/discover. server.ts runs it every few hours.
import { writeFileSync } from "node:fs";
import { discover, Abort, type State } from "./engine";
import { file, loadConfig, makeAsk, ranker, readAccount, readEvents, readJson, readTopics, writeJson } from "./store";

const args = new Set(process.argv.slice(2));
loadConfig();
try {
  const { feed, runInfo } = await discover({
    account: readAccount(), events: readEvents(), state: readJson<State>("state.json", {} as State), profile: readJson("profile.json", null),
    topics: readTopics(),
    ask: args.has("--no-llm") ? null : makeAsk(ranker()),
    log: (...a) => console.log(...a),
    save(what, value) {
      if (args.has("--dry")) { if (what === "state") return; if (what === "feed") return writeFileSync(file("feed.dry.json"), JSON.stringify(value, null, 2)); }
      writeJson(what + ".json", value, what === "state" ? undefined : what === "candidates" ? 1 : 2);
    },
  }, { quick: args.has("--quick"), reprofile: args.has("--reprofile") });
  console.log("\n=== discover summary ===\n" + JSON.stringify(runInfo, null, 1) + "\n\nTop picks:");
  for (const it of feed.items.slice(0, 15)) console.log(`- ${it.title} | ${it.channel} (${it.known}) ${it.duration}, ${it.age} [${it.interest}]\n    why: ${it.why}`);
} catch (e) {
  if (!(e instanceof Abort)) throw e;
  console.log("abort:", e.message);
  process.exit(e.code);
}
