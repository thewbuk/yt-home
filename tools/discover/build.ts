// Builds extension/engine.js. Run it after changing engine.ts or anything it imports:
//   bun tools/discover/build.ts            write the file
//   bun tools/discover/build.ts --check    fail if the committed file is out of date
import { join } from "node:path";
const OUT = join(import.meta.dir, "..", "..", "extension", "engine.js");
const r = await Bun.build({ entrypoints: [join(import.meta.dir, "browser.ts")], target: "browser", format: "iife" });
if (!r.success) { console.error(...r.logs); process.exit(1); }
const code = ("// Built from tools/discover/*.ts by tools/discover/build.ts. Edit those files, not this one.\n" + await r.outputs[0].text()).replaceAll("\r\n", "\n");
if (process.argv.includes("--check")) {
  const same = (await Bun.file(OUT).text().catch(() => "")).replaceAll("\r\n", "\n") === code;
  console.log(same ? "engine.js is up to date" : "engine.js is out of date: run bun tools/discover/build.ts");
  process.exit(same ? 0 : 1);
}
await Bun.write(OUT, code);
console.log(`extension/engine.js, ${(code.length / 1024).toFixed(0)} KB`);
