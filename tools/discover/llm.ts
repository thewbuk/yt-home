// Headless Claude (haiku) helper. Runs `claude -p` with no tools, no MCP, no settings,
// from data/discover/llm so no project CLAUDE.md is picked up. ~1k tokens overhead per call.
import { join } from "node:path";
import { mkdirSync } from "node:fs";

const CWD = join(import.meta.dir, "..", "..", "data", "discover", "llm");
export const llmStats = { calls: 0, costUsd: 0, ms: 0, inTok: 0, outTok: 0, thinkTok: 0 };

export async function askJson<T = any>(system: string, prompt: string, opts: { model?: string; timeoutMs?: number; effort?: string } = {}): Promise<T> {
  mkdirSync(CWD, { recursive: true });
  const t0 = performance.now();
  const proc = Bun.spawn([
    "claude", "-p", "--model", opts.model ?? "haiku", "--effort", opts.effort ?? "low", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    "--no-session-persistence", "--system-prompt", system, "--output-format", "json",
  ], { cwd: CWD, stdin: new Blob([prompt]), stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => proc.kill(), opts.timeoutMs ?? 240_000);
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  await proc.exited;
  clearTimeout(timer);
  llmStats.calls++;
  llmStats.ms += performance.now() - t0;
  let env: any;
  try { env = JSON.parse(out); } catch { throw new Error(`claude -p returned non-JSON (exit ${proc.exitCode}): ${(out || err).slice(0, 300)}`); }
  llmStats.costUsd += env.total_cost_usd ?? 0;
  llmStats.inTok += (env.usage?.input_tokens ?? 0) + (env.usage?.cache_creation_input_tokens ?? 0) + (env.usage?.cache_read_input_tokens ?? 0);
  llmStats.outTok += env.usage?.output_tokens ?? 0;
  llmStats.thinkTok += env.usage?.output_tokens_details?.thinking_tokens ?? 0;
  if (env.is_error) throw new Error(`claude -p error: ${String(env.result).slice(0, 300)}`);
  const text: string = env.result ?? "";
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/) ?? [null, text];
  const body = m[1]!.trim();
  const start = body.search(/[\[{]/);
  return JSON.parse(body.slice(start));
}
