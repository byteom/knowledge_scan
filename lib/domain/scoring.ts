// Deterministic scoring and aggregation. All numbers shown to the user come from here, never from the model.
import {
  CONFIDENCE_LEVELS,
  DIFFICULTIES,
  DIMENSIONS,
  IRRELEVANT_DIMENSIONS,
  QUESTION_TYPE_LABEL,
  type DimensionKey,
  type Difficulty,
  type QuestionType,
} from "./constants";
import type { EvalItemOutput } from "@/lib/ai/schemas";
import type {
  Answer,
  AssessmentResult,
  CalibrationReport,
  Evaluation,
  EvidenceLevel,
  Outcome,
  Question,
  ScoreBucket,
  TopicNode,
} from "./types";

export const MAX_SCORE: Record<Difficulty, number> = { beginner: 1, intermediate: 2, advanced: 3, expert: 4 };

export function outcomeFromRatio(ratio: number): Outcome {
  if (ratio >= 0.85) return "correct";
  if (ratio >= 0.35) return "partial";
  return "incorrect";
}

export const isAnswered = (a: Answer | undefined, q: Pick<Question, "type">) => {
  if (!a || a.dontKnow) return false;
  if (q.type === "mcq_single" || q.type === "mcq_multi" || q.type === "misconception") return a.selectedOptionIds.length > 0;
  return Boolean(a.text.trim() || a.code.trim());
};

/**
 * Objective grading.
 * Single choice: all-or-nothing. Multi-select: (correct picks − wrong picks) / total correct, floored at 0,
 * so selecting everything earns nothing.
 */
export function gradeObjective(q: Pick<Question, "type" | "correctOptionIds">, selected: string[]): number {
  const key = new Set(q.correctOptionIds ?? []);
  const sel = new Set(selected);
  if (!key.size) return 0;
  if (q.type !== "mcq_multi") return sel.size === 1 && key.has([...sel][0]) ? 1 : 0;
  let hit = 0;
  let wrong = 0;
  for (const s of sel) {
    if (key.has(s)) hit++;
    else wrong++;
  }
  return Math.max(0, (hit - wrong) / key.size);
}

/**
 * Combine per-dimension scores with weights. Rubric weights (if present) override defaults;
 * dimensions marked not-applicable, or irrelevant for the type, are excluded and the rest renormalised.
 */
export function weightedDimensionScore(
  type: QuestionType,
  dims: EvalItemOutput["dimensions"],
  rubricDims: { key: string; weight: number }[] = [],
): { ratio: number; dimensions: Evaluation["dimensions"] } {
  const irrelevant = new Set(IRRELEVANT_DIMENSIONS[type] ?? []);
  const rubricWeight = new Map(rubricDims.map((d) => [d.key, d.weight]));
  const out: Evaluation["dimensions"] = [];
  let num = 0;
  let den = 0;
  for (const def of DIMENSIONS) {
    const d = dims.find((x) => x.key === def.key);
    const weight = rubricWeight.size ? (rubricWeight.get(def.key) ?? 0) : def.weight;
    const applicable = Boolean(d?.applicable) && !irrelevant.has(def.key) && weight > 0;
    const score = clamp01(d?.score ?? 0);
    out.push({ key: def.key as DimensionKey, applicable, score, weight, note: d?.note ?? "" });
    if (applicable) {
      num += weight * score;
      den += weight;
    }
  }
  // If the model marked everything not applicable, fall back to technical correctness alone.
  if (!den) {
    const tc = dims.find((x) => x.key === "technical_correctness");
    return { ratio: clamp01(tc?.score ?? 0), dimensions: out };
  }
  return { ratio: num / den, dimensions: out };
}

/** Signs that an AI evaluation is internally inconsistent and deserves a second pass. */
export function needsSecondPass(r: EvalItemOutput, ratio: number, threshold: number): boolean {
  if (r.uncertainty >= threshold) return true;
  if (r.flags.some((f) => /ambiguous|unreliable/i.test(f))) return true;
  const tc = r.dimensions.find((d) => d.key === "technical_correctness");
  if (tc && tc.applicable && tc.score >= 0.8 && r.misconceptions.length >= 2) return true;
  if (ratio >= 0.85 && r.incorrectPoints.length >= 2) return true;
  if (ratio <= 0.2 && r.correctPoints.length >= 3 && r.incorrectPoints.length === 0) return true;
  return false;
}

export const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const pct = (num: number, den: number) => (den ? Math.round((num / den) * 1000) / 10 : null);

// ---------------------------------------------------------------- aggregation

type Row = { q: Question; e: Evaluation | undefined; a: Answer | undefined };

function bucket(rows: Row[], keyOf: (r: Row) => string | string[] | null, labelOf: (k: string) => string, order?: string[]): ScoreBucket[] {
  const m = new Map<string, { attempted: number; total: number; score: number }>();
  for (const r of rows) {
    const raw = keyOf(r);
    if (raw === null) continue;
    for (const k of Array.isArray(raw) ? raw : [raw]) {
      const b = m.get(k) ?? { attempted: 0, total: 0, score: 0 };
      b.total++;
      if (r.e && r.e.outcome !== "skipped" && r.e.outcome !== "dont_know") b.attempted++;
      b.score += r.e?.ratio ?? 0;
      m.set(k, b);
    }
  }
  const keys = order ? order.filter((k) => m.has(k)) : [...m.keys()];
  return keys.map((k) => {
    const b = m.get(k)!;
    // Percentages are over all questions in the bucket (skips count as 0), so skipping can't inflate scores.
    return { key: k, label: labelOf(k), ...b, pct: pct(b.score, b.total) };
  });
}

/** Skills reported on the result page and which question types provide evidence for them. */
export const SKILL_GROUPS: { key: string; label: string; types: QuestionType[]; dimension?: DimensionKey }[] = [
  { key: "conceptual", label: "Conceptual understanding", types: ["mcq_single", "mcq_multi", "misconception", "subjective"], dimension: "conceptual_understanding" },
  { key: "practical", label: "Practical implementation", types: ["code_implement", "scenario", "architecture"], dimension: "practical_application" },
  { key: "problem_solving", label: "Problem solving", types: ["scenario", "architecture", "performance", "comparison", "incident"], dimension: "reasoning_quality" },
  { key: "debugging", label: "Debugging", types: ["code_debug", "code_output", "incident"] },
  { key: "edge_cases", label: "Edge-case awareness", types: ["edge_case"], dimension: "edge_case_awareness" },
  { key: "performance", label: "Performance", types: ["performance"] },
];

export function confidenceIsHigh(c: number | null) {
  return c !== null && c >= 2;
}

export function calibration(rows: Row[]): CalibrationReport {
  const matrix = { highCorrect: 0, highIncorrect: 0, lowCorrect: 0, lowIncorrect: 0 };
  let dontKnow = 0;
  let noConfidence = 0;
  let brierSum = 0;
  let brierN = 0;
  const over: string[] = [];
  const under: string[] = [];
  const levels = CONFIDENCE_LEVELS.map((l) => ({ level: l.value, label: l.label, count: 0, sum: 0 }));
  for (const { q, e, a } of rows) {
    if (!e || e.outcome === "skipped") continue;
    if (e.outcome === "dont_know") {
      dontKnow++;
      continue;
    }
    const c = a?.confidence ?? null;
    if (c === null) {
      noConfidence++;
      continue;
    }
    const correct = e.ratio >= 0.6;
    const high = confidenceIsHigh(c);
    if (high && correct) matrix.highCorrect++;
    else if (high) {
      matrix.highIncorrect++;
      over.push(q.id);
    } else if (correct) {
      matrix.lowCorrect++;
      under.push(q.id);
    } else matrix.lowIncorrect++;
    const p = CONFIDENCE_LEVELS[c].probability;
    brierSum += (p - e.ratio) ** 2;
    brierN++;
    levels[c].count++;
    levels[c].sum += e.ratio;
  }
  return {
    matrix,
    dontKnow,
    noConfidence,
    brier: brierN ? Math.round((brierSum / brierN) * 1000) / 1000 : null,
    overconfidentQuestionIds: over,
    underconfidentQuestionIds: under,
    byLevel: levels.map((l) => ({ level: l.level, label: l.label, count: l.count, meanRatio: l.count ? l.sum / l.count : null })),
  };
}

export function evidenceLevelForAssessment(attempted: number, coveredSubtopics: number, totalSubtopics: number): { level: EvidenceLevel; notes: string[] } {
  const notes: string[] = [];
  const perSubtopic = coveredSubtopics ? attempted / coveredSubtopics : 0;
  const coverage = totalSubtopics ? coveredSubtopics / totalSubtopics : 0;
  let level: EvidenceLevel;
  if (!attempted) level = "none";
  else if (attempted < 10 || coverage < 0.2) level = "insufficient";
  else if (perSubtopic < 1.5 || coverage < 0.5) level = "limited";
  else if (perSubtopic < 2.5 || coverage < 0.8) level = "moderate";
  else level = "strong";
  notes.push(`${attempted} answered questions across ${coveredSubtopics} of ${totalSubtopics} mapped subtopics (${Math.round(coverage * 100)}% coverage).`);
  if (perSubtopic < 2) notes.push("Most subtopics have one or two data points; treat per-subtopic results as indicative.");
  if (coverage < 0.6) notes.push("A large part of the knowledge map was not tested; the overall score does not represent the whole subject.");
  notes.push("Code answers were reviewed statically by AI, not executed.");
  return { level, notes };
}

export function buildResult(args: {
  assessmentId: string;
  subjectId: string;
  formal: boolean;
  questions: Question[];
  evaluations: Evaluation[];
  answers: Answer[];
  topics: TopicNode[];
  previous?: AssessmentResult;
  reason?: string;
}): AssessmentResult {
  const evalByQ = new Map(args.evaluations.map((e) => [e.questionId, e]));
  const ansByQ = new Map(args.answers.map((a) => [a.questionId, a]));
  const rows: Row[] = args.questions.map((q) => ({ q, e: evalByQ.get(q.id), a: ansByQ.get(q.id) }));
  const topicName = new Map(args.topics.map((t) => [t.id, t.name]));
  const subtopics = args.topics.filter((t) => t.level === 2);

  const counts: Record<Outcome, number> = { correct: 0, partial: 0, incorrect: 0, skipped: 0, dont_know: 0 };
  let totalScore = 0;
  let maxScore = 0;
  for (const r of rows) {
    counts[r.e?.outcome ?? "skipped"]++;
    totalScore += r.e?.score ?? 0;
    maxScore += r.e?.maxScore ?? MAX_SCORE[r.q.difficulty];
  }
  const attempted = counts.correct + counts.partial + counts.incorrect;
  const coveredIds = new Set(rows.filter((r) => r.e && r.e.outcome !== "skipped").map((r) => r.q.subtopicId));

  const bySubtopic = bucket(rows, (r) => r.q.subtopicId, (k) => topicName.get(k) ?? k);
  const evaluatedSub = bySubtopic.filter((b) => b.attempted + 0 > 0 || b.total > 0).filter((b) => b.pct !== null);
  const sorted = [...evaluatedSub].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));

  const heatmap = [...new Set(rows.map((r) => r.q.topicId))].map((topicId) => {
    const cells = Object.fromEntries(
      DIFFICULTIES.map((d) => {
        const rs = rows.filter((r) => r.q.topicId === topicId && r.q.difficulty === d);
        return [d, { n: rs.length, pct: rs.length ? pct(rs.reduce((s, r) => s + (r.e?.ratio ?? 0), 0), rs.length) : null }];
      }),
    ) as AssessmentResult["heatmap"][number]["cells"];
    return { topicId, topic: topicName.get(topicId) ?? topicId, cells };
  });

  // Skill scores: type-based evidence blended with the matching rubric dimension where available.
  const skills = SKILL_GROUPS.map((g) => {
    const rs = rows.filter((r) => g.types.includes(r.q.type));
    const dimVals: number[] = [];
    if (g.dimension) {
      for (const r of rows) {
        const d = r.e?.dimensions.find((x) => x.key === g.dimension && x.applicable);
        if (d) dimVals.push(d.score);
      }
    }
    const typeScore = rs.reduce((s, r) => s + (r.e?.ratio ?? 0), 0);
    const n = rs.length + dimVals.length;
    const score = typeScore + dimVals.reduce((s, v) => s + v, 0);
    return { key: g.key, label: g.label, attempted: rs.filter((r) => r.e && r.e.outcome !== "skipped").length, total: n, score, pct: pct(score, n) };
  });

  const dimensions = DIMENSIONS.map((d) => {
    const vals = rows.flatMap((r) => r.e?.dimensions.filter((x) => x.key === d.key && x.applicable).map((x) => x.score) ?? []);
    const s = vals.reduce((a, b) => a + b, 0);
    return { key: d.key, label: d.label, attempted: vals.length, total: vals.length, score: s, pct: pct(s, vals.length) };
  });

  const overallPct = maxScore ? Math.round((totalScore / maxScore) * 1000) / 10 : 0;
  const now = Date.now();
  return {
    id: args.assessmentId,
    assessmentId: args.assessmentId,
    subjectId: args.subjectId,
    formal: args.formal,
    createdAt: args.previous?.createdAt ?? now,
    updatedAt: now,
    totalQuestions: rows.length,
    attempted,
    counts,
    overallPct,
    totalScore: Math.round(totalScore * 100) / 100,
    maxScore,
    coveragePct: subtopics.length ? Math.round((coveredIds.size / subtopics.length) * 1000) / 10 : 0,
    coveredSubtopics: coveredIds.size,
    totalSubtopics: subtopics.length,
    evidence: evidenceLevelForAssessment(attempted, coveredIds.size, subtopics.length),
    byTopic: bucket(rows, (r) => r.q.topicId, (k) => topicName.get(k) ?? k),
    bySubtopic,
    byDifficulty: bucket(rows, (r) => r.q.difficulty, (k) => k[0].toUpperCase() + k.slice(1), [...DIFFICULTIES]),
    byType: bucket(rows, (r) => r.q.type, (k) => QUESTION_TYPE_LABEL[k as QuestionType] ?? k),
    skills,
    dimensions,
    heatmap,
    calibration: calibration(rows),
    strongest: sorted.slice(0, 5).filter((b) => (b.pct ?? 0) >= 60).map((b) => ({ subtopicId: b.key, name: b.label, pct: b.pct ?? 0 })),
    weakest: sorted.slice(-5).reverse().filter((b) => (b.pct ?? 0) < 60).map((b) => ({ subtopicId: b.key, name: b.label, pct: b.pct ?? 0 })),
    analysis: args.previous?.analysis,
    flaggedEvaluations: rows.filter((r) => r.e && (r.e.uncertainty >= 0.5 || r.e.flags.length > 0)).length,
    revisions: [
      ...(args.previous?.revisions ?? []),
      { at: now, overallPct, reason: args.reason ?? (args.previous ? "re-evaluation" : "initial evaluation") },
    ],
  };
}
