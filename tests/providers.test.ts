import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as z from "zod";
import { AiError, chatJson, defaultProvider, listModels, resolveModel } from "@/lib/ai/llm";
import { maskKey, reasoningFields } from "@/lib/ai/providers";
import { runTask } from "@/lib/ai/tasks";

const schema = z.object({ answer: z.string() });
const ENV_KEYS = ["SARVAM_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "AI_PROVIDER", "GROQ_MODEL", "OPENROUTER_MODEL", "GROQ_BASE_URL", "OPENROUTER_BASE_URL"];
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

type Call = { url: string; headers: Record<string, string>; body: Record<string, unknown> };
function mock(responses: (Response | (() => Response))[]) {
  const calls: Call[] = [];
  let i = 0;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : {} });
    const r = responses[Math.min(i++, responses.length - 1)];
    return typeof r === "function" ? r() : r.clone();
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}
const ok = (content: unknown, usage: Record<string, unknown> = { prompt_tokens: 100, completion_tokens: 50 }) =>
  new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) } }], usage }), { status: 200 });
const err = (status: number, message: string) => new Response(JSON.stringify({ error: { message } }), { status });
const msgs = [{ role: "user" as const, content: "Return JSON" }];

describe("provider selection", () => {
  it("defaults to AI_PROVIDER, else the first provider with a server key, else Sarvam", () => {
    expect(defaultProvider()).toBe("sarvam");
    process.env.OPENROUTER_API_KEY = "sk-or-x";
    expect(defaultProvider()).toBe("openrouter");
    process.env.AI_PROVIDER = "groq";
    expect(defaultProvider()).toBe("groq");
  });

  it("accepts any well-formed model id for Groq/OpenRouter but only listed ids for Sarvam", () => {
    expect(resolveModel("generate", "meta-models/muse-spark-open", "groq")).toBe("meta-models/muse-spark-open");
    expect(resolveModel("generate", "bad model; rm -rf", "groq")).toBe("openai/gpt-oss-120b");
    process.env.OPENROUTER_MODEL = "openrouter/auto";
    expect(resolveModel("evaluate", undefined, "openrouter")).toBe("openrouter/auto");
    expect(resolveModel("generate", "openai/gpt-oss-120b", "sarvam")).toBe("glm5.3-flash");
  });

  it("maps reasoning effort per provider/model", () => {
    expect(reasoningFields("groq", "openai/gpt-oss-20b", "high")).toEqual({ reasoning_effort: "high" });
    expect(reasoningFields("groq", "qwen/qwen3.8-27b", "low")).toEqual({ reasoning_effort: "low", reasoning_format: "hidden" });
    expect(reasoningFields("groq", "some-other-model", "low")).toEqual({});
    expect(reasoningFields("openrouter", "anything", "medium")).toEqual({ reasoning: { effort: "medium", exclude: true } });
    expect(reasoningFields("sarvam", "glm5.3-flash", "medium")).toEqual({ reasoning_effort: "low" }); // medium unsupported → first allowed
  });

  it("masks stored keys", () => {
    expect(maskKey("gsk_1234567890abcd")).toBe("gsk_••••abcd");
    expect(maskKey("short")).toBe("••••");
  });
});

describe("chatJson across providers", () => {
  it("Groq: bearer auth, max_completion_tokens, user key overrides server key", async () => {
    process.env.GROQ_API_KEY = "server-key";
    const m = mock([ok({ answer: "hi" })]);
    const r = await chatJson({ task: "generate", provider: "groq", apiKey: "user-key", model: "openai/gpt-oss-120b", messages: msgs, schema, fetchImpl: m.fetchImpl, baseDelayScale: 0 });
    expect(r.data.answer).toBe("hi");
    expect(m.calls[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(m.calls[0].headers.authorization).toBe("Bearer user-key");
    expect(m.calls[0].headers["api-subscription-key"]).toBeUndefined();
    expect(m.calls[0].body).toMatchObject({ model: "openai/gpt-oss-120b", reasoning_effort: "medium", max_completion_tokens: 14000 });
    expect(m.calls[0].body.max_tokens).toBeUndefined();
    expect(r.usage).toMatchObject({ provider: "groq", costInr: 0, costUsd: 0 });
  });

  it("OpenRouter: reasoning object and reported cost captured in USD", async () => {
    const m = mock([ok({ answer: "x" }, { prompt_tokens: 10, completion_tokens: 5, cost: 0.0012 })]);
    const r = await chatJson({ task: "evaluate", provider: "openrouter", apiKey: "sk-or-user", messages: msgs, schema, fetchImpl: m.fetchImpl, baseDelayScale: 0 });
    expect(m.calls[0].url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(m.calls[0].body).toMatchObject({ reasoning: { effort: "medium", exclude: true }, max_tokens: 9000 });
    expect(r.usage.costUsd).toBeCloseTo(0.0012);
    expect(r.usage.costInr).toBe(0);
  });

  it("steps down json_schema → json_object → prompt-only when a model rejects response_format", async () => {
    const m = mock([err(400, "response_format json_schema is not supported for this model"), err(400, "json mode not supported"), ok({ answer: "y" })]);
    const r = await chatJson({ task: "generate", provider: "groq", apiKey: "k", model: "custom/model", messages: msgs, schema, fetchImpl: m.fetchImpl, baseDelayScale: 0 });
    expect(r.data.answer).toBe("y");
    expect((m.calls[0].body.response_format as { type: string }).type).toBe("json_schema");
    expect((m.calls[1].body.response_format as { type: string }).type).toBe("json_object");
    expect(m.calls[2].body.response_format).toBeUndefined();
  });

  it("explains a missing key and a rejected key without leaking it", async () => {
    await expect(chatJson({ task: "map", provider: "openrouter", messages: msgs, schema })).rejects.toMatchObject({ code: "missing_api_key", retryable: false });
    await expect(chatJson({ task: "map", provider: "openrouter", messages: msgs, schema })).rejects.toThrow(/Settings/);
    const m = mock([err(401, "invalid api key")]);
    const e = (await chatJson({ task: "map", provider: "groq", apiKey: "gsk_secret_value", messages: msgs, schema, fetchImpl: m.fetchImpl }).catch((x) => x)) as AiError;
    expect(e).toBeInstanceOf(AiError);
    expect(e.retryable).toBe(false);
    expect(e.message).toMatch(/check the API key/);
    expect(e.message).not.toContain("gsk_secret_value");
  });

  it("runTask forwards the per-request key and provider", async () => {
    const m = mock([ok({ summary: "s", strengths: [], weaknesses: [], calibrationNotes: "", coverageNotes: "" })]);
    await runTask("analyze", { subject: "Law", facts: "x" }, { opts: { provider: "openrouter" }, apiKey: "sk-or-abc", fetchImpl: m.fetchImpl });
    expect(m.calls[0].url).toContain("openrouter.ai");
    expect(m.calls[0].headers.authorization).toBe("Bearer sk-or-abc");
  });

  it("listModels returns sorted ids and rejects bad keys", async () => {
    const good = mock([new Response(JSON.stringify({ data: [{ id: "b/model" }, { id: "a/model" }, { id: "bad id!" }] }), { status: 200 })]);
    expect(await listModels("groq", "k", good.fetchImpl)).toEqual(["a/model", "b/model"]);
    const bad = mock([err(401, "Invalid API Key")]);
    await expect(listModels("groq", "k", bad.fetchImpl)).rejects.toThrow(/rejected the key/);
  });
});

describe("API keys never leave the browser in backups", () => {
  it("import keeps this browser's keys and ignores keys inside a backup file", async () => {
    const { db, DEFAULT_SETTINGS } = await import("@/lib/db");
    const { importBackup } = await import("@/lib/client/report");
    await db.settings.put({ ...DEFAULT_SETTINGS, providerKeys: { groq: "gsk_mine" } });
    const file = new File(
      [JSON.stringify({ app: "knowledge-scan", version: 1, data: { settings: [{ ...DEFAULT_SETTINGS, providerKeys: { groq: "gsk_from_file" } }] } })],
      "backup.json",
    );
    await importBackup(file);
    expect((await db.settings.get("app"))?.providerKeys).toEqual({ groq: "gsk_mine" });
  });
});
