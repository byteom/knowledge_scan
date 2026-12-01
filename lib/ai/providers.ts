// AI provider registry. All providers speak the OpenAI-compatible /chat/completions protocol;
// this file captures only what differs between them (auth, model ids, reasoning params, pricing).
// Shared by server and client: contains no secrets.
import type { ReasoningEffort } from "./schemas";

export const PROVIDER_IDS = ["sarvam", "groq", "openrouter"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

type SarvamModelSpec = {
  /** ₹ per 1M tokens (excl. GST), from docs.sarvam.ai pricing, Dec 2026. */
  inr: { input: number; cached: number; output: number };
  efforts: readonly ReasoningEffort[];
  /** Value always sent for reasoning_effort (qwen needs "none" for structured output). */
  forceEffort?: string;
};

export const SARVAM_MODELS: Record<string, SarvamModelSpec> = {
  "sarvam-105b": { inr: { input: 10, cached: 0.25, output: 25 }, efforts: ["low", "medium", "high"] },
  "sarvam-105b-conversations": { inr: { input: 10, cached: 0.25, output: 25 }, efforts: [] },
  "glm5.3": { inr: { input: 126, cached: 20, output: 390 }, efforts: ["low", "high"] },
  "glm5.3-flash": { inr: { input: 13.5, cached: 2.5, output: 45 }, efforts: ["low", "high"] },
  gemma4: { inr: { input: 35, cached: 10, output: 90 }, efforts: [] },
  "deepseekv4.1-flash-1017": { inr: { input: 14, cached: 0.25, output: 55 }, efforts: ["low", "medium", "high"] },
  "qwen38-27b": { inr: { input: 18, cached: 5, output: 230 }, efforts: [], forceEffort: "none" },
};

export type ProviderInfo = {
  id: ProviderId;
  label: string;
  defaultBaseUrl: string;
  baseUrlEnv: string;
  keyEnv: string;
  modelEnv?: string; // provider-wide default model env var (Sarvam uses per-task vars instead)
  defaultModel: string;
  /** Shown as suggestions; users can type any model id their account can use (except Sarvam). */
  suggestedModels: string[];
  /** When false, only suggestedModels are accepted. */
  anyModel: boolean;
  keyHint: string;
  docsUrl: string;
};

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  sarvam: {
    id: "sarvam",
    label: "Sarvam AI",
    defaultBaseUrl: "https://api.sarvam.ai/v2",
    baseUrlEnv: "SARVAM_BASE_URL",
    keyEnv: "SARVAM_API_KEY",
    defaultModel: "glm5.3-flash",
    suggestedModels: Object.keys(SARVAM_MODELS),
    anyModel: false,
    keyHint: "API subscription key from the Sarvam dashboard",
    docsUrl: "https://docs.sarvam.ai/api/token-factory",
  },
  groq: {
    id: "groq",
    label: "Groq",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    baseUrlEnv: "GROQ_BASE_URL",
    keyEnv: "GROQ_API_KEY",
    modelEnv: "GROQ_MODEL",
    defaultModel: "openai/gpt-oss-120b",
    suggestedModels: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
    anyModel: true,
    keyHint: "Starts with gsk_ — from console.groq.com/keys",
    docsUrl: "https://console.groq.com/docs/models",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    baseUrlEnv: "OPENROUTER_BASE_URL",
    keyEnv: "OPENROUTER_API_KEY",
    modelEnv: "OPENROUTER_MODEL",
    defaultModel: "openai/gpt-oss-120b",
    // Only ids confirmed in OpenRouter's docs; "Test key" in Settings loads the full live list.
    suggestedModels: ["openai/gpt-oss-120b", "openrouter/auto"],
    anyModel: true,
    keyHint: "Starts with sk-or- — from openrouter.ai/keys",
    docsUrl: "https://openrouter.ai/models",
  },
};

export const isProviderId = (v: unknown): v is ProviderId => typeof v === "string" && (PROVIDER_IDS as readonly string[]).includes(v);

/** Model ids are passed through to the provider; keep them to a safe character set. */
export const MODEL_ID_RE = /^[\w.:\-/@]{1,128}$/;

/** Provider-specific request fields for reasoning control. */
export function reasoningFields(provider: ProviderId, model: string, effort: ReasoningEffort): Record<string, unknown> {
  if (provider === "sarvam") {
    const spec = SARVAM_MODELS[model];
    if (!spec) return {};
    if (spec.forceEffort) return { reasoning_effort: spec.forceEffort };
    if (!spec.efforts.length) return {};
    return { reasoning_effort: spec.efforts.includes(effort) ? effort : spec.efforts[0] };
  }
  if (provider === "groq") {
    // Groq: gpt-oss takes low/medium/high; Qwen 3.x also needs reasoning hidden in JSON mode.
    if (/gpt-oss/i.test(model)) return { reasoning_effort: effort };
    if (/qwen3/i.test(model)) return { reasoning_effort: effort, reasoning_format: "hidden" };
    return {};
  }
  // OpenRouter normalises reasoning across vendors and ignores it for non-reasoning models.
  return { reasoning: { effort, exclude: true } };
}

/** Max-output-tokens field name differs on Groq. */
export const maxTokensField = (provider: ProviderId) => (provider === "groq" ? "max_completion_tokens" : "max_tokens");

export function authHeaders(provider: ProviderId, key: string): Record<string, string> {
  if (provider === "sarvam") return { "api-subscription-key": key, authorization: `Bearer ${key}` };
  if (provider === "openrouter") return { authorization: `Bearer ${key}`, "x-title": "Knowledge Scan" };
  return { authorization: `Bearer ${key}` };
}

export function sarvamCostInr(model: string, u: { promptTokens: number; completionTokens: number; cachedTokens: number }) {
  const spec = SARVAM_MODELS[model] ?? SARVAM_MODELS["sarvam-105b"];
  const uncached = Math.max(0, u.promptTokens - u.cachedTokens);
  return (uncached * spec.inr.input + u.cachedTokens * spec.inr.cached + u.completionTokens * spec.inr.output) / 1_000_000;
}

/** Display mask for stored keys: never show more than the last 4 characters. */
export const maskKey = (k: string) => (k.length <= 8 ? "••••" : `${k.slice(0, 4)}••••${k.slice(-4)}`);
