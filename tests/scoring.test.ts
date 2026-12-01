import { describe, expect, it } from "vitest";
import {
  buildResult,
  calibration,
  gradeObjective,
  needsSecondPass,
  outcomeFromRatio,
  weightedDimensionScore,
} from "@/lib/domain/scoring";
import { DIMENSIONS } from "@/lib/domain/constants";
import type { EvalItemOutput } from "@/lib/ai/schemas";
import { answer, evalOutput, evaluation, question, subtopic, topic } from "./helpers";

const dims = (scores: Partial<Record<string, number>>, applicable: Partial<Record<string, boolean>> = {}): EvalItemOutput["dimensions"] =>
  DIMENSIONS.map((d) => ({ key: d.key, applicable: applicable[d.key] ?? d.key in scores, score: scores[d.key] ?? 0, note: "" }));

describe("gradeObjective", () => {
  const single = question({ type: "mcq_single" });
  const multi = question({ type: "mcq_multi", correctOptionIds: ["a", "b", "c"], options: ["a", "b", "c", "d", "e"].map((id) => ({ id, text: id })) });

  it("single choice is all-or-nothing", () => {
    expect(gradeObjective(single, ["a"])).toBe(1);
    expect(gradeObjective(single, ["b"])).toBe(0);
    expect(gradeObjective(single, ["a", "b"])).toBe(0);
    expect(gradeObjective(single, [])).toBe(0);
  });
  it("misconception type also all-or-nothing", () => {
    expect(gradeObjective({ type: "misconception", correctOptionIds: ["c"] }, ["c"])).toBe(1);
  });
  it("multi-select gives partial credit and penalises wrong picks", () => {
    expect(gradeObjective(multi, ["a", "b", "c"])).toBe(1);
    expect(gradeObjective(multi, ["a", "b"])).toBeCloseTo(2 / 3);
    expect(gradeObjective(multi, ["a", "b", "d"])).toBeCloseTo(1 / 3);
    expect(gradeObjective(multi, ["d"])).toBe(0);
  });
  it("multi-select 'select everything' earns 0", () => {
    const m = question({ type: "mcq_multi", correctOptionIds: ["a", "b"] });
    expect(gradeObjective(m, ["a", "b", "c", "d"])).toBe(0);
  });
  it("missing key earns 0", () => {
    expect(gradeObjective({ type: "mcq_single", correctOptionIds: [] }, ["a"])).toBe(0);
  });
});

describe("weightedDimensionScore", () => {
  it("renormalises over applicable dimensions with default weights", () => {
    const r = weightedDimensionScore("scenario", dims({ technical_correctness: 1, conceptual_understanding: 0 }));
    expect(r.ratio).toBeCloseTo(0.3 / 0.5);
    expect(r.dimensions.filter((d) => d.applicable).map((d) => d.key)).toEqual(["technical_correctness", "conceptual_understanding"]);
  });
  it("ignores IRRELEVANT_DIMENSIONS for the type", () => {
    const all = Object.fromEntries(DIMENSIONS.map((d) => [d.key, 1]));
    const r = weightedDimensionScore("subjective", dims({ ...all, best_practices: 0 }));
    expect(r.ratio).toBe(1);
    expect(r.dimensions.find((d) => d.key === "best_practices")!.applicable).toBe(false);
    const co = weightedDimensionScore("code_output", dims({ technical_correctness: 1, practical_application: 0, best_practices: 0 }));
    expect(co.ratio).toBe(1);
  });
  it("uses rubric weights when given (dimensions absent from the rubric are excluded)", () => {
    const r = weightedDimensionScore(
      "scenario",
      dims({ technical_correctness: 1, reasoning_quality: 0, conceptual_understanding: 0 }),
      [
        { key: "technical_correctness", weight: 0.75 },
        { key: "reasoning_quality", weight: 0.25 },
      ],
    );
    expect(r.ratio).toBeCloseTo(0.75);
    expect(r.dimensions.find((d) => d.key === "conceptual_understanding")!.applicable).toBe(false);
  });
  it("falls back to technical correctness when nothing is applicable", () => {
    const r = weightedDimensionScore("scenario", dims({ technical_correctness: 0.4 }, { technical_correctness: false }));
    expect(r.ratio).toBeCloseTo(0.4);
  });
  it("clamps out-of-range scores", () => {
    const r = weightedDimensionScore("scenario", dims({ technical_correctness: 7 }));
    expect(r.ratio).toBe(1);
  });
});

describe("outcomeFromRatio", () => {
  it.each([
    [1, "correct"],
    [0.85, "correct"],
    [0.84, "partial"],
    [0.35, "partial"],
    [0.34, "incorrect"],
    [0, "incorrect"],
  ] as const)("%f → %s", (r, o) => expect(outcomeFromRatio(r)).toBe(o));
});

describe("needsSecondPass", () => {
  it("is false for a clean, consistent evaluation", () => {
    expect(needsSecondPass(evalOutput("x", 0.7, { uncertainty: 0.1 }), 0.7, 0.35)).toBe(false);
  });
  it("triggers on high uncertainty", () => {
    expect(needsSecondPass(evalOutput("x", 0.7, { uncertainty: 0.5 }), 0.7, 0.35)).toBe(true);
  });
  it("triggers on ambiguous / unreliable flags", () => {
    expect(needsSecondPass(evalOutput("x", 0.7, { flags: ["ambiguous_question"] }), 0.7, 0.35)).toBe(true);
    expect(needsSecondPass(evalOutput("x", 0.7, { flags: ["unreliable_evaluation"] }), 0.7, 0.35)).toBe(true);
  });
  it("triggers on internal inconsistency", () => {
    expect(needsSecondPass(evalOutput("x", 0.9, { misconceptions: ["m1", "m2"] }), 0.9, 0.35)).toBe(true);
    expect(needsSecondPass(evalOutput("x", 0.9, { incorrectPoints: ["i1", "i2"] }), 0.9, 0.35)).toBe(true);
    expect(needsSecondPass(evalOutput("x", 0.1, { correctPoints: ["c1", "c2", "c3"] }), 0.1, 0.35)).toBe(true);
  });
});

describe("buildResult", () => {
  const topics = [topic("t1"), topic("t2"), subtopic("st1", "t1"), subtopic("st2", "t1"), subtopic("st3", "t2"), subtopic("st4", "t2")];
  const q1 = question({ subtopicId: "st1", topicId: "t1", difficulty: "beginner" }); // max 1
  const q2 = question({ subtopicId: "st1", topicId: "t1", type: "subjective", difficulty: "intermediate" }); // max 2
  const q3 = question({ subtopicId: "st2", topicId: "t1", difficulty: "advanced" }); // max 3
  const q4 = question({ subtopicId: "st3", topicId: "t2", difficulty: "expert" }); // max 4
  const q5 = question({ subtopicId: "st3", topicId: "t2", difficulty: "beginner" }); // max 1
  const questions = [q1, q2, q3, q4, q5];
  const evaluations = [
    evaluation(q1, 1),
    evaluation(q2, 0.5),
    evaluation(q3, 0),
    evaluation(q4, 0, { outcome: "skipped" }),
    evaluation(q5, 0, { outcome: "dont_know" }),
  ];
  const answers = [answer(q1, { confidence: 3 }), answer(q2, { confidence: 1 }), answer(q3, { confidence: 3 }), answer(q5, { dontKnow: true, confidence: 3 })];
  const r = buildResult({ assessmentId: "a1", subjectId: "s1", formal: true, questions, evaluations, answers, topics });

  it("counts outcomes", () => {
    expect(r.counts).toEqual({ correct: 1, partial: 1, incorrect: 1, skipped: 1, dont_know: 1 });
    expect(r.attempted).toBe(3);
    expect(r.totalQuestions).toBe(5);
  });
  it("overallPct = totalScore / maxScore", () => {
    expect(r.maxScore).toBe(11);
    expect(r.totalScore).toBe(2); // 1*1 + 0.5*2
    expect(r.overallPct).toBeCloseTo((2 / 11) * 100, 1);
  });
  it("coverage counts subtopics with any non-skipped evaluation", () => {
    // st1, st2 and st3 (dont_know counts as evidence); st4 untested
    expect(r.coveredSubtopics).toBe(3);
    expect(r.totalSubtopics).toBe(4);
    expect(r.coveragePct).toBe(75);
  });
  it("buckets count skipped questions as 0 rather than excluding them", () => {
    const st3 = r.bySubtopic.find((b) => b.key === "st3")!;
    expect(st3.total).toBe(2);
    expect(st3.attempted).toBe(0);
    expect(st3.pct).toBe(0);
    const st1 = r.bySubtopic.find((b) => b.key === "st1")!;
    expect(st1.pct).toBe(75);
    const t2 = r.byTopic.find((b) => b.key === "t2")!;
    expect(t2.pct).toBe(0);
  });
  it("records an initial revision entry", () => {
    expect(r.revisions).toHaveLength(1);
    expect(r.revisions[0].reason).toBe("initial evaluation");
  });
  it("treats a question without evaluation as skipped", () => {
    const r2 = buildResult({ assessmentId: "a1", subjectId: "s1", formal: true, questions: [q1, q3], evaluations: [evaluation(q1, 1)], answers: [], topics });
    expect(r2.counts.skipped).toBe(1);
    expect(r2.maxScore).toBe(4);
  });
});

describe("calibration", () => {
  it("builds the confidence matrix and excludes don't-know/skipped", () => {
    const qa = question(); // high conf, correct
    const qb = question(); // high conf, wrong → overconfident
    const qc = question(); // low conf, correct → underconfident
    const qd = question(); // low conf, wrong
    const qe = question(); // dont know (high confidence recorded, must be ignored)
    const qf = question(); // skipped
    const qg = question(); // no confidence
    const rows = [
      { q: qa, e: evaluation(qa, 1), a: answer(qa, { confidence: 3 }) },
      { q: qb, e: evaluation(qb, 0), a: answer(qb, { confidence: 2 }) },
      { q: qc, e: evaluation(qc, 1), a: answer(qc, { confidence: 0 }) },
      { q: qd, e: evaluation(qd, 0), a: answer(qd, { confidence: 1 }) },
      { q: qe, e: evaluation(qe, 0, { outcome: "dont_know" }), a: answer(qe, { dontKnow: true, confidence: 3 }) },
      { q: qf, e: evaluation(qf, 0, { outcome: "skipped" }), a: undefined },
      { q: qg, e: evaluation(qg, 1), a: answer(qg) },
    ];
    const c = calibration(rows);
    expect(c.matrix).toEqual({ highCorrect: 1, highIncorrect: 1, lowCorrect: 1, lowIncorrect: 1 });
    expect(c.overconfidentQuestionIds).toEqual([qb.id]);
    expect(c.underconfidentQuestionIds).toEqual([qc.id]);
    expect(c.dontKnow).toBe(1);
    expect(c.noConfidence).toBe(1);
    expect(c.brier).not.toBeNull();
    expect(c.byLevel[3].count).toBe(1);
  });
});
