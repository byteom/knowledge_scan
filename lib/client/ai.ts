// Browser-side wrapper around /api/ai/[task]: applies per-task model settings, retries, and logs usage locally.
import { db, getSettings, uid } from "@/lib/db";
import type { AiTask, AiUsage } from "@/lib/ai/schemas";

export class ClientAiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public retryable: boolean,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function logUsage(task: string, usage: AiUsage[], ok: boolean, assessmentId?: string, error?: string) {
  if (!usage.length && ok) return;
  const rows = (usage.length ? usage : [{ provider: "-", model: "-", promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cachedTokens: 0, costInr: 0, costUsd: 0, latencyMs: 0, calls: 0 }]).map(
    (u, i) => ({ ...u, id: uid(), task: i === 0 ? task : `${task}:${i === 1 ? "validate" : "extra"}`, ok, error, assessmentId, at: Date.now() }),
  );
  await db.aiUsage.bulkAdd(rows).catch(() => undefined);
}

export async function callAi<T>(task: AiTask, input: unknown, ctx: { assessmentId?: string; signal?: AbortSignal; attempts?: number } = {}): Promise<T> {
  const settings = await getSettings();
  const m = settings.models[task];
  const v = settings.models.validate;
  const providerFor = (t: { provider?: string }) => t.provider || settings.defaultProvider || undefined;
  const provider = providerFor(m);
  const vProvider = providerFor(v);
  const keys = settings.providerKeys ?? {};
  const keyFor = (p?: string) => (p ? keys[p as keyof typeof keys] : undefined);
  const options = {
    ...(provider ? { provider } : {}),
    ...(m.model ? { model: m.model } : {}),
    reasoningEffort: m.reasoningEffort,
    ...(m.maxTokens ? { maxTokens: m.maxTokens } : {}),
    ...(task === "generate"
      ? { ...(vProvider ? { validationProvider: vProvider } : {}), ...(v.model ? { validationModel: v.model } : {}), validationEffort: v.reasoningEffort }
      : {}),
  };
  // The user's own keys go in headers to this app's server only (same origin), never in the body or logs.
  const headers: Record<string, string> = { "content-type": "application/json" };
  const key = keyFor(provider);
  if (key) headers["x-ai-key"] = key;
  const vKey = task === "generate" ? keyFor(vProvider) : undefined;
  if (vKey) headers["x-ai-validation-key"] = vKey;
  const attempts = ctx.attempts ?? 3;
  let last: ClientAiError | null = null;
  for (let i = 0; i < attempts; i++) {
    let res: Response;
    try {
      res = await fetch(`/api/ai/${task}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ input, options }),
        signal: ctx.signal,
      });
    } catch (e) {
      if (ctx.signal?.aborted) throw e;
      last = new ClientAiError("Network error — check your connection", 0, "network", true);
      await sleep(1500 * 2 ** i);
      continue;
    }
    const body = (await res.json().catch(() => ({}))) as {
      data?: T;
      usage?: AiUsage[];
      error?: { message?: string; code?: string; retryable?: boolean };
    };
    if (res.ok) {
      await logUsage(task, body.usage ?? [], true, ctx.assessmentId);
      return body.data as T;
    }
    await logUsage(task, body.usage ?? [], false, ctx.assessmentId, body.error?.message);
    const retryable = body.error?.retryable ?? (res.status === 429 || res.status >= 500);
    last = new ClientAiError(body.error?.message ?? `AI request failed (${res.status})`, res.status, body.error?.code ?? "error", retryable);
    if (!retryable) throw last;
    await sleep((res.status === 429 ? 5000 : 2000) * 2 ** i);
  }
  throw last ?? new ClientAiError("AI request failed", 0, "unknown", true);
}

/** Run async work with bounded concurrency; failures are returned, not thrown. */
export async function pool<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { status: "fulfilled", value: await fn(items[i], i) };
      } catch (reason) {
        results[i] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

/** Cross-tab exclusive lock so two tabs never run (and bill) the same job twice. */
export async function withLock<T>(name: string, fn: () => Promise<T>): Promise<T | undefined> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(name, { ifAvailable: true }, async (lock) => (lock ? fn() : undefined));
  }
  return fn();
}
