// Personal settings for the discovery server: data/discover/config.json (gitignored). Every field is optional;
// see config.example.json.
import { readFileSync } from "node:fs";
import { join } from "node:path";
export type Seed = { name: string; description: string; queries: string[]; keywords: string[]; exampleChannels?: string[] };
export type Config = { region: string; languages: string[]; gamingCap: number; seeds: Seed[] };
const DEFAULTS: Config = { region: "US", languages: ["English"], gamingCap: 4, seeds: [] };
let file: Partial<Config> = {};
try { file = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "data", "discover", "config.json"), "utf8")); }
catch (e: any) { if (e?.code !== "ENOENT") throw new Error(`data/discover/config.json: ${e.message}`); }
export const config: Config = { ...DEFAULTS, ...file };
