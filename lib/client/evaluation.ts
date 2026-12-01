// Submission → evaluation → aggregation → knowledge profile updates → AI analysis & learning plan.
// Idempotent: questions that already have a current evaluation are never re-sent (no duplicate billing).
import { db, getSettings, uid } from "@/lib/db";
import { callAi, pool, withLock } from "./ai";
import { orderedQuestions } from "./generation";
import { buildResult, gradeObjective, isAnswered, MAX_SCORE, needsSecondPass, outcomeFromRatio, weightedDimensionScore } from "@/lib/domain/scoring";
import { computeSubtopicMastery, detectGaps, nextRevision } from "@/lib/domain/mastery";
import { isObjective, QUESTION_TYPE_LABEL, SKILL_LABEL } from "@/lib/domain/constants";
import { EVALUATION_VERSION, RUBRIC_VERSION } from "@/lib/ai/prompts";
import type { AnalyzeOutput, EvalItemInput, EvalItemOutput, PlanOutput } from "@/lib/ai/schemas";
import type { Answer, Assessment, AssessmentResult, Evaluation, KnowledgeGap, MasteryEvidence, Question } from "@/lib/domain/types";
import { downloadReport } from "./report";

const running = new Set<string>();

export async function submitAssessment(assessmentId: string) {
  const ok = await db.transaction("rw", db.assessments, async () => {
    const a = await db.assessments.get(assessmentId);
    if (!a) return false;
    if (a.status === "evaluating" || a.status === "completed") return true; // idempotent re-submit
    if (a.generation.state !== "done") throw new Error("Questions are still being generated; submit once generation finishes.");
    await db.assessments.update(assessmentId, { status: "evaluating", submittedAt: Date.now(), updatedAt: Date.now() });
    return true;
  });
  if (ok) void runEvaluation(assessmentId);
}

export async function runEvaluation(assessmentId: string) {
  if (running.has(assessmentId)) return;
  running.add(assessmentId);
  try {
    await withLock(`evaluate:${assessmentId}`, () => evaluateAll(assessmentId));
  } finally {
    running.delete(assessmentId);
  }
}

function emptyEval(q: Question, a: Answer | undefined, partial: Partial<Evaluation>): Evaluation {
  return {
    id: uid(),
    assessmentId: q.assessmentId,
    questionId: q.id,
    revision: 1,
    current: 1,
    score: 0,
    maxScore: MAX_SCORE[q.difficulty],
    ratio: 0,
    outcome: a?.dontKnow ? "dont_know" : "skipped",
    method: "none",
    dimensions: [],
    correctPoints: [],
    incorrectPoints: [],
    missingConcepts: [],
    misconceptions: [],
    missedEdgeCases: [],
    justification: "",
    improvements: [],
    idealAnswer: q.rubric.idealAnswer || q.explanation,
    relevantSubtopics: [],
    uncertainty: 0,
    flags: [],
    model: null,
    rubricVersion: q.rubric.version ?? RUBRIC_VERSION,
    evaluationVersion: EVALUATION_VERSION,
    evaluatedAt: Date.now(),
    ...partial,
  };
}

export function deterministicEvaluation(q: Question, a: Answer | undefined): Evaluation {
  if (!isAnswered(a, q)) {
    return emptyEval(q, a, {
      justification: a?.dontKnow ? "Marked as “I don't know”." : "Not answered.",
      missingConcepts: a?.dontKnow ? [q.summary] : [],
    });
  }
  const ratio = gradeObjective(q, a!.selectedOptionIds);
  const key = new Set(q.correctOptionIds ?? []);
  const label = (id: string) => `${id.toUpperCase()}. ${q.options?.find((o) => o.id === id)?.text ?? ""}`;
  return emptyEval(q, a, {
    ratio,
    score: Math.round(ratio * MAX_SCORE[q.difficulty] * 100) / 100,
    outcome: outcomeFromRatio(ratio),
    method: "deterministic",
    correctPoints: a!.selectedOptionIds.filter((s) => key.has(s)).map(label),
    incorrectPoints: a!.selectedOptionIds.filter((s) => !key.has(s)).map(label),
    missingConcepts: [...key].filter((k) => !a!.selectedOptionIds.includes(k)).map((k) => `Missed: ${label(k)}`),
    misconceptions: ratio < 1 && q.type === "misconception" ? q.rubric.commonMisconceptions.slice(0, 2) : [],
    justification: q.explanation,
    idealAnswer: `Correct: ${[...key].map(label).join(" · ")}`,
    relevantSubtopics: [],
  });
}

export function aiToEvaluation(q: Question, a: Answer | undefined, r: EvalItemOutput, model: string, method: Evaluation["method"], passes?: unknown[]): Evaluation {
  const { ratio, dimensions } = weightedDimensionScore(q.type, r.dimensions, q.rubric.dimensions);
  return emptyEval(q, a, {
    ratio,
    score: Math.round(ratio * MAX_SCORE[q.difficulty] * 100) / 100,
    outcome: outcomeFromRatio(ratio),
    method,
    dimensions,
    correctPoints: r.correctPoints,
    incorrectPoints: r.incorrectPoints,
    missingConcepts: r.missingConcepts,
    misconceptions: r.misconceptions,
    missedEdgeCases: r.missedEdgeCases,
    justification: r.justification,
    improvements: r.improvements,
    idealAnswer: r.idealAnswer || q.rubric.idealAnswer,
    relevantSubtopics: r.relevantSubtopics,
    uncertainty: r.uncertainty,
    flags: r.flags,
    model,
    passes,
  });
}

function toItem(q: Question, a: Answer | undefined, subtopic: string, extra: Partial<EvalItemInput> = {}): EvalItemInput {
  return {
    itemId: q.id,
    type: q.type,
    difficulty: q.difficulty,
    subtopic,
    prompt: q.prompt,
    code: q.code ?? undefined,
    rubric: q.rubric,
    answerText: a?.text ?? "",
    answerCode: a?.code ?? "",
    ...extra,
  };
}

async function evaluateAll(assessmentId: string) {
  const a = await db.assessments.get(assessmentId);
  if (!a || a.status !== "evaluating") {
    if (a?.status === "completed" && a.analysisStatus === "pending") await runAnalysis(assessmentId);
    return;
  }
  const settings = await getSettings();
  const subject = (await db.subjects.get(a.subjectId!))!;
  const questions = await orderedQuestions(assessmentId);
  const answers = new Map((await db.answers.where("assessmentId").equals(assessmentId).toArray()).map((x) => [x.questionId, x]));
  const done = new Set((await db.evaluations.where("[assessmentId+current]").equals([assessmentId, 1]).toArray()).map((e) => e.questionId));
  const names = new Map((await db.topics.where("subjectId").equals(subject.id).toArray()).map((t) => [t.id, t.name]));

  const pendingAi: Question[] = [];
  const quick: Evaluation[] = [];
  for (const q of questions) {
    if (done.has(q.id)) continue;
    const ans = answers.get(q.id);
    if (isObjective(q.type) || !isAnswered(ans, q)) quick.push(deterministicEvaluation(q, ans));
    else pendingAi.push(q);
  }
  if (quick.length) await db.evaluations.bulkAdd(quick);
  await bumpProgress(assessmentId);

  // Group AI items: long answers go alone, short ones in threes (fewer requests, isolated per item).
  const batches: Question[][] = [];
  let cur: Question[] = [];
  for (const q of pendingAi) {
    const ans = answers.get(q.id);
    const long = (ans?.text.length ?? 0) + (ans?.code.length ?? 0) + (q.code?.length ?? 0) > 4000;
    if (long) batches.push([q]);
    else {
      cur.push(q);
      if (cur.length === 3) {
        batches.push(cur);
        cur = [];
      }
    }
  }
  if (cur.length) batches.push(cur);

  let lastError: string | undefined;
  let failures = 0;
  const model = settings.models.evaluate.model;
  await pool(batches, settings.evaluationConcurrency, async (batch) => {
    try {
      const out = await callAi<{ results: EvalItemOutput[]; model?: string }>(
        "evaluate",
        { subject: subject.name, pass: "primary", items: batch.map((q) => toItem(q, answers.get(q.id), names.get(q.subtopicId) ?? "")) },
        { assessmentId },
      );
      for (const q of batch) {
        const r = out.results.find((x) => x.itemId === q.id);
        if (!r) {
          failures++;
          lastError = "Evaluator skipped an item";
          continue;
        }
        const ans = answers.get(q.id);
        let ev = aiToEvaluation(q, ans, r, out.model ?? model, "ai", [r]);
        if (needsSecondPass(r, ev.ratio, settings.secondPassThreshold)) {
          try {
            const review = await callAi<{ results: EvalItemOutput[]; model?: string }>(
              "evaluate",
              { subject: subject.name, pass: "review", items: [toItem(q, ans, names.get(q.subtopicId) ?? "", { previousEvaluation: JSON.stringify(r).slice(0, 7900) })] },
              { assessmentId },
            );
            const r2 = review.results[0];
            if (r2) ev = aiToEvaluation(q, ans, r2, review.model ?? model, "ai_two_pass", [r, r2]);
          } catch {
            ev.flags = [...ev.flags, "second_pass_failed"];
          }
        }
        // guard against a concurrent writer having stored one already
        await db.transaction("rw", db.evaluations, async () => {
          const exists = await db.evaluations.where("[assessmentId+current]").equals([assessmentId, 1]).filter((e) => e.questionId === q.id).count();
          if (!exists) await db.evaluations.add(ev);
        });
      }
    } catch (e) {
      failures += batch.length;
      lastError = (e as Error).message;
    }
    await bumpProgress(assessmentId);
  });

  const cur2 = (await db.assessments.get(assessmentId))!;
  const evaluated = await db.evaluations.where("[assessmentId+current]").equals([assessmentId, 1]).count();
  if (evaluated < questions.length) {
    await db.assessments.update(assessmentId, { evaluation: { ...cur2.evaluation, done: evaluated, failures: cur2.evaluation.failures + failures, lastError: lastError ?? "Some answers were not evaluated" } });
    return;
  }
  await finalize(assessmentId);
  await runAnalysis(assessmentId);
}

async function bumpProgress(assessmentId: string) {
  const n = await db.evaluations.where("[assessmentId+current]").equals([assessmentId, 1]).count();
  const a = await db.assessments.get(assessmentId);
  if (a) await db.assessments.update(assessmentId, { evaluation: { ...a.evaluation, done: n }, updatedAt: Date.now() });
}

/** Compute the immutable result and update evidence, gaps and revision schedule — one transaction. */
export async function finalize(assessmentId: string) {
  const questions = await orderedQuestions(assessmentId);
  await db.transaction("rw", [db.assessments, db.evaluations, db.answers, db.topics, db.results, db.evidence, db.gaps, db.revisions], async () => {
    const a = (await db.assessments.get(assessmentId))!;
    if (a.status === "completed") return;
    const evals = await db.evaluations.where("[assessmentId+current]").equals([assessmentId, 1]).toArray();
    const answers = await db.answers.where("assessmentId").equals(assessmentId).toArray();
    const topics = await db.topics.where("subjectId").equals(a.subjectId!).toArray();
    const result = buildResult({ assessmentId, subjectId: a.subjectId!, formal: a.formal, questions, evaluations: evals, answers, topics });
    await db.results.put(result);

    const evalByQ = new Map(evals.map((e) => [e.questionId, e]));
    const ansByQ = new Map(answers.map((x) => [x.questionId, x]));
    const now = Date.now();
    const evidence: MasteryEvidence[] = [];
    for (const q of questions) {
      const e = evalByQ.get(q.id);
      if (!e || e.outcome === "skipped") continue; // skipped = no evidence either way
      evidence.push({
        id: q.id,
        subjectId: a.subjectId!,
        topicId: q.topicId,
        subtopicId: q.subtopicId,
        assessmentId,
        questionId: q.id,
        type: q.type,
        difficulty: q.difficulty,
        ratio: e.ratio,
        outcome: e.outcome,
        confidence: ansByQ.get(q.id)?.confidence ?? null,
        formal: a.formal ? 1 : 0,
        retest: a.config.mode === "gap" || a.config.retestOf ? 1 : 0,
        misconceptions: e.misconceptions.slice(0, 5),
        missingConcepts: e.missingConcepts.slice(0, 5),
        at: now,
      });
    }
    await db.evidence.bulkPut(evidence);

    // Revision schedule (formal and informal practice both move it).
    const bySub = new Map<string, MasteryEvidence[]>();
    for (const e of evidence) bySub.set(e.subtopicId, [...(bySub.get(e.subtopicId) ?? []), e]);
    for (const [subtopicId, es] of bySub) {
      const pct = (es.reduce((s, x) => s + x.ratio, 0) / es.length) * 100;
      const prev = await db.revisions.get(subtopicId);
      const next = nextRevision(prev, pct, now);
      await db.revisions.put({
        id: subtopicId,
        subjectId: a.subjectId!,
        subtopicId,
        ...next,
        lastReviewedAt: now,
        history: [...(prev?.history ?? []), { at: now, pct: Math.round(pct), formal: a.formal, assessmentId }],
      });
    }

    if (a.formal) {
      const allEvidence = await db.evidence.where("subjectId").equals(a.subjectId!).toArray();
      const subs = topics.filter((t) => t.level === 2);
      const masteries = new Map(subs.map((s) => [s.id, computeSubtopicMastery(s.id, allEvidence)]));
      const detected = detectGaps({ assessmentEvidence: evidence, questions, masteries, subtopics: subs });
      const detectedIds = new Set(detected.map((g) => g.subtopicId));
      const topicName = new Map(topics.map((t) => [t.id, t.name]));
      for (const g of detected) {
        const sub = subs.find((s) => s.id === g.subtopicId)!;
        const prev = await db.gaps.get(g.subtopicId);
        const gap: KnowledgeGap = {
          id: g.subtopicId,
          subjectId: a.subjectId!,
          topicId: sub.parentId!,
          subtopicId: g.subtopicId,
          concept: sub.name,
          topic: topicName.get(sub.parentId!) ?? "",
          categories: g.categories,
          primaryCategory: g.primaryCategory,
          severity: g.severity,
          scorePct: g.scorePct,
          evidence: g.evidence,
          relatedQuestionIds: [...new Set([...(prev?.relatedQuestionIds ?? []), ...g.relatedQuestionIds])].slice(-20),
          whyItMatters: prev?.whyItMatters,
          prerequisites: prev?.prerequisites?.length ? prev.prerequisites : sub.prerequisites,
          whatToLearn: prev?.whatToLearn ?? [],
          approach: prev?.approach,
          exercise: prev?.exercise,
          status: "open",
          sourceAssessmentId: assessmentId,
          createdAt: prev?.createdAt ?? now,
          updatedAt: now,
        };
        await db.gaps.put(gap);
      }
      // Gaps tested again in this assessment and now performed well are resolved — by evidence only.
      for (const subtopicId of bySub.keys()) {
        if (detectedIds.has(subtopicId)) continue;
        const prev = await db.gaps.get(subtopicId);
        const m = masteries.get(subtopicId);
        if (prev && prev.status !== "resolved" && m?.estimate !== null && (m?.estimate ?? 0) >= 65) {
          await db.gaps.update(subtopicId, { status: "resolved", scorePct: m!.estimate!, updatedAt: now });
        }
      }
    }
    await db.assessments.update(assessmentId, {
      status: "completed",
      completedAt: now,
      evaluation: { ...a.evaluation, done: evals.length, lastError: undefined },
      analysisStatus: "pending",
      updatedAt: now,
    });
  });
}

function factsFor(r: AssessmentResult, a: Assessment, overconfident: string[]): string {
  const fmt = (b: { label: string; pct: number | null; total: number }) => `${b.label}: ${b.pct ?? "n/a"}% (${b.total} q)`;
  return [
    `Mode: ${a.config.mode}; difficulty setting: ${a.config.difficulty}; experience: ${a.config.experience}`,
    `Overall: ${r.overallPct}% (${r.totalScore}/${r.maxScore} points); outcomes: ${JSON.stringify(r.counts)}`,
    `Coverage: ${r.coveredSubtopics}/${r.totalSubtopics} subtopics (${r.coveragePct}%); evidence: ${r.evidence.level}`,
    `By topic: ${r.byTopic.map(fmt).join("; ")}`,
    `By difficulty: ${r.byDifficulty.map(fmt).join("; ")}`,
    `By question type: ${r.byType.map(fmt).join("; ")}`,
    `Skills: ${r.skills.map(fmt).join("; ")}`,
    `Strongest subtopics: ${r.strongest.map((s) => `${s.name} ${s.pct}%`).join("; ") || "none"}`,
    `Weakest subtopics: ${r.weakest.map((s) => `${s.name} ${s.pct}%`).join("; ") || "none"}`,
    `Confidence matrix: ${JSON.stringify(r.calibration.matrix)}; don't know: ${r.calibration.dontKnow}; Brier: ${r.calibration.brier ?? "n/a"}`,
    `Overconfident on (high confidence, wrong): ${overconfident.join("; ") || "none"}`,
  ].join("\n");
}

/** AI narrative + targeted learning plan. Best-effort and retryable; never blocks the numeric report. */
export async function runAnalysis(assessmentId: string) {
  await withLock(`analyze:${assessmentId}`, async () => {
    const a = await db.assessments.get(assessmentId);
    if (!a || a.status !== "completed" || a.analysisStatus === "done") return;
    const r = (await db.results.get(assessmentId))!;
    const subject = (await db.subjects.get(a.subjectId!))!;
    const questions = await orderedQuestions(assessmentId);
    const qById = new Map(questions.map((q) => [q.id, q]));
    const overconfident = r.calibration.overconfidentQuestionIds.map((id) => qById.get(id)?.summary ?? "").filter(Boolean);
    let failed = false;
    try {
      if (!r.analysis) {
        const analysis = await callAi<AnalyzeOutput>("analyze", { subject: subject.name, facts: factsFor(r, a, overconfident) }, { assessmentId });
        await db.results.update(assessmentId, { analysis });
      }
    } catch {
      failed = true;
    }
    if (a.formal) {
      try {
        const gaps = await db.gaps.where("subjectId").equals(subject.id).filter((g) => g.status === "open" && g.sourceAssessmentId === assessmentId).toArray();
        if (gaps.length) {
          const plan = await callAi<PlanOutput>(
            "plan",
            {
              subject: subject.name,
              gaps: gaps.slice(0, 40).map((g) => ({ subtopicId: g.subtopicId, subtopic: g.concept, topic: g.topic, score: g.scorePct, categories: g.categories, evidence: g.evidence.slice(0, 12) })),
              strong: r.strongest.map((s) => s.name),
            },
            { assessmentId },
          );
          await db.transaction("rw", db.gaps, db.plans, async () => {
            for (const g of plan.gaps) {
              const cur = gaps.find((x) => x.subtopicId === g.subtopicId);
              if (cur) await db.gaps.update(cur.id, { whyItMatters: g.whyItMatters, prerequisites: g.prerequisites, whatToLearn: g.whatToLearn, approach: g.approach, exercise: g.exercise });
            }
            await db.plans.put({
              id: assessmentId,
              assessmentId,
              subjectId: subject.id,
              createdAt: Date.now(),
              steps: plan.steps.map((s) => ({ ...s, id: uid(), subtopicId: s.subtopicId && gaps.some((g) => g.subtopicId === s.subtopicId) ? s.subtopicId : null, studied: false })),
            });
          });
        }
      } catch {
        failed = true;
      }
    }
    await db.assessments.update(assessmentId, { analysisStatus: failed ? "failed" : "done", updatedAt: Date.now() });
    const settings = await getSettings();
    if (settings.autoDownloadReport && !failed && a.analysisStatus === "pending") {
      await downloadReport(assessmentId, "html").catch(() => undefined);
    }
  });
}

export async function retryAnalysis(assessmentId: string) {
  await db.assessments.update(assessmentId, { analysisStatus: "pending" });
  await runAnalysis(assessmentId);
}

/** User-requested re-evaluation of one AI-graded answer. Creates a new revision; history is kept. */
export async function reevaluate(questionId: string, note?: string) {
  const q = (await db.questions.get(questionId))!;
  if (isObjective(q.type)) throw new Error("Objective questions are graded from the answer key and cannot be re-evaluated.");
  const a = (await db.assessments.get(q.assessmentId))!;
  const subject = (await db.subjects.get(a.subjectId!))!;
  const ans = await db.answers.get(questionId);
  const prev = await db.evaluations.where("[assessmentId+current]").equals([q.assessmentId, 1]).filter((e) => e.questionId === questionId).first();
  const sub = await db.topics.get(q.subtopicId);
  const out = await callAi<{ results: EvalItemOutput[]; model?: string }>(
    "evaluate",
    {
      subject: subject.name,
      pass: "review",
      items: [
        toItem(q, ans, sub?.name ?? "", {
          previousEvaluation: prev ? JSON.stringify({ dimensions: prev.dimensions, justification: prev.justification, misconceptions: prev.misconceptions, missingConcepts: prev.missingConcepts }).slice(0, 7900) : undefined,
          reviewerNote: note?.trim() || undefined,
        }),
      ],
    },
    { assessmentId: q.assessmentId },
  );
  const r = out.results[0];
  if (!r) throw new Error("Evaluator returned no result");
  const settings = await getSettings();
  const ev = { ...aiToEvaluation(q, ans, r, out.model ?? settings.models.evaluate.model, "ai_two_pass", [r]), revision: (prev?.revision ?? 1) + 1 };

  await db.transaction("rw", [db.evaluations, db.results, db.evidence, db.answers, db.topics, db.questions], async () => {
    if (prev) await db.evaluations.update(prev.id, { current: 0 });
    await db.evaluations.add(ev);
    const questions = await orderedQuestions(q.assessmentId);
    const evals = await db.evaluations.where("[assessmentId+current]").equals([q.assessmentId, 1]).toArray();
    const answers = await db.answers.where("assessmentId").equals(q.assessmentId).toArray();
    const topics = await db.topics.where("subjectId").equals(a.subjectId!).toArray();
    const previous = await db.results.get(q.assessmentId);
    await db.results.put(buildResult({ assessmentId: q.assessmentId, subjectId: a.subjectId!, formal: a.formal, questions, evaluations: evals, answers, topics, previous, reason: `re-evaluation of question ${q.order + 1}` }));
    const evRow = await db.evidence.get(questionId);
    if (evRow) await db.evidence.update(questionId, { ratio: ev.ratio, outcome: ev.outcome, misconceptions: ev.misconceptions.slice(0, 5), missingConcepts: ev.missingConcepts.slice(0, 5) });
  });
  return ev;
}

export const describeType = (q: Question) => `${QUESTION_TYPE_LABEL[q.type]} · ${q.difficulty} · ${SKILL_LABEL[q.skill]}`;
