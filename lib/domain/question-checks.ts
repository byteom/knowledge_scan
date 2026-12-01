// Deterministic (non-AI) structural validation and duplicate detection for generated questions.
import { CODE_PROMPT_TYPES, isObjective, type QuestionType } from "./constants";
import type { GeneratedQuestion } from "@/lib/ai/schemas";

export function structuralIssues(q: GeneratedQuestion, type: QuestionType): string[] {
  const issues: string[] = [];
  const opts = q.options ?? [];
  const keys = q.correctOptionIds ?? [];
  if (isObjective(type)) {
    const ids = opts.map((o) => o.id.trim().toLowerCase());
    const texts = opts.map((o) => normalize(o.text));
    if (opts.length < 3 || opts.length > 6) issues.push(`needs 3-6 options, got ${opts.length}`);
    if (new Set(ids).size !== ids.length) issues.push("duplicate option ids");
    if (new Set(texts).size !== texts.length) issues.push("duplicate option texts (contradictory/repeated options)");
    if (opts.some((o) => !o.text.trim())) issues.push("empty option");
    if (keys.length === 0) issues.push("missing answer key");
    if (keys.some((k) => !ids.includes(k.trim().toLowerCase()))) issues.push("answer key references unknown option");
    if (new Set(keys).size !== keys.length) issues.push("duplicate answer keys");
    if (type !== "mcq_multi" && keys.length !== 1) issues.push("single-choice question must have exactly one correct option");
    if (type === "mcq_multi" && (keys.length < 2 || keys.length >= opts.length))
      issues.push("multiple-select must have at least 2 correct options and at least 1 incorrect option");
    if (opts.some((o) => /\b(all|none) of the above\b/i.test(o.text))) issues.push("uses all/none of the above");
  } else {
    if (q.rubric.keyPoints.length === 0) issues.push("rubric has no key points");
    if (q.rubric.dimensions.length === 0) issues.push("rubric has no dimensions");
    if (!q.rubric.idealAnswer.trim()) issues.push("rubric has no ideal answer");
  }
  if (CODE_PROMPT_TYPES.includes(type) && !(q.code && q.code.trim().length > 10)) issues.push("question needs material (code, text, data or facts) in `code` to analyse");
  if (type === "incident" && !(q.code && q.code.trim())) issues.push("case investigation without evidence material (logs, documents, data)");
  if (q.prompt.trim().length < 25) issues.push("prompt too short to be unambiguous");
  return issues;
}

/** Normalise objective question data (lowercase ids, trim) after validation passes. */
export function normalizeObjective(q: GeneratedQuestion): GeneratedQuestion {
  if (!q.options) return q;
  return {
    ...q,
    options: q.options.map((o) => ({ id: o.id.trim().toLowerCase(), text: o.text.trim() })),
    correctOptionIds: (q.correctOptionIds ?? []).map((k) => k.trim().toLowerCase()),
  };
}

export function normalize(s: string) {
  return s
    .toLowerCase()
    .replace(/[`*_>#"'()[\]{},.;:!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOP = new Set(
  "a an the of to in on for and or is are be was were with what why how which when does do your you this that it its as at by from if into can will would should explain describe".split(" "),
);

function tokens(s: string) {
  return normalize(s)
    .split(" ")
    .filter((t) => t.length > 2 && !STOP.has(t));
}

/** Word-bigram + unigram set used for similarity. */
export function fingerprint(s: string): string[] {
  const t = tokens(s);
  const grams = new Set<string>(t);
  for (let i = 0; i < t.length - 1; i++) grams.add(`${t[i]}_${t[i + 1]}`);
  return [...grams];
}

export function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  let inter = 0;
  for (const x of a) if (sb.has(x)) inter++;
  return inter / (a.length + b.length - inter);
}

export const DUPLICATE_THRESHOLD = 0.55;

/** Returns the index of the most similar existing fingerprint if it is a near-duplicate. */
export function findDuplicate(candidate: string[], existing: string[][], threshold = DUPLICATE_THRESHOLD): number {
  let best = -1;
  let bestScore = threshold;
  existing.forEach((e, i) => {
    const s = similarity(candidate, e);
    if (s >= bestScore) {
      best = i;
      bestScore = s;
    }
  });
  return best;
}

/** Text used for duplicate detection: the model's summary plus the prompt body. */
export const dedupeText = (q: { summary: string; prompt: string; code?: string | null }) =>
  `${q.summary} ${q.prompt} ${(q.code ?? "").slice(0, 400)}`;
