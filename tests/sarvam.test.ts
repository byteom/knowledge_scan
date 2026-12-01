import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { AiError, backoffMs, chatJson, costInr, extractJson, FALLBACK_MODEL, resolveModel, type ChatOptions } from "@/lib/ai/sarvam";

const schema = z.object({ answer: z.string(), n: z.number() });
const GOOD = JSON.stringify({ answer: "ok", n: 1 });
const messages = [{ role: "user" as const, content: "hi" }];

type Usage = { prompt_tokens?: number; completion_tokens?: number; cached?: number; reasoning?: number };
function completion(content: string, usage: Usage = {}, finish = "stop") {
  return new Response(
    JSON.stringify({
      choices: [{ finish_reason: finish, message: { content } }],
      usage: {
        prompt_tokens: usage.prompt_tokens ?? 100,
        completion_tokens: usage.completion_tokens ?? 50,
        prompt_tokens_details: { cached_tokens: usage.cached ?? 0 },
        completion_tokens_details: { reasoning_tokens: usage.reasoning ?? 0 },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}
const errorResponse = (status: number, message: string, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify({ error: { message } }), { status, headers: { "content-type": "application/json", ...headers } });

/** fetch mock that serves responses in order and records request bodies. */
function mockFetch(...steps: (Response | Error | (() => Response))[]) {
  const bodies: Record<string, unknown>[] = [];
  const headers: Record<string, string>[] = [];
  const urls: string[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    urls.push(String(url));
    bodies.push(JSON.parse(String(init?.body)));
    headers.push(init?.headers as Record<string, string>);
    const s = steps.shift();
    if (!s) throw new Error("unexpected extra fetch");
    if (s instanceof Error) throw s;
    return typeof s === "function" ? s() : s;
  });
  return { fetchImpl: fn as unknown as typeof fetch, fn, bodies, headers, urls };
}

const run = (m: ReturnType<typeof mockFetch>, over: Partial<ChatOptions<z.infer<typeof schema>>> = {}) =>
  chatJson<z.infer<typeof schema>>({ task: "evaluate", messages, schema, fetchImpl: m.fetchImpl, baseDelayScale: 0, ...over });

const ENV_KEYS = ["SARVAM_API_KEY", "SARVAM_BASE_URL", "SARVAM_GENERATION_MODEL", "SARVAM_EVALUATION_MODEL", "SARVAM_VALIDATION_MODEL"];
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.SARVAM_API_KEY = "test-key";
});
afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("helpers", () => {
  it("costInr uses sarvam-105b pricing (₹10/M input, ₹25/M output, ₹0.25/M cached)", () => {
    expect(costInr("sarvam-105b", { promptTokens: 1_000_000, completionTokens: 0, cachedTokens: 0 })).toBeCloseTo(10);
    expect(costInr("sarvam-105b", { promptTokens: 0, completionTokens: 1_000_000, cachedTokens: 0 })).toBeCloseTo(25);
    expect(costInr("sarvam-105b", { promptTokens: 1_000_000, completionTokens: 0, cachedTokens: 1_000_000 })).toBeCloseTo(0.25);
    expect(costInr("sarvam-105b", { promptTokens: 1000, completionTokens: 2000, cachedTokens: 400 })).toBeCloseTo((600 * 10 + 400 * 0.25 + 2000 * 25) / 1e6);
  });
  it("backoffMs honours Retry-After and caps", () => {
    expect(backoffMs(0, "3")).toBe(3000);
    expect(backoffMs(0, "9999")).toBe(60_000);
    expect(backoffMs(20)).toBeLessThanOrEqual(30_400);
    expect(backoffMs(0)).toBeGreaterThanOrEqual(1000);
  });
  it("extractJson tolerates fences and prose", () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Sure! Here it is: {"a":2} hope that helps')).toEqual({ a: 2 });
    expect(() => extractJson("no json here")).toThrow();
  });
  it("resolveModel only accepts allow-listed models", () => {
    expect(FALLBACK_MODEL).toBe("glm5.3-flash");
    expect(resolveModel("evaluate", "not-a-model")).toBe(FALLBACK_MODEL);
    expect(resolveModel("evaluate", "gemma4")).toBe("gemma4");
    process.env.SARVAM_EVALUATION_MODEL = "glm5.3";
    expect(resolveModel("evaluate")).toBe("glm5.3");
  });
});

describe("chatJson", () => {
  it("parses a successful response and accumulates usage and cost", async () => {
    const m = mockFetch(completion(GOOD, { prompt_tokens: 1000, completion_tokens: 2000, cached: 400, reasoning: 300 }));
    const r = await run(m, { model: "sarvam-105b" });
    expect(r.data).toEqual({ answer: "ok", n: 1 });
    expect(r.usage).toMatchObject({ model: "sarvam-105b", promptTokens: 1000, completionTokens: 2000, cachedTokens: 400, reasoningTokens: 300, calls: 1 });
    expect(r.usage.costInr).toBeCloseTo(0.0561);
    expect(m.urls[0]).toBe("https://api.sarvam.ai/v2/chat/completions");
    expect(m.headers[0]["api-subscription-key"]).toBe("test-key");
    expect(m.bodies[0]).toMatchObject({ model: "sarvam-105b", response_format: { type: "json_schema" } });
  });

  it("uses SARVAM_BASE_URL without a trailing slash", async () => {
    process.env.SARVAM_BASE_URL = "https://example.test/v9/";
    const m = mockFetch(completion(GOOD));
    await run(m);
    expect(m.urls[0]).toBe("https://example.test/v9/chat/completions");
  });

  it("retries 429 (with Retry-After) and then succeeds, accumulating usage across calls", async () => {
    const m = mockFetch(errorResponse(429, "rate limited", { "retry-after": "2" }), completion("bad json"), completion(GOOD));
    const r = await run(m);
    expect(r.data.answer).toBe("ok");
    expect(m.fn).toHaveBeenCalledTimes(3);
    expect(r.usage.calls).toBe(2);
    expect(r.usage.promptTokens).toBe(200);
  });

  it("retries 503", async () => {
    const m = mockFetch(errorResponse(503, "unavailable"), errorResponse(502, "bad gateway"), completion(GOOD));
    expect((await run(m)).data.n).toBe(1);
    expect(m.fn).toHaveBeenCalledTimes(3);
  });

  it("retries network errors", async () => {
    const m = mockFetch(new TypeError("fetch failed"), completion(GOOD));
    expect((await run(m)).data.n).toBe(1);
  });

  it("retries timeouts, and reports a timeout when attempts run out", async () => {
    const t = () => new DOMException("The operation timed out.", "TimeoutError");
    const m = mockFetch(t(), completion(GOOD));
    expect((await run(m)).data.n).toBe(1);

    const m2 = mockFetch(t(), t());
    const err = await run(m2, { maxAttempts: 2 }).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err).toMatchObject({ code: "timeout", retryable: true, status: 504 });
  });

  it("does not retry 403", async () => {
    const m = mockFetch(errorResponse(403, "Forbidden"), completion(GOOD));
    const err = await run(m).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err).toMatchObject({ status: 403, retryable: false });
    expect(m.fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after maxAttempts on persistent 5xx", async () => {
    const m = mockFetch(errorResponse(500, "x"), errorResponse(500, "x"), errorResponse(500, "x"));
    const err = await run(m, { maxAttempts: 3 }).catch((e) => e);
    expect(err).toMatchObject({ status: 500, retryable: true });
    expect(m.fn).toHaveBeenCalledTimes(3);
  });

  it("repairs invalid JSON by appending the bad reply and a correction request", async () => {
    const m = mockFetch(completion("I think the answer is ok"), completion(GOOD));
    const r = await run(m);
    expect(r.data.n).toBe(1);
    const second = m.bodies[1].messages as { role: string; content: string }[];
    expect(second).toHaveLength(3);
    expect(second[1]).toEqual({ role: "assistant", content: "I think the answer is ok" });
    expect(second[2].role).toBe("user");
    expect(second[2].content).toMatch(/did not match the required JSON schema/);
  });

  it("repairs a Zod schema mismatch, including the validation error", async () => {
    const m = mockFetch(completion(JSON.stringify({ answer: "ok", n: "one" })), completion(GOOD));
    const r = await run(m);
    expect(r.data.n).toBe(1);
    const last = (m.bodies[1].messages as { content: string }[]).at(-1)!;
    expect(last.content).toMatch(/n/);
    expect(m.bodies[1].messages).toHaveLength(3);
  });

  it("only appends one repair round-trip", async () => {
    const m = mockFetch(completion("nope"), completion("still nope"), completion(GOOD));
    await run(m);
    expect(m.bodies[2].messages).toHaveLength(3);
  });

  it("retries a truncated (finish_reason length) reply with a larger max_tokens", async () => {
    const m = mockFetch(completion('{"answer": "o', {}, "length"), completion(GOOD));
    const r = await run(m, { maxTokens: 1000 });
    expect(r.data.n).toBe(1);
    expect(m.bodies[0].max_tokens).toBe(1000);
    expect(m.bodies[1].max_tokens as number).toBeGreaterThan(1000);
  });

  it("falls back to json_object when response_format json_schema is rejected", async () => {
    const m = mockFetch(errorResponse(400, "response_format json_schema is not supported for this model"), completion(GOOD));
    const r = await run(m);
    expect(r.data.n).toBe(1);
    expect((m.bodies[0].response_format as { type: string }).type).toBe("json_schema");
    expect(m.bodies[1].response_format).toEqual({ type: "json_object" });
  });

  it("does not retry other 400s", async () => {
    const m = mockFetch(errorResponse(400, "messages must not be empty"));
    const err = await run(m).catch((e) => e);
    expect(err).toMatchObject({ status: 400, retryable: false });
  });

  it("parses fenced ```json output", async () => {
    const m = mockFetch(completion("Here you go:\n```json\n" + GOOD + "\n```"));
    expect((await run(m)).data).toEqual({ answer: "ok", n: 1 });
  });

  it("sends reasoning_effort only for models that support it", async () => {
    const effortFor = async (model: string, effort?: "low" | "medium" | "high") => {
      const m = mockFetch(completion(GOOD));
      await run(m, { model, effort });
      return m.bodies[0].reasoning_effort;
    };
    expect(await effortFor("sarvam-105b", "high")).toBe("high");
    expect(await effortFor("sarvam-105b")).toBe("medium"); // evaluate task default
    expect(await effortFor("glm5.3", "medium")).toBe("low"); // unsupported → model's first effort
    expect(await effortFor("sarvam-105b-conversations", "high")).toBeUndefined();
    expect(await effortFor("gemma4", "high")).toBeUndefined();
    expect(await effortFor("qwen38-27b", "high")).toBe("none");
  });

  it("uses low temperature for evaluation", async () => {
    const m = mockFetch(completion(GOOD));
    await run(m);
    expect(m.bodies[0].temperature).toBe(0.2);
  });

  it("throws missing_api_key without calling fetch", async () => {
    delete process.env.SARVAM_API_KEY;
    const m = mockFetch(completion(GOOD));
    const err = await run(m).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err).toMatchObject({ code: "missing_api_key", retryable: false });
    expect(m.fn).not.toHaveBeenCalled();
  });

  it("aborting via the caller's signal throws cancelled", async () => {
    const ctrl = new AbortController();
    const m = mockFetch(() => {
      ctrl.abort();
      throw new DOMException("aborted", "AbortError");
    });
    const err = await run(m, { signal: ctrl.signal }).catch((e) => e);
    expect(err).toMatchObject({ code: "cancelled", retryable: false });
  });
});
