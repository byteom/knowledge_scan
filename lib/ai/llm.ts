// Server-side, provider-neutral structured-JSON chat client (OpenAI-compatible /chat/completions).
// Never import this from client components: it reads provider API keys from env.
// A user-supplied key (from the browser) takes precedence over the server env key for that request
// and is never logged or persisted on the server.
import * as z from "zod";
import type { AiTask, AiUsage, ReasoningEffort } from "./schemas";
import {
  MODEL_ID_RE,
  PROVIDERS,
  SARVAM_MODELS,
  authHeaders,
  isProviderId,
  maxTokensField,
  reasoningFields,
  sarvamCostInr,
  type ProviderId,
} from "./providers";

export const MODELS = SARVAM_MODELS;
export const MODEL_IDS = Object.keys(SARVAM_MODELS);
/** Sarvam fallback when neither the browser settings nor env vars name a model. Fast and inexpensive. */
export const FALLBACK_MODEL = PROVIDERS.sarvam.defaultModel;
export const costInr = sarvamCostInr;

export class AiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public retryable: boolean,
    public usage?: AiUsage,
  ) {
    super(message);
  }
}

const TASK_DEFAULTS: Record<AiTask, { maxTokens: number; timeoutMs: number; effort: ReasoningEffort; env: string }> = {
  map: { maxTokens: 6000, timeoutMs: 120_000, effort: "medium", env: "SARVAM_GENERATION_MODEL" },
  generate: { maxTokens: 14000, timeoutMs: 180_000, effort: "medium", env: "SARVAM_GENERATION_MODEL" },
  validate: { maxTokens: 5000, timeoutMs: 120_000, effort: "low", env: "SARVAM_VALIDATION_MODEL" },
  evaluate: { maxTokens: 9000, timeoutMs: 150_000, effort: "medium", env: "SARVAM_EVALUATION_MODEL" },
  analyze: { maxTokens: 4000, timeoutMs: 120_000, effort: "low", env: "SARVAM_ANALYSIS_MODEL" },
  plan: { maxTokens: 9000, timeoutMs: 150_000, effort: "medium", env: "SARVAM_PLAN_MODEL" },
};

/** Provider used when the browser doesn't choose one: AI_PROVIDER, else the first with a server key, else Sarvam. */
export function defaultProvider(): ProviderId {
  const env = process.env.AI_PROVIDER;
  if (isProviderId(env)) return env;
  return (Object.values(PROVIDERS).find((p) => process.env[p.keyEnv])?.id ?? "sarvam") as ProviderId;
}

export function resolveModel(task: AiTask, requested?: string, provider: ProviderId = defaultProvider()): string {
  const p = PROVIDERS[provider];
  if (provider === "sarvam") {
    const fallbackEnv = task === "evaluate" ? "SARVAM_EVALUATION_MODEL" : "SARVAM_GENERATION_MODEL";
    const candidates = [requested, process.env[TASK_DEFAULTS[task].env], process.env[fallbackEnv], p.defaultModel];
    return candidates.find((m): m is string => !!m && m in SARVAM_MODELS) ?? p.defaultModel;
  }
  const candidates = [requested, p.modelEnv ? process.env[p.modelEnv] : undefined, p.defaultModel];
  return candidates.find((m): m is string => !!m && MODEL_ID_RE.test(m)) ?? p.defaultModel;
}

export function providerBaseUrl(provider: ProviderId) {
  const p = PROVIDERS[provider];
  return (process.env[p.baseUrlEnv] || p.defaultBaseUrl).replace(/\/$/, "");
}

export function providerKey(provider: ProviderId, userKey?: string): string {
  const key = userKey?.trim() || process.env[PROVIDERS[provider].keyEnv];
  if (!key) {
    const p = PROVIDERS[provider];
    throw new AiError(`No ${p.label} API key. Add your key in Settings → AI providers, or set ${p.keyEnv} on the server.`, 400, "missing_api_key", false);
  }
  return key;
}

// Bound concurrent upstream calls per provider per server instance so bursts don't trip rate limits.
const MAX_UPSTREAM = Number(process.env.AI_MAX_CONCURRENCY ?? process.env.SARVAM_MAX_CONCURRENCY ?? 8);
const slots = new Map<string, { active: number; waiters: (() => void)[] }>();
async function acquire(provider: string) {
  const s = slots.get(provider) ?? { active: 0, waiters: [] };
  slots.set(provider, s);
  if (s.active >= MAX_UPSTREAM) await new Promise<void>((r) => s.waiters.push(r));
  s.active++;
}
function release(provider: string) {
  const s = slots.get(provider)!;
  s.active--;
  s.waiters.shift()?.();
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new AiError("Request cancelled", 499, "cancelled", false));
    });
  });

export function backoffMs(attempt: number, retryAfterHeader?: string | null) {
  const ra = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  if (Number.isFinite(ra) && ra > 0) return Math.min(ra * 1000, 60_000);
  return Math.min(1000 * 2 ** attempt, 30_000) + Math.floor(Math.random() * 400);
}

/** Pull the first JSON object out of a model reply (tolerates ```json fences and stray prose). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(body.slice(start, end + 1));
    throw new Error("No JSON object found in model output");
  }
}

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export type ChatOptions<T> = {
  task: AiTask;
  messages: ChatMessage[];
  schema: z.ZodType<T>;
  provider?: ProviderId;
  /** User-supplied key for this request (overrides the server env key). */
  apiKey?: string;
  model?: string;
  effort?: ReasoningEffort;
  maxTokens?: number;
  signal?: AbortSignal;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  maxAttempts?: number;
  baseDelayScale?: number;
};

/** Structured-output modes, tried in order until the provider/model accepts one. */
type FormatMode = "json_schema" | "json_object" | "none";

/**
 * One structured-JSON chat completion with retries:
 * - 429/5xx/network/timeout → exponential backoff (honours Retry-After)
 * - finish_reason "length" → retry with a larger token budget
 * - invalid JSON / schema mismatch → one repair round-trip with the validation error
 * - response_format rejected → json_schema → json_object → prompt-only JSON
 */
export async function chatJson<T>(opts: ChatOptions<T>): Promise<{ data: T; usage: AiUsage }> {
  const provider = opts.provider ?? defaultProvider();
  const label = PROVIDERS[provider].label;
  const apiKey = providerKey(provider, opts.apiKey);
  const base = providerBaseUrl(provider);
  const doFetch = opts.fetchImpl ?? fetch;
  const defaults = TASK_DEFAULTS[opts.task];
  const model = resolveModel(opts.task, opts.model, provider);
  const effort = opts.effort ?? defaults.effort;
  const maxAttempts = opts.maxAttempts ?? 5;
  const scale = opts.baseDelayScale ?? 1;

  let maxTokens = opts.maxTokens ?? defaults.maxTokens;
  let format: FormatMode = "json_schema";
  let repaired = false;
  const messages = [...opts.messages];
  const usage: AiUsage = {
    provider,
    model,
    promptTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    cachedTokens: 0,
    costInr: 0,
    costUsd: 0,
    latencyMs: 0,
    calls: 0,
  };
  const jsonSchema = (() => {
    try {
      const s = z.toJSONSchema(opts.schema, { target: "draft-07", unrepresentable: "any" }) as Record<string, unknown>;
      delete s.$schema;
      return s;
    } catch {
      return null;
    }
  })();
  if (!jsonSchema) format = "json_object";

  let lastError: AiError | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const body: Record<string, unknown> = {
      model,
      messages,
      [maxTokensField(provider)]: maxTokens,
      temperature: opts.task === "evaluate" || opts.task === "validate" ? 0.2 : 0.7,
      ...reasoningFields(provider, model, effort),
    };
    if (format === "json_schema") body.response_format = { type: "json_schema", json_schema: { name: `${opts.task}_output`, schema: jsonSchema, strict: false } };
    else if (format === "json_object") body.response_format = { type: "json_object" };

    const started = Date.now();
    await acquire(provider);
    let res: Response;
    try {
      const timeout = AbortSignal.timeout(defaults.timeoutMs);
      res = await doFetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...authHeaders(provider, apiKey) },
        body: JSON.stringify(body),
        signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
      });
    } catch (e) {
      release(provider);
      if (opts.signal?.aborted) throw new AiError("Request cancelled", 499, "cancelled", false, usage);
      const isTimeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      lastError = new AiError(isTimeout ? `${label} request timed out` : `Network error reaching ${label}: ${(e as Error).message}`, 504, isTimeout ? "timeout" : "network", true, usage);
      await sleep(backoffMs(attempt) * scale, opts.signal);
      continue;
    } finally {
      usage.latencyMs += Date.now() - started;
    }
    release(provider);

    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: string | number } | string };
      const errObj = typeof errBody.error === "object" ? errBody.error : undefined;
      const msg = errObj?.message ?? (typeof errBody.error === "string" ? errBody.error : res.statusText);
      const code = String(errObj?.code ?? `http_${res.status}`);
      // Model doesn't support this structured-output mode: step down and retry immediately.
      if (res.status === 400 && format !== "none" && /response_format|json_schema|json_object|structured|schema|json mode/i.test(msg)) {
        format = format === "json_schema" ? "json_object" : "none";
        continue;
      }
      const retryable = res.status === 429 || res.status >= 500 || res.status === 408;
      const hint = res.status === 401 || res.status === 403 ? " — check the API key in Settings" : res.status === 402 ? " — the account is out of credits" : res.status === 404 ? ` — is "${model}" a valid ${label} model?` : "";
      lastError = new AiError(`${label} API ${res.status}: ${msg}${hint}`, res.status, code, retryable, usage);
      if (!retryable) throw lastError;
      await sleep(backoffMs(attempt, res.headers.get("retry-after")) * scale, opts.signal);
      continue;
    }

    const json = (await res.json()) as {
      choices?: { finish_reason?: string; message?: { content?: string | null } }[];
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        cost?: number; // OpenRouter: credits (USD) charged for this call
        completion_tokens_details?: { reasoning_tokens?: number | null } | null;
        prompt_tokens_details?: { cached_tokens?: number | null } | null;
      };
    };
    usage.calls++;
    const u = json.usage ?? {};
    const pt = u.prompt_tokens ?? 0;
    const ct = u.completion_tokens ?? 0;
    const cached = u.prompt_tokens_details?.cached_tokens ?? 0;
    usage.promptTokens += pt;
    usage.completionTokens += ct;
    usage.reasoningTokens += u.completion_tokens_details?.reasoning_tokens ?? 0;
    usage.cachedTokens += cached;
    if (provider === "sarvam") usage.costInr += sarvamCostInr(model, { promptTokens: pt, completionTokens: ct, cachedTokens: cached });
    if (typeof u.cost === "number") usage.costUsd += u.cost;

    const choice = json.choices?.[0];
    const content = choice?.message?.content ?? "";
    if (choice?.finish_reason === "length") {
      maxTokens = Math.min(Math.round(maxTokens * 1.6), 32000);
      lastError = new AiError("Model output was truncated (token budget exhausted)", 502, "truncated", true, usage);
      continue;
    }
    try {
      const parsed = opts.schema.safeParse(extractJson(content));
      if (parsed.success) return { data: parsed.data, usage };
      throw new Error(z.prettifyError(parsed.error).slice(0, 1500));
    } catch (e) {
      lastError = new AiError(`Model returned invalid structured output: ${(e as Error).message}`, 502, "invalid_output", true, usage);
      if (repaired) continue;
      repaired = true;
      messages.push(
        { role: "assistant", content: content.slice(0, 12000) },
        {
          role: "user",
          content: `Your previous reply did not match the required JSON schema. Problems:\n${(e as Error).message}\nReturn ONLY the corrected JSON object, nothing else.`,
        },
      );
    }
  }
  throw lastError ?? new AiError("AI request failed", 502, "unknown", true, usage);
}

/** Lists model ids available to a key (OpenAI-compatible GET /models). */
export async function listModels(provider: ProviderId, userKey?: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const key = providerKey(provider, userKey);
  const res = await fetchImpl(`${providerBaseUrl(provider)}/models`, { headers: authHeaders(provider, key), signal: AbortSignal.timeout(20_000) });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } | string };
    const msg = typeof body.error === "string" ? body.error : (body.error?.message ?? res.statusText);
    throw new AiError(`${PROVIDERS[provider].label} rejected the key (${res.status}): ${msg}`, res.status, "provider_error", false);
  }
  const body = (await res.json()) as { data?: { id?: string }[] };
  return (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string" && MODEL_ID_RE.test(id)).sort();
}
