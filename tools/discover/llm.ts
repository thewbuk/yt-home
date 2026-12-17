// Ranking with Claude Code: runs `claude -p` (haiku) with no tools, no MCP and no settings, from data/discover/llm so no
// project CLAUDE.md is picked up. It uses whatever account Claude Code is signed in to. About 1k tokens overhead per call.
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { AskError, newStats, type Ask } from "./ask";

const CWD = join(import.meta.dir, "..", "..", "data", "discover", "llm");
export const claudeCodeInstalled = () => !!Bun.which("claude");

export function askClaudeCode(): Ask {
  const stats = newStats();
  const ask = async (system: string, prompt: string) => {
    if (!claudeCodeInstalled()) throw new AskError("missing", "Claude Code is not installed (no claude on the PATH)");
    mkdirSync(CWD, { recursive: true });
    const t0 = performance.now();
    const { ANTHROPIC_API_KEY: _, ...env } = process.env; // with the key set, Claude Code would bill the key instead of its own login
    const proc = Bun.spawn([
      "claude", "-p", "--model", "haiku", "--effort", "low", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
      "--no-session-persistence", "--system-prompt", system, "--output-format", "json",
    ], { cwd: CWD, env, stdin: new Blob([prompt]), stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => proc.kill(), 240_000);
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    await proc.exited;
    clearTimeout(timer);
    stats.calls++;
    stats.ms += performance.now() - t0;
    let reply: any;
    try { reply = JSON.parse(out); } catch { throw new Error(`claude -p returned non-JSON (exit ${proc.exitCode}): ${(out || err).slice(0, 300)}`); }
    stats.costUsd += reply.total_cost_usd ?? 0;
    stats.inTok += (reply.usage?.input_tokens ?? 0) + (reply.usage?.cache_creation_input_tokens ?? 0) + (reply.usage?.cache_read_input_tokens ?? 0);
    stats.outTok += reply.usage?.output_tokens ?? 0;
    stats.thinkTok += reply.usage?.output_tokens_details?.thinking_tokens ?? 0;
    if (reply.is_error) throw new AskError(/log ?in|auth|credential|401/i.test(String(reply.result)) ? "login" : "other", `claude -p error: ${String(reply.result).slice(0, 300)}`);
    const text: string = reply.result ?? "";
    const m = text.match(/```(?:json)?\s*([\s\S]*?)```/) ?? [null, text];
    const body = m[1]!.trim();
    return JSON.parse(body.slice(body.search(/[\[{]/)));
  };
  return Object.assign(ask, { stats, label: "Claude Code" });
}
