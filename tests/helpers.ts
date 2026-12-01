// Small factories shared by the unit tests.
import { DIMENSIONS, type Difficulty, type QuestionType } from "@/lib/domain/constants";
import type { EvalItemOutput, GeneratedQuestion, RubricOutput } from "@/lib/ai/schemas";
import type { Answer, Evaluation, MasteryEvidence, Question, TopicNode } from "@/lib/domain/types";
import { MAX_SCORE, outcomeFromRatio } from "@/lib/domain/scoring";

export const rubric = (over: Partial<RubricOutput> = {}): RubricOutput & { version: string } => ({
  keyPoints: [{ point: "key point", weight: 1 }],
  dimensions: [
    { key: "technical_correctness", weight: 0.6, criteria: "correct" },
    { key: "conceptual_understanding", weight: 0.4, criteria: "understands" },
  ],
  idealAnswer: "An ideal answer.",
  acceptableAlternatives: [],
  commonMisconceptions: ["a common misconception"],
  edgeCases: [],
  version: "rubric-v1",
  ...over,
});

let qn = 0;
export function question(over: Partial<Question> = {}): Question {
  qn++;
  const type = over.type ?? "mcq_single";
  const objective = type === "mcq_single" || type === "mcq_multi" || type === "misconception";
  return {
    id: `q${qn}`,
    assessmentId: "a1",
    subjectId: "s1",
    order: qn,
    slotId: `s${String(qn).padStart(3, "0")}`,
    topicId: "t1",
    subtopicId: "st1",
    type,
    difficulty: "intermediate",
    skill: "fundamentals",
    summary: `Question ${qn}`,
    fingerprint: [],
    prompt: "A sufficiently long prompt for the question under test?",
    code: null,
    codeLanguage: null,
    options: objective
      ? [
          { id: "a", text: "Option A" },
          { id: "b", text: "Option B" },
          { id: "c", text: "Option C" },
          { id: "d", text: "Option D" },
        ]
      : null,
    correctOptionIds: objective ? (type === "mcq_multi" ? ["a", "b"] : ["a"]) : null,
    explanation: "Because.",
    rubric: rubric(),
    model: "sarvam-105b",
    promptVersion: "test",
    createdAt: 0,
    ...over,
  };
}

export function answer(q: Pick<Question, "id" | "assessmentId">, over: Partial<Answer> = {}): Answer {
  return {
    id: q.id,
    assessmentId: q.assessmentId,
    questionId: q.id,
    text: "",
    code: "",
    selectedOptionIds: [],
    confidence: null,
    dontKnow: false,
    markedForReview: false,
    visited: true,
    timeSpentSeconds: 10,
    updatedAt: 0,
    ...over,
  };
}

export function evaluation(q: Question, ratio: number, over: Partial<Evaluation> = {}): Evaluation {
  const max = MAX_SCORE[q.difficulty];
  return {
    id: `e-${q.id}`,
    assessmentId: q.assessmentId,
    questionId: q.id,
    revision: 1,
    current: 1,
    score: ratio * max,
    maxScore: max,
    ratio,
    outcome: outcomeFromRatio(ratio),
    method: "deterministic",
    dimensions: [],
    correctPoints: [],
    incorrectPoints: [],
    missingConcepts: [],
    misconceptions: [],
    missedEdgeCases: [],
    justification: "",
    improvements: [],
    idealAnswer: "",
    relevantSubtopics: [],
    uncertainty: 0,
    flags: [],
    model: null,
    rubricVersion: "rubric-v1",
    evaluationVersion: "eval-v1",
    evaluatedAt: 0,
    ...over,
  };
}

let en = 0;
export function evidence(over: Partial<MasteryEvidence> = {}): MasteryEvidence {
  en++;
  return {
    id: `ev${en}`,
    subjectId: "s1",
    topicId: "t1",
    subtopicId: "st1",
    assessmentId: "a1",
    questionId: `q-ev${en}`,
    type: "mcq_single",
    difficulty: "intermediate",
    ratio: 1,
    outcome: "correct",
    confidence: null,
    formal: 1,
    retest: 0,
    misconceptions: [],
    missingConcepts: [],
    at: Date.now(),
    ...over,
  };
}

export function topic(id: string, over: Partial<TopicNode> = {}): TopicNode {
  return {
    id,
    subjectId: "s1",
    parentId: null,
    level: 1,
    name: id,
    key: id,
    importance: 2,
    prerequisites: [],
    productionCritical: false,
    order: 0,
    createdAt: 0,
    ...over,
  };
}
export const subtopic = (id: string, parentId: string, over: Partial<TopicNode> = {}) => topic(id, { parentId, level: 2, ...over });

/** An evaluator output where every dimension gets the same score. */
export function evalOutput(itemId: string, score: number, over: Partial<EvalItemOutput> = {}): EvalItemOutput {
  return {
    itemId,
    dimensions: DIMENSIONS.map((d) => ({ key: d.key, applicable: true, score, note: "" })),
    correctPoints: [],
    incorrectPoints: [],
    missingConcepts: [],
    misconceptions: [],
    missedEdgeCases: [],
    justification: "ok",
    improvements: [],
    idealAnswer: "ideal",
    relevantSubtopics: [],
    uncertainty: 0.1,
    flags: [],
    ...over,
  };
}

export function generated(type: QuestionType, over: Partial<GeneratedQuestion> = {}): GeneratedQuestion {
  const objective = type === "mcq_single" || type === "mcq_multi" || type === "misconception";
  return {
    slotId: "s001",
    summary: "summary",
    prompt: "Which statement about the topic under test is correct here?",
    code: null,
    codeLanguage: null,
    options: objective
      ? [
          { id: "a", text: "First" },
          { id: "b", text: "Second" },
          { id: "c", text: "Third" },
          { id: "d", text: "Fourth" },
        ]
      : null,
    correctOptionIds: objective ? (type === "mcq_multi" ? ["a", "b"] : ["a"]) : null,
    explanation: "Because.",
    rubric: (({ version: _v, ...r }) => r)(rubric()),
    ...over,
  };
}

export const DAY = 86_400_000;
export type { Difficulty };
