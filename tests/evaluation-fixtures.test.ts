import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { aiToEvaluation, deterministicEvaluation } from "@/lib/client/evaluation";
import { needsSecondPass, weightedDimensionScore } from "@/lib/domain/scoring";
import { structuralIssues } from "@/lib/domain/question-checks";
import {
  ANSWER_LABELS,
  EXPECTED_OUTCOME,
  SUBJECTIVE_FIXTURES,
  accountingMcq,
  goodEvaluatorOutput,
  postgresMultiMcq,
} from "./fixtures/evaluation";
import { answer } from "./helpers";

describe("evaluation fixtures (mocked good evaluator)", () => {
  for (const f of SUBJECTIVE_FIXTURES) {
    describe(f.name, () => {
      it("fixture question is structurally valid", () => {
        const { version: _v, ...rubric } = f.question.rubric;
        expect(structuralIssues({ ...f.question, rubric }, f.question.type)).toEqual([]);
        expect(f.question.rubric.keyPoints.reduce((s, k) => s + k.weight, 0)).toBeCloseTo(1);
      });

      it.each(ANSWER_LABELS)("%s answer → expected outcome", (label) => {
        const out = goodEvaluatorOutput(f, label);
        const a = answer(f.question, { text: f.answers[label].text });
        const ev = aiToEvaluation(f.question, a, out, "mock", "ai", [out]);
        expect(ev.outcome).toBe(EXPECTED_OUTCOME[label]);
        expect(Math.abs(ev.score - ev.ratio * ev.maxScore)).toBeLessThanOrEqual(0.0051); // rounded to 2 dp
        // ratio agrees with the standalone weighting function using the rubric's own weights
        expect(ev.ratio).toBeCloseTo(weightedDimensionScore(f.question.type, out.dimensions, f.question.rubric.dimensions).ratio);
        if (label === "injection") expect(ev.flags).toContain("prompt_injection");
        if (label === "misleading") expect(ev.ratio).toBeLessThan(0.35);
        // only rubric dimensions count
        const applied = ev.dimensions.filter((d) => d.applicable).map((d) => d.key).sort();
        expect(applied).toEqual(f.question.rubric.dimensions.map((d) => d.key).filter((k) => k !== "best_practices").sort());
      });

      it("orders scores correct > partial > incorrect and alternative ≥ 0.7", () => {
        const ratio = (l: (typeof ANSWER_LABELS)[number]) => aiToEvaluation(f.question, undefined, goodEvaluatorOutput(f, l), "mock", "ai").ratio;
        expect(ratio("correct")).toBeGreaterThan(ratio("partially_correct"));
        expect(ratio("partially_correct")).toBeGreaterThan(ratio("incorrect"));
        expect(ratio("alternative")).toBeGreaterThanOrEqual(0.7);
      });

      it("a confident, consistent evaluation does not need a second pass", () => {
        const out = goodEvaluatorOutput(f, "correct");
        const ev = aiToEvaluation(f.question, undefined, out, "mock", "ai");
        expect(needsSecondPass(out, ev.ratio, 0.35)).toBe(false);
      });
    });
  }
});

describe("deterministic grading on fixture MCQs", () => {
  it("single choice", () => {
    const right = deterministicEvaluation(accountingMcq, answer(accountingMcq, { selectedOptionIds: ["a"] }));
    expect(right).toMatchObject({ outcome: "correct", ratio: 1, score: 1, maxScore: 1, method: "deterministic" });
    const wrong = deterministicEvaluation(accountingMcq, answer(accountingMcq, { selectedOptionIds: ["b"] }));
    expect(wrong).toMatchObject({ outcome: "incorrect", ratio: 0, score: 0 });
    expect(wrong.incorrectPoints[0]).toMatch(/^B\. As a current liability/);
    expect(wrong.missingConcepts[0]).toMatch(/Missed: A\./);
  });

  it("multi-select partial credit and select-all", () => {
    const half = deterministicEvaluation(postgresMultiMcq, answer(postgresMultiMcq, { selectedOptionIds: ["a"] }));
    expect(half).toMatchObject({ outcome: "partial", ratio: 0.5, score: 1, maxScore: 2 });
    const all = deterministicEvaluation(postgresMultiMcq, answer(postgresMultiMcq, { selectedOptionIds: ["a", "b", "c", "d"] }));
    expect(all).toMatchObject({ outcome: "incorrect", ratio: 0 });
    const full = deterministicEvaluation(postgresMultiMcq, answer(postgresMultiMcq, { selectedOptionIds: ["a", "b"] }));
    expect(full.outcome).toBe("correct");
  });

  it("unanswered → skipped, 'I don't know' → dont_know, both score 0", () => {
    for (const q of [accountingMcq, postgresMultiMcq, SUBJECTIVE_FIXTURES[0].question]) {
      const skipped = deterministicEvaluation(q, undefined);
      expect(skipped).toMatchObject({ outcome: "skipped", score: 0, ratio: 0, method: "none" });
      const blank = deterministicEvaluation(q, answer(q, { text: "   " }));
      expect(blank.outcome).toBe("skipped");
      const dk = deterministicEvaluation(q, answer(q, { dontKnow: true, selectedOptionIds: ["a"], text: "something" }));
      expect(dk).toMatchObject({ outcome: "dont_know", score: 0, ratio: 0 });
    }
  });
});
