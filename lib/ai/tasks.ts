// Server-side task implementations behind /api/ai/[task]. Stateless: the browser owns persistence.
import * as z from "zod";
import { chatJson, type ChatOptions } from "./sarvam";
import {
  analyzeInput,
  analyzeOutput,
  evaluateInput,
  evaluateOutput,
  generateInput,
  generateModelOutput,
  mapInput,
  mapOutput,
  planInput,
  planOutput,
  validateModelOutput,
  type AiOptions,
  type AiTask,
  type AiUsage,
  type GeneratedQuestion,
} from "./schemas";
import { analyzeMessages, evaluateMessages, generateMessages, mapMessages, planMessages, validateMessages } from "./prompts";
import { normalizeObjective, structuralIssues } from "@/lib/domain/question-checks";

type Ctx = {
  opts: AiOptions;
  /** User-supplied keys from the browser (request headers); fall back to server env keys when absent. */
  apiKey?: string;
  validationApiKey?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
};
type TaskResult = { data: unknown; usage: AiUsage[] };

const call = <T>(task: AiTask, ctx: Ctx, messages: ChatOptions<T>["messages"], schema: z.ZodType<T>) =>
  chatJson({
    task,
    messages,
    schema,
    provider: ctx.opts.provider,
    apiKey: ctx.apiKey,
    model: ctx.opts.model,
    effort: ctx.opts.reasoningEffort,
    maxTokens: ctx.opts.maxTokens,
    signal: ctx.signal,
    fetchImpl: ctx.fetchImpl,
  });

export const TASK_INPUTS = {
  map: mapInput,
  generate: generateInput,
  validate: generateInput, // validation runs inside "generate"; kept for model routing
  evaluate: evaluateInput,
  analyze: analyzeInput,
  plan: planInput,
} as const;

export async function runTask(task: AiTask, rawInput: unknown, ctx: Ctx): Promise<TaskResult> {
  switch (task) {
    case "map": {
      const i = mapInput.parse(rawInput);
      const r = await call("map", ctx, mapMessages(i), mapOutput);
      return { data: r.data, usage: [r.usage] };
    }
    case "generate":
    case "validate":
      return generate(rawInput, ctx);
    case "evaluate": {
      const i = evaluateInput.parse(rawInput);
      const r = await call("evaluate", ctx, evaluateMessages(i.subject, i.pass, i.items), evaluateOutput);
      const ids = new Set(i.items.map((x) => x.itemId));
      return { data: { results: r.data.results.filter((x) => ids.has(x.itemId)), model: r.usage.model }, usage: [r.usage] };
    }
    case "analyze": {
      const i = analyzeInput.parse(rawInput);
      const r = await call("analyze", ctx, analyzeMessages(i.subject, i.facts), analyzeOutput);
      return { data: r.data, usage: [r.usage] };
    }
    case "plan": {
      const i = planInput.parse(rawInput);
      const r = await call("plan", ctx, planMessages(i.subject, { gaps: i.gaps, strongConcepts: i.strong }), planOutput);
      return { data: r.data, usage: [r.usage] };
    }
  }
}

/** Generate a batch, then run structural checks and (optionally) an AI reviewer pass. */
async function generate(rawInput: unknown, ctx: Ctx): Promise<TaskResult> {
  const i = generateInput.parse(rawInput);
  const usage: AiUsage[] = [];
  const gen = await call("generate", ctx, generateMessages(i), generateModelOutput);
  usage.push(gen.usage);

  const slotById = new Map(i.slots.map((s) => [s.slotId, s]));
  const seen = new Set<string>();
  const candidates: GeneratedQuestion[] = [];
  const rejected: { slotId: string; reasons: string[] }[] = [];

  for (const q of gen.data.questions) {
    const slot = slotById.get(q.slotId);
    if (!slot || seen.has(q.slotId)) continue;
    seen.add(q.slotId);
    const issues = structuralIssues(q, slot.type);
    if (issues.length) rejected.push({ slotId: q.slotId, reasons: issues });
    else candidates.push(normalizeObjective(q));
  }
  for (const s of i.slots) if (!seen.has(s.slotId)) rejected.push({ slotId: s.slotId, reasons: ["model did not return this slot"] });

  let accepted = candidates;
  if (i.validate && candidates.length) {
    try {
      const v = await chatJson({
        task: "validate",
        messages: validateMessages(i.subject, candidates),
        schema: validateModelOutput,
        provider: ctx.opts.validationProvider ?? ctx.opts.provider,
        apiKey: ctx.validationApiKey ?? ctx.apiKey,
        model: ctx.opts.validationModel,
        effort: ctx.opts.validationEffort,
        signal: ctx.signal,
        fetchImpl: ctx.fetchImpl,
      });
      usage.push(v.usage);
      const verdicts = new Map(v.data.results.map((r) => [r.slotId, r]));
      accepted = [];
      for (const q of candidates) {
        const r = verdicts.get(q.slotId);
        if (r?.verdict === "reject") rejected.push({ slotId: q.slotId, reasons: r.issues.length ? r.issues : ["rejected by reviewer"] });
        else accepted.push(q);
      }
    } catch (e) {
      // Validation is a quality gate, not a hard dependency: keep structurally valid questions
      // rather than throwing away a paid generation if the reviewer call fails.
      console.warn("validation pass failed; keeping structurally valid questions", (e as Error).message);
    }
  }
  return { data: { accepted, rejected, model: gen.usage.model }, usage };
}
