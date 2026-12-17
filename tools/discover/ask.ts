// What ranks the videos. An Ask takes a system prompt, a prompt and the JSON schema of the answer, and returns the parsed answer.
// Two exist: askClaudeApi here (an API key, works in the browser and on a server) and askClaudeCode in llm.ts (a signed-in
// Claude Code on the server). To add another, write a function of this type and offer it in server.ts and extension/sw.js.
export type Stats = { calls: number; costUsd: number; ms: number; inTok: number; outTok: number; thinkTok: number };
export type Ask = ((system: string, prompt: string, schema: object) => Promise<any>) & { stats: Stats };
export const newStats = (): Stats => ({ calls: 0, costUsd: 0, ms: 0, inTok: 0, outTok: 0, thinkTok: 0 });

export const API_MODEL = "claude-haiku-5-5";
const USD_PER_MTOK = { in: 0.1, out: 0.5 }; // prompts under 100K tokens; ours are about 10K

/** A short reason the popup can show: key, credit, limit, busy, refused, network, or other. */
export class AskError extends Error { constructor(public reason: string, message: string) { super(message); } }

/** Claude API with the user's own key. It streams because a browser kills a worker whose request stays silent for 30 seconds. */
export function askClaudeApi(key: string): Ask {
  const stats = newStats();
  const ask = async (system: string, prompt: string, schema: object) => {
    const t0 = performance.now();
    let r: Response;
    try {
      r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: AbortSignal.timeout(240_000),
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
        body: JSON.stringify({ model: API_MODEL, max_tokens: 32000, stream: true, system, messages: [{ role: "user", content: prompt }], output_config: { effort: "low", format: { type: "json_schema", schema } } }),
      });
    } catch (e) { throw new AskError("network", `Claude API: ${e}`); }
    if (!r.ok) {
      const e: any = (await r.json().catch(() => null))?.error ?? {};
      const reason = r.status === 401 || r.status === 403 ? "key" : /credit balance/i.test(e.message ?? "") || r.status === 402 ? "credit" : r.status === 429 ? "limit" : r.status >= 500 ? "busy" : "other";
      throw new AskError(reason, `Claude API ${r.status}: ${e.message ?? "no details"}`);
    }
    let text = "", stop = "", buf = "";
    const dec = new TextDecoder();
    const event = (line: string) => {
      if (!line.startsWith("data:")) return;
      const j = JSON.parse(line.slice(5));
      if (j.type === "message_start") stats.inTok += j.message?.usage?.input_tokens ?? 0;
      else if (j.type === "content_block_delta" && j.delta?.type === "text_delta") text += j.delta.text;
      else if (j.type === "message_delta") { stop = j.delta?.stop_reason ?? stop; stats.outTok += j.usage?.output_tokens ?? 0; }
      else if (j.type === "error") throw new AskError(j.error?.type === "overloaded_error" ? "busy" : "other", `Claude API: ${j.error?.message}`);
    };
    for (const reader = r.body!.getReader(); ;) {
      const { done, value } = await reader.read();
      buf += dec.decode(value, { stream: !done });
      const lines = buf.split("\n");
      buf = lines.pop()!;
      lines.forEach(event);
      if (done) break;
    }
    stats.calls++;
    stats.ms += performance.now() - t0;
    stats.costUsd = (stats.inTok * USD_PER_MTOK.in + stats.outTok * USD_PER_MTOK.out) / 1e6;
    if (stop === "refusal") throw new AskError("refused", "Claude declined the request");
    if (stop !== "end_turn") throw new AskError("other", `Claude stopped early (${stop || "connection closed"})`);
    return JSON.parse(text);
  };
  return Object.assign(ask, { stats });
}

/** Asks for nothing but the model's details, which costs nothing: "" when the key works, otherwise the reason. */
export async function checkKey(key: string): Promise<string> {
  try {
    const r = await fetch(`https://api.anthropic.com/v1/models/${API_MODEL}`, { signal: AbortSignal.timeout(15_000), headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" } });
    return r.ok ? "" : r.status === 401 || r.status === 403 ? "key" : r.status === 429 ? "limit" : "busy";
  } catch { return "network"; }
}
