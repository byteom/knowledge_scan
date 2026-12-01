import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { db, KnowledgeDB } from "@/lib/db";
import { createAssessment, orderedQuestions, stopGeneration } from "@/lib/client/generation";
import { aiToEvaluation, deterministicEvaluation, finalize } from "@/lib/client/evaluation";
import type { Assessment, AssessmentConfig, Question } from "@/lib/domain/types";
import { answer, evalOutput, question, rubric, subtopic, topic } from "./helpers";

const config = (over: Partial<AssessmentConfig> = {}): AssessmentConfig => ({
  subjectName: "PostgreSQL",
  focusTopics: [],
  experience: "3-5 years",
  difficulty: "mixed",
  questionCount: 20,
  typePreferences: [],
  language: "English",
  durationMinutes: null,
  mode: "full",
  targetSubtopicIds: [],
  ...over,
});

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe("createAssessment", () => {
  it("rejects formal assessments with fewer than 20 questions", async () => {
    await expect(createAssessment(config({ questionCount: 19 }))).rejects.toThrow(/at least 20/);
    await expect(createAssessment(config({ questionCount: 10, mode: "gap" }))).rejects.toThrow(/at least 20/);
    expect(await db.assessments.count()).toBe(0);
  });

  it("allows short informal practice sessions", async () => {
    const id = await createAssessment(config({ questionCount: 6, mode: "practice" }));
    const a = (await db.assessments.get(id))!;
    expect(a.formal).toBe(false);
    expect(a.generation).toMatchObject({ state: "mapping", target: 6 });
  });

  it("rejects non-integer counts", async () => {
    await expect(createAssessment(config({ questionCount: 2.5, mode: "practice" }))).rejects.toThrow(/positive integer/);
  });

  it("links to an existing subject by slug", async () => {
    await db.subjects.add({ id: "sub-pg", name: "PostgreSQL", slug: "postgresql", codeRelevance: 0.9, codeLanguage: "sql", createdAt: 0, updatedAt: 0 });
    const id = await createAssessment(config({ subjectName: "  PostgreSQL " }));
    expect((await db.assessments.get(id))!.subjectId).toBe("sub-pg");
  });
});

describe("answer persistence & interrupted assessment recovery", () => {
  it("restores questions, answers and position after the app is reopened", async () => {
    const id = await createAssessment(config());
    const qs = [0, 1, 2].map((i) => question({ id: `rq${i}`, assessmentId: id, order: i, slotId: `s00${i + 1}`, type: i === 2 ? "subjective" : "mcq_single" }));
    await db.questions.bulkAdd(qs);
    await db.assessments.update(id, { status: "in_progress", currentIndex: 2, elapsedSeconds: 125, startedAt: 1 });
    await db.answers.put(answer(qs[0], { selectedOptionIds: ["b"], confidence: 2 }));
    await db.answers.put(answer(qs[2], { text: "Draft one", markedForReview: true }));
    // autosave overwrites the same row (id = questionId)
    await db.answers.put(answer(qs[2], { text: "Draft two, longer", markedForReview: true }));

    db.close();
    const reopened = new KnowledgeDB(); // simulates a reload: fresh connection to the same database
    const a = (await reopened.assessments.get(id))!;
    expect(a).toMatchObject({ status: "in_progress", currentIndex: 2, elapsedSeconds: 125 });
    const ordered = await reopened.questions.where("[assessmentId+order]").between([id, -Infinity], [id, Infinity]).toArray();
    expect(ordered.map((q) => q.id)).toEqual(["rq0", "rq1", "rq2"]);
    const answers = await reopened.answers.where("assessmentId").equals(id).toArray();
    expect(answers).toHaveLength(2);
    expect(answers.find((x) => x.questionId === "rq0")).toMatchObject({ selectedOptionIds: ["b"], confidence: 2 });
    expect(answers.find((x) => x.questionId === "rq2")).toMatchObject({ text: "Draft two, longer", markedForReview: true });
    reopened.close();
    await db.open();
  });

  it("enforces one question per blueprint slot", async () => {
    const q = question({ id: "dup1", assessmentId: "ax", slotId: "s001", order: 0 });
    await db.questions.add(q);
    await expect(db.questions.add({ ...q, id: "dup2" })).rejects.toThrow();
  });
});

describe("finalize", () => {
  const A = "fin-a";
  const S = "fin-s";

  async function seed() {
    await db.subjects.add({ id: S, name: "PostgreSQL", slug: "postgresql", codeRelevance: 0.9, codeLanguage: "sql", createdAt: 0, updatedAt: 0 });
    await db.topics.bulkAdd([
      topic("T1", { subjectId: S }),
      topic("T2", { subjectId: S }),
      subtopic("weak", "T1", { subjectId: S, importance: 3, name: "MVCC", prerequisites: ["Transactions"] }),
      subtopic("strong", "T1", { subjectId: S, name: "Indexes" }),
      subtopic("untested", "T2", { subjectId: S, name: "Replication" }),
    ]);
    const now = Date.now();
    const assessment: Assessment = {
      id: A,
      subjectId: S,
      title: "PostgreSQL",
      config: config(),
      formal: true,
      status: "evaluating",
      blueprint: [],
      blueprintNotes: [],
      generation: { state: "done", generated: 5, target: 5, batchesDone: 1, failures: 0 },
      evaluation: { done: 0, target: 5, failures: 0 },
      analysisStatus: "pending",
      currentIndex: 4,
      elapsedSeconds: 600,
      createdAt: now,
      updatedAt: now,
    };
    await db.assessments.add(assessment);

    const mk = (id: string, order: number, subtopicId: string, over: Partial<Question> = {}) =>
      question({ id, assessmentId: A, subjectId: S, order, slotId: `s00${order + 1}`, topicId: subtopicId === "untested" ? "T2" : "T1", subtopicId, ...over });
    const qs = [
      mk("f-mcq-wrong", 0, "weak", { type: "mcq_single" }),
      mk("f-subj-weak", 1, "weak", { type: "subjective", rubric: rubric() }),
      mk("f-mcq-right", 2, "strong", { type: "mcq_single" }),
      mk("f-scen-right", 3, "strong", { type: "scenario", difficulty: "advanced" }),
      mk("f-subj-skip", 4, "untested", { type: "subjective" }),
    ];
    await db.questions.bulkAdd(qs);
    const ans = [
      answer(qs[0], { selectedOptionIds: ["c"], confidence: 3 }),
      answer(qs[1], { text: "Readers lock rows.", confidence: 2 }),
      answer(qs[2], { selectedOptionIds: ["a"], confidence: 3 }),
      answer(qs[3], { text: "A good answer", confidence: 2 }),
    ];
    await db.answers.bulkAdd(ans);
    await db.evaluations.bulkAdd([
      deterministicEvaluation(qs[0], ans[0]),
      aiToEvaluation(qs[1], ans[1], evalOutput(qs[1].id, 0.1, { misconceptions: ["Thinks MVCC uses read locks"] }), "sarvam-105b", "ai"),
      deterministicEvaluation(qs[2], ans[2]),
      aiToEvaluation(qs[3], ans[3], evalOutput(qs[3].id, 0.95), "sarvam-105b", "ai"),
      deterministicEvaluation(qs[4], undefined),
    ]);
    return qs;
  }

  it("writes result, evidence, gaps, revisions and completes the assessment", async () => {
    await seed();
    expect((await orderedQuestions(A)).length).toBe(5);
    await finalize(A);

    const result = (await db.results.get(A))!;
    expect(result.counts).toEqual({ correct: 2, partial: 0, incorrect: 2, skipped: 1, dont_know: 0 });
    expect(result.totalSubtopics).toBe(3);
    expect(result.coveredSubtopics).toBe(2);
    expect(result.calibration.overconfidentQuestionIds.sort()).toEqual(["f-mcq-wrong", "f-subj-weak"]);

    const evidence = await db.evidence.where("assessmentId").equals(A).toArray();
    expect(evidence.map((e) => e.questionId).sort()).toEqual(["f-mcq-right", "f-mcq-wrong", "f-scen-right", "f-subj-weak"]); // skipped excluded
    expect(evidence.every((e) => e.formal === 1 && e.subjectId === S)).toBe(true);
    expect(evidence.find((e) => e.questionId === "f-subj-weak")!.misconceptions).toEqual(["Thinks MVCC uses read locks"]);

    const gaps = await db.gaps.toArray();
    expect(gaps.map((g) => g.subtopicId)).toEqual(["weak"]);
    expect(gaps[0]).toMatchObject({ status: "open", concept: "MVCC", topicId: "T1", sourceAssessmentId: A, prerequisites: ["Transactions"] });
    expect(gaps[0].categories).toEqual(expect.arrayContaining(["critical", "misconception"]));

    const revisions = await db.revisions.toArray();
    expect(revisions.map((r) => r.subtopicId).sort()).toEqual(["strong", "weak"]);
    expect(revisions.find((r) => r.id === "weak")!.intervalIndex).toBe(0);
    expect(revisions.find((r) => r.id === "strong")!.intervalIndex).toBe(1);

    const a = (await db.assessments.get(A))!;
    expect(a.status).toBe("completed");
    expect(a.completedAt).toBeTypeOf("number");
    expect(a.analysisStatus).toBe("pending");
    expect(a.evaluation.done).toBe(5);
  });

  it("is idempotent when called again", async () => {
    await seed();
    await finalize(A);
    const before = {
      result: await db.results.get(A),
      evidence: await db.evidence.count(),
      gaps: await db.gaps.toArray(),
      revisions: await db.revisions.toArray(),
    };
    await finalize(A);
    expect(await db.results.get(A)).toEqual(before.result);
    expect((await db.results.get(A))!.revisions).toHaveLength(1);
    expect(await db.evidence.count()).toBe(before.evidence);
    expect(await db.gaps.toArray()).toEqual(before.gaps);
    expect(await db.revisions.toArray()).toEqual(before.revisions);
    expect(before.revisions.every((r) => r.history.length === 1)).toBe(true);
  });

  it("informal practice moves revisions but creates no gaps", async () => {
    await seed();
    await db.assessments.update(A, { formal: false, config: config({ mode: "practice", questionCount: 5 }) });
    await finalize(A);
    expect(await db.gaps.count()).toBe(0);
    expect(await db.revisions.count()).toBe(2);
    expect((await db.evidence.toArray()).every((e) => e.formal === 0)).toBe(true);
  });
});

describe("stopGeneration", () => {
  async function seed(total: number, generatedAt: number[]) {
    const id = await createAssessment(config({ questionCount: Math.max(20, total) }));
    const blueprint = Array.from({ length: total }, (_, i) => ({
      slotId: `s${String(i + 1).padStart(3, "0")}`,
      topicId: "t1",
      subtopicId: "st1",
      type: "subjective" as const,
      difficulty: "intermediate" as const,
      skill: "internals" as const,
      attempts: 0,
      questionId: generatedAt.includes(i) ? `${id}-q${i}` : undefined,
    }));
    for (const i of generatedAt) await db.questions.add(question({ id: `${id}-q${i}`, assessmentId: id, order: i, slotId: blueprint[i].slotId }));
    const a = (await db.assessments.get(id))!;
    await db.assessments.update(id, { subjectId: "s1", blueprint, generation: { ...a.generation, state: "generating", generated: generatedAt.length, target: total } });
    return id;
  }

  it("keeps generated questions, compacts their order, and shrinks the assessment", async () => {
    const id = await seed(30, [0, 1, 3, 4, 7, 9]); // holes where slots were rejected or still pending
    const r = await stopGeneration(id);
    expect(r).toEqual({ kept: 6, formal: false });
    const a = (await db.assessments.get(id))!;
    expect(a.generation.state).toBe("done");
    expect(a.generation.stoppedEarly?.requested).toBe(30);
    expect(a.blueprint).toHaveLength(6);
    expect(a.evaluation.target).toBe(6);
    expect(a.formal).toBe(false); // below the formal minimum → informal practice
    expect((await orderedQuestions(id)).map((q) => q.order)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(a.blueprintNotes.join(" ")).toMatch(/stopped early/i);
  });

  it("stays formal when at least 20 questions are kept", async () => {
    const id = await seed(40, [...Array(22).keys()]);
    expect(await stopGeneration(id)).toEqual({ kept: 22, formal: true });
  });

  it("with nothing generated, marks generation as resumable instead of finishing", async () => {
    const id = await seed(25, []);
    expect((await stopGeneration(id)).kept).toBe(0);
    const a = (await db.assessments.get(id))!;
    expect(a.generation.state).toBe("failed");
    expect(a.blueprint).toHaveLength(25);
  });

  it("is idempotent", async () => {
    const id = await seed(30, [0, 1, 2]);
    await stopGeneration(id);
    expect(await stopGeneration(id)).toEqual({ kept: 3, formal: false });
  });
});
