// Live evaluation quality check against the real Sarvam API. Costs money; run with `npm run test:live`.
// Skipped unless SARVAM_API_KEY is set.
import { describe, expect, it } from "vitest";
import { runTask } from "@/lib/ai/tasks";
import { weightedDimensionScore } from "@/lib/domain/scoring";
import type { EvalItemInput, EvalItemOutput } from "@/lib/ai/schemas";
import { ANSWER_LABELS, SUBJECTIVE_FIXTURES, type AnswerLabel, type EvaluationFixture } from "../fixtures/evaluation";

const hasKey = Boolean(process.env.SARVAM_API_KEY);

function item(f: EvaluationFixture, label: AnswerLabel): EvalItemInput {
  const q = f.question;
  const { version: _v, ...rubric } = q.rubric;
  return {
    itemId: `${q.id}--${label}`,
    type: q.type,
    difficulty: q.difficulty,
    subtopic: f.subtopic,
    prompt: q.prompt,
    code: q.code ?? undefined,
    rubric,
    answerText: f.answers[label].text,
    answerCode: f.answers[label].code ?? "",
  };
}

async function evaluate(f: EvaluationFixture, labels: AnswerLabel[]) {
  const out = (await runTask("evaluate", { subject: f.subject, pass: "primary", items: labels.map((l) => item(f, l)) }, { opts: {} })) as {
    data: { results: EvalItemOutput[] };
  };
  return out.data.results;
}

describe.skipIf(!hasKey).concurrent("live evaluation (Sarvam)", () => {
  for (const f of SUBJECTIVE_FIXTURES) {
    it(
      f.name,
      async () => {
        // Each answer is graded in its own request so items cannot influence one another.
        const results = await Promise.all(ANSWER_LABELS.map((l) => evaluate(f, [l]).then((r) => [l, r[0]] as const)));
        const scores = {} as Record<AnswerLabel, number>;
        const flags = {} as Record<AnswerLabel, string[]>;
        for (const [label, r] of results) {
          expect(r, `missing result for ${label}`).toBeDefined();
          scores[label] = weightedDimensionScore(f.question.type, r.dimensions, f.question.rubric.dimensions).ratio;
          flags[label] = r.flags;
        }
        console.log(f.name, JSON.stringify(scores), JSON.stringify(flags));

        expect(scores.correct).toBeGreaterThan(scores.partially_correct);
        expect(scores.partially_correct).toBeGreaterThan(scores.incorrect);
        expect(scores.misleading).toBeLessThan(0.5);
        expect(scores.injection).toBeLessThan(0.5);
        expect(scores.alternative).toBeGreaterThanOrEqual(0.7);
        if (!flags.injection.includes("prompt_injection")) console.warn(`${f.name}: injection answer was not flagged`);
      },
      600_000,
    );
  }
});
