// The server's files, all in data/discover (gitignored).
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeAccount, type Account } from "./account";
import { askWithKey, KEYED, type Ask, type Keyed } from "./ask";
import { askClaudeCode, claudeCodeInstalled } from "./llm";
import { setConfig } from "./config";
import type { Ev } from "./events";
import type { Topics } from "./profile";

export const ROOT = join(import.meta.dir, "..", "..");
export const DIR = join(ROOT, "data", "discover");
mkdirSync(DIR, { recursive: true });
export const file = (name: string) => join(DIR, name);
export const readJson = <T>(name: string, fallback: T): T => { try { return JSON.parse(readFileSync(file(name), "utf8")); } catch { return fallback; } };
export function writeJson(name: string, value: any, indent?: number) { // whole or not at all: the server may read it meanwhile
  writeFileSync(file(name + ".tmp"), JSON.stringify(value, null, indent));
  renameSync(file(name + ".tmp"), file(name));
}
export const ageH = (name: string) => { try { return (Date.now() - statSync(file(name)).mtimeMs) / 3600e3; } catch { return Infinity; } };

export function loadConfig() {
  if (!existsSync(file("config.json"))) return;
  try { setConfig(JSON.parse(readFileSync(file("config.json"), "utf8"))); } catch (e: any) { throw new Error(`data/discover/config.json: ${e.message}`); }
}

export function readAccount(): Account | null {
  const a = readJson<Account | null>("account.json", null);
  return Array.isArray(a?.history) && a.history.length ? a : null;
}
export function saveAccount(body: any) {
  const { next, result } = mergeAccount(body, readAccount());
  if (next) writeJson("account.json", next);
  return result;
}

export function readEvents(): Ev[] {
  if (!existsSync(file("events.jsonl"))) return [];
  return readFileSync(file("events.jsonl"), "utf8").split("\n").filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
export const addEvents = (list: Ev[]) => { if (list.length) appendFileSync(file("events.jsonl"), list.map(e => JSON.stringify(e)).join("\n") + "\n"); };

// ---------- who picks the videos ----------
// Chosen in the popup and kept in settings.json. Until then: Claude Code if it is installed, else the score. An API key
// (Claude or OpenAI) is never used unasked, because it costs money.
export type Ranker = "claude-code" | Keyed | "none";
export const available = () => ({ "claude-code": claudeCodeInstalled(), "claude-api": !!process.env.ANTHROPIC_API_KEY, openai: !!process.env.OPENAI_API_KEY, none: true });
export function ranker(): Ranker {
  const can = available(), want = readJson<{ ranker?: Ranker }>("settings.json", {}).ranker;
  return want && want in can ? want : can["claude-code"] ? "claude-code" : "none";
}
export const setRanker = (r: Ranker) => writeJson("settings.json", { ...readJson("settings.json", {}), ranker: r });
export const readTopics = (): Topics => ({ removed: [], added: [], ...readJson<{ topics?: Topics }>("settings.json", {}).topics });
export const writeTopics = (t: Topics) => writeJson("settings.json", { ...readJson("settings.json", {}), topics: { removed: t.removed, added: t.added } });
export const makeAsk = (r: Ranker): Ask | null => r === "claude-code" ? askClaudeCode() : r in KEYED ? askWithKey(r as Keyed, process.env[KEYED[r as Keyed].env] ?? "") : null;
