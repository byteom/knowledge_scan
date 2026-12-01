// End-to-end pipeline test: real client orchestrators + IndexedDB (fake-indexeddb) + real Next.js
// route handlers (dev server) + a mock Sarvam upstream. Run with `npm run test:e2e`
// (which starts the mock and a dev server pointed at it).
import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMockSarvam, type MockStats } from "./mock-sarvam";

const APP = process.env.E2E_APP_URL ?? "http://localhost:3100";
const MOCK_PORT = Number(process.env.E2E_MOCK_PORT ?? 4010);

let mock: { close: () => Promise<void>; stats: MockStats };
const realFetch = globalThis.fetch;

beforeAll(async () => {
  mock = await startMockSarvam(MOCK_PORT);
  // The browser code calls relative URLs; point them at the dev server.
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    realFetch(typeof input === "string" && input.startsWith("/") ? `${APP}${input}` : input, init)) as typeof fetch;
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  await mock?.close();
});

const waitFor = async (fn: () => Promise<boolean>, ms = 120_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("timed out");
};

describe("assessment pipeline (mock AI)", () => {
  it("generates, records answers, evaluates, and builds the knowledge profile", async () => {
    const { db } = await import("@/lib/db");
    const { createAssessment, runGeneration, orderedQuestions } = await import("@/lib/client/generation");
    const { submitAssessment } = await import("@/lib/client/evaluation");
    const { isObjective } = await import("@/lib/domain/constants");

    await expect(
      createAssessment({ subjectName: "Mock DB", focusTopics: [], experience: "3-5 years", difficulty: "mixed", questionCount: 10, typePreferences: [], language: "English", durationMinutes: null, mode: "full", targetSubtopicIds: [] }),
    ).rejects.toThrow(/at least 20/);

    const id = await createAssessment({
      subjectName: "Mock DB",
      focusTopics: [],
      experience: "3-5 years",
      difficulty: "mixed",
      questionCount: 24,
      typePreferences: [],
      language: "English",
      durationMinutes: null,
      mode: "full",
      targetSubtopicIds: [],
    });
    await runGeneration(id);
    let a = (await db.assessments.get(id))!;
    expect(a.generation.state, a.generation.lastError).toBe("done");
    const questions = await orderedQuestions(id);
    expect(questions).toHaveLength(24); // exact count despite a 429 and a validator rejection
    expect(new Set(questions.map((q) => q.order)).size).toBe(24);
    expect(mock.stats.rateLimited).toBe(1);
    expect(mock.stats.rejectedOnce.has("s003")).toBe(true);

    // Re-running generation is a no-op (no extra AI calls).
    const genCalls = mock.stats.calls.generate;
    await runGeneration(id);
    expect(mock.stats.calls.generate).toBe(genCalls);

    // Answer: correct/wrong MCQs, good/partial/poor text, one "don't know", one skipped.
    await db.assessments.update(id, { status: "in_progress", startedAt: Date.now() });
    let i = 0;
    for (const q of questions) {
      i++;
      if (i === 24) continue; // skipped
      const base = { id: q.id, assessmentId: id, questionId: q.id, text: "", code: "", selectedOptionIds: [] as string[], confidence: 2 as const, dontKnow: false, markedForReview: false, visited: true, timeSpentSeconds: 10, updatedAt: Date.now() };
      if (i === 23) await db.answers.put({ ...base, confidence: null, dontKnow: true });
      else if (isObjective(q.type)) await db.answers.put({ ...base, selectedOptionIds: i % 2 ? (q.correctOptionIds ?? []) : ["d"] });
      else await db.answers.put({ ...base, text: i % 3 === 0 ? "I explain the mechanism and the trade-off." : i % 3 === 1 ? "A partial idea only." : "No clue really, something wrong.", confidence: i % 3 === 2 ? 3 : 1 });
    }

    await submitAssessment(id);
    await submitAssessment(id); // idempotent double-submit
    await waitFor(async () => (await db.assessments.get(id))?.analysisStatus === "done");

    a = (await db.assessments.get(id))!;
    expect(a.status).toBe("completed");
    const evals = await db.evaluations.where("[assessmentId+current]").equals([id, 1]).toArray();
    expect(evals).toHaveLength(24);
    expect(new Set(evals.map((e) => e.questionId)).size).toBe(24); // no duplicate evaluations
    expect(evals.some((e) => e.method === "ai_two_pass")).toBe(true);
    expect(mock.stats.invalidJson).toBe(1); // the repair path was exercised

    const r = (await db.results.get(id))!;
    expect(r.counts.skipped).toBe(1);
    expect(r.counts.dont_know).toBe(1);
    expect(r.counts.correct + r.counts.partial + r.counts.incorrect).toBe(22);
    expect(r.overallPct).toBeGreaterThan(0);
    expect(r.overallPct).toBeLessThan(100);
    expect(r.analysis?.summary).toBe("Mock summary.");

    expect(await db.evidence.where("assessmentId").equals(id).count()).toBe(23); // skipped excluded
    expect(await db.revisions.count()).toBeGreaterThan(0);
    const gaps = await db.gaps.toArray();
    expect(gaps.length).toBeGreaterThan(0);
    expect(gaps.some((g) => g.whatToLearn.length > 0)).toBe(true);
    expect(await db.plans.get(id)).toBeTruthy();
    expect(await db.aiUsage.count()).toBeGreaterThan(0);
  }, 180_000);

  it("stops generation midway, keeps generated questions, and still evaluates", async () => {
    const { db } = await import("@/lib/db");
    const { createAssessment, runGeneration, stopGeneration, orderedQuestions } = await import("@/lib/client/generation");
    const { submitAssessment } = await import("@/lib/client/evaluation");

    mock.stats.generateDelayMs = 400;
    const id = await createAssessment({
      subjectName: "Mock DB",
      focusTopics: [],
      experience: "3-5 years",
      difficulty: "mixed",
      questionCount: 60,
      typePreferences: [],
      language: "English",
      durationMinutes: null,
      mode: "full",
      targetSubtopicIds: [],
    });
    const running = runGeneration(id);
    await waitFor(async () => ((await db.assessments.get(id))?.generation.generated ?? 0) >= 5, 30_000);
    const { kept, formal } = await stopGeneration(id);
    await running;
    mock.stats.generateDelayMs = 0;

    expect(kept).toBeGreaterThanOrEqual(5);
    expect(kept).toBeLessThan(60);
    expect(formal).toBe(kept >= 20);
    const a = (await db.assessments.get(id))!;
    expect(a.generation.state).toBe("done");
    expect(a.generation.stoppedEarly?.requested).toBe(60);
    expect(a.blueprint).toHaveLength(kept);
    expect(a.evaluation.target).toBe(kept);

    // Late batches that were in flight must not add questions after the stop.
    await new Promise((r) => setTimeout(r, 600));
    const qs = await orderedQuestions(id);
    expect(qs).toHaveLength(kept);
    expect(qs.map((q) => q.order)).toEqual([...Array(kept).keys()]); // contiguous after compaction

    // Restarting generation is a no-op once stopped.
    const before = mock.stats.calls.generate;
    await runGeneration(id);
    expect(mock.stats.calls.generate).toBe(before);

    await db.assessments.update(id, { status: "in_progress", startedAt: Date.now() });
    await submitAssessment(id);
    await waitFor(async () => (await db.assessments.get(id))?.status === "completed");
    expect(await db.evaluations.where("[assessmentId+current]").equals([id, 1]).count()).toBe(kept);
  }, 120_000);
});
