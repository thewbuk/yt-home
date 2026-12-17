// What ranks the videos. An Ask takes a system prompt, a prompt and the JSON schema of the answer, and returns the parsed answer.
// Three exist: askClaudeApi and askOpenAI here (your own API key, in the browser or on a server) and askClaudeCode in llm.ts
// (a signed-in Claude Code on the server). To add another, write a function of this type, list it in KEYED if it takes a
// key, and offer it in server.ts (store.ts) and extension/sw.js.
export type Stats = { calls: number; costUsd: number; ms: number; inTok: number; outTok: number; thinkTok: number };
export type Ask = ((system: string, prompt: string, schema: object) => Promise<any>) & { stats: Stats; label: string };
export const newStats = (): Stats => ({ calls: 0, costUsd: 0, ms: 0, inTok: 0, outTok: 0, thinkTok: 0 });

/** Rankers that work with an API key: the model, its price per million tokens, and the server's environment variable. */
export const KEYED = {
  "claude-api": { label: "Claude", model: "claude-haiku-5-5", usd: { in: 0.1, out: 0.5 }, env: "ANTHROPIC_API_KEY" }, // prompts under 100K tokens
  openai: { label: "OpenAI", model: "gpt-5.4-mini", usd: { in: 0.75, out: 4.5 }, env: "OPENAI_API_KEY" },
} as const;
export type Keyed = keyof typeof KEYED;

/** A short reason the popup can show: key, credit, limit, busy, refused, network, login, missing, or other. */
export class AskError extends Error { constructor(public reason: string, message: string) { super(message); } }

const httpReason = (status: number, e: any) =>
  status === 401 || status === 403 ? "key" : status === 402 || /credit balance|insufficient_quota|billing/i.test(`${e?.message} ${e?.code} ${e?.type}`) ? "credit" : status === 429 ? "limit" : status >= 500 ? "busy" : "other";

/** Streams a server-sent-events reply, line by line. Streaming matters: a browser kills a worker whose request stays silent for 30 seconds. */
async function events(r: Response, on: (data: string) => void) {
  const dec = new TextDecoder();
  let buf = "";
  for (const reader = r.body!.getReader(); ;) {
    const { done, value } = await reader.read();
    buf += dec.decode(value, { stream: !done });
    const lines = buf.split("\n");
    buf = lines.pop()!;
    for (const l of lines) if (l.startsWith("data:") && l.slice(5).trim() !== "[DONE]") on(l.slice(5));
    if (done) break;
  }
}

function keyedAsk(which: Keyed, call: (system: string, prompt: string, schema: object, stats: Stats) => Promise<string>): Ask {
  const { label, usd } = KEYED[which], stats = newStats();
  const ask = async (system: string, prompt: string, schema: object) => {
    const t0 = performance.now();
    try {
      const text = await call(system, prompt, schema, stats).catch(async e => { // one more try when the service had a moment
        if (!(e instanceof AskError) || !["busy", "network"].includes(e.reason)) throw e;
        await new Promise(r => setTimeout(r, 3000));
        return call(system, prompt, schema, stats);
      });
      return JSON.parse(text);
    } finally {
      stats.calls++;
      stats.ms += performance.now() - t0;
      stats.costUsd = (stats.inTok * usd.in + stats.outTok * usd.out) / 1e6;
    }
  };
  return Object.assign(ask, { stats, label });
}
async function post(label: string, url: string, headers: Record<string, string>, body: object) {
  let r: Response;
  try { r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(240_000), headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }); }
  catch (e) { throw new AskError("network", `${label}: ${e}`); }
  if (!r.ok) {
    const e: any = (await r.json().catch(() => null))?.error ?? {};
    throw new AskError(httpReason(r.status, e), `${label} ${r.status}: ${e.message ?? "no details"}`);
  }
  return r;
}

/** Claude API (Messages), with structured output. */
export const askClaudeApi = (key: string): Ask => keyedAsk("claude-api", async (system, prompt, schema, stats) => {
  const r = await post("Claude API", "https://api.anthropic.com/v1/messages", { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    { model: KEYED["claude-api"].model, max_tokens: 32000, stream: true, system, messages: [{ role: "user", content: prompt }], output_config: { effort: "low", format: { type: "json_schema", schema } } });
  let text = "", stop = "";
  await events(r, data => {
    const j = JSON.parse(data);
    if (j.type === "message_start") stats.inTok += j.message?.usage?.input_tokens ?? 0;
    else if (j.type === "content_block_delta" && j.delta?.type === "text_delta") text += j.delta.text;
    else if (j.type === "message_delta") { stop = j.delta?.stop_reason ?? stop; stats.outTok += j.usage?.output_tokens ?? 0; }
    else if (j.type === "error") throw new AskError(j.error?.type === "overloaded_error" ? "busy" : "other", `Claude API: ${j.error?.message}`);
  });
  if (stop === "refusal") throw new AskError("refused", "Claude declined the request");
  if (stop !== "end_turn") throw new AskError("other", `Claude stopped early (${stop || "connection closed"})`);
  return text;
});

/** OpenAI (Chat Completions), with a strict JSON schema. */
export const askOpenAI = (key: string): Ask => keyedAsk("openai", async (system, prompt, schema, stats) => {
  const r = await post("OpenAI", "https://api.openai.com/v1/chat/completions", { authorization: `Bearer ${key}` },
    { model: KEYED.openai.model, stream: true, stream_options: { include_usage: true }, reasoning_effort: "low", max_completion_tokens: 32000,
      messages: [{ role: "system", content: system }, { role: "user", content: prompt }], response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } } });
  let text = "", stop = "", refusal = "";
  await events(r, data => {
    const j = JSON.parse(data), c = j.choices?.[0];
    if (j.error) throw new AskError("other", `OpenAI: ${j.error.message}`);
    if (c?.delta?.content) text += c.delta.content;
    if (c?.delta?.refusal) refusal += c.delta.refusal;
    if (c?.finish_reason) stop = c.finish_reason;
    if (j.usage) { stats.inTok += j.usage.prompt_tokens ?? 0; stats.outTok += j.usage.completion_tokens ?? 0; stats.thinkTok += j.usage.completion_tokens_details?.reasoning_tokens ?? 0; }
  });
  if (refusal || stop === "content_filter") throw new AskError("refused", `OpenAI declined the request${refusal ? `: ${refusal.slice(0, 120)}` : ""}`);
  if (stop !== "stop") throw new AskError("other", `OpenAI stopped early (${stop || "connection closed"})`);
  return text;
});

export const askWithKey = (which: Keyed, key: string) => which === "openai" ? askOpenAI(key) : askClaudeApi(key);

/** Asks only for the model's details, which costs nothing: "" when the key works, otherwise the reason. */
export async function checkKey(which: Keyed, key: string): Promise<string> {
  const { model } = KEYED[which];
  const [url, headers] = which === "openai"
    ? [`https://api.openai.com/v1/models/${model}`, { authorization: `Bearer ${key}` }]
    : [`https://api.anthropic.com/v1/models/${model}`, { "x-api-key": key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }];
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000), headers });
    return r.ok ? "" : r.status === 404 ? "model" : httpReason(r.status, (await r.json().catch(() => null))?.error);
  } catch { return "network"; }
}
