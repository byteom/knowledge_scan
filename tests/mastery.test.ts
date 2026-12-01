import { describe, expect, it } from "vitest";
import { computeSubtopicMastery, detectGaps, evidenceLevel, nextRevision, summarizeSubject, type SubtopicMastery } from "@/lib/domain/mastery";
import { REVISION_INTERVALS_DAYS } from "@/lib/domain/constants";
import type { RevisionItem } from "@/lib/domain/types";
import { DAY, evidence, question, subtopic, topic } from "./helpers";

const NOW = Date.UTC(2026, 11, 1);

/** Five varied pieces of evidence: 2 difficulties, objective + subjective + practical. */
const varied = (ratio: number, over: Parameters<typeof evidence>[0] = {}) => [
  evidence({ type: "mcq_single", difficulty: "intermediate", ratio, at: NOW, ...over }),
  evidence({ type: "subjective", difficulty: "intermediate", ratio, at: NOW, ...over }),
  evidence({ type: "scenario", difficulty: "advanced", ratio, at: NOW, ...over }),
  evidence({ type: "edge_case", difficulty: "advanced", ratio, at: NOW, ...over }),
  evidence({ type: "mcq_multi", difficulty: "intermediate", ratio, at: NOW, ...over }),
];

describe("computeSubtopicMastery", () => {
  it("no evidence → Not Assessed (estimate null, level none), never 0", () => {
    const m = computeSubtopicMastery("st1", [], { now: NOW });
    expect(m.estimate).toBeNull();
    expect(m.level).toBe("none");
    expect(m.classification).toBeNull();
    expect(m.tone).toBe("neutral");
  });

  it("a single correct MCQ is insufficient for a classification", () => {
    const m = computeSubtopicMastery("st1", [evidence({ ratio: 1, at: NOW })], { now: NOW });
    expect(m.estimate).toBe(100);
    expect(m.level).toBe("insufficient");
    expect(m.classification).toBeNull();
  });

  it("varied evidence yields a classification", () => {
    const m = computeSubtopicMastery("st1", varied(0.5), { now: NOW });
    expect(m.level).toBe("moderate");
    expect(m.estimate).toBe(50);
    expect(m.classification).toBe("Partial understanding");
    expect(m.tone).toBe("amber");
  });

  it("caps ≥91 to 'Strong understanding' without two assessments and hard practical evidence", () => {
    const m = computeSubtopicMastery("st1", varied(1), { now: NOW });
    expect(m.estimate).toBe(100);
    expect(m.classification).toBe("Strong understanding");
    expect(m.capped).toBe(true);
  });

  it("awards 'Demonstrated mastery' with two assessments and advanced practical evidence", () => {
    const ev = [...varied(1, { assessmentId: "a1" }), ...varied(1, { assessmentId: "a2" })];
    const m = computeSubtopicMastery("st1", ev, { now: NOW });
    expect(m.classification).toBe("Demonstrated mastery");
    expect(m.capped).toBe(false);
    expect(m.assessments).toBe(2);
    expect(m.history).toHaveLength(2);
  });

  it("weights recent evidence more heavily", () => {
    const old = evidence({ type: "subjective", ratio: 0, at: NOW - 240 * DAY });
    const recent = evidence({ type: "subjective", ratio: 1, at: NOW });
    const m = computeSubtopicMastery("st1", [old, recent], { now: NOW });
    expect(m.estimate!).toBeGreaterThan(75); // half-life 120d → weights 1 vs 0.25 → 80
    const same = computeSubtopicMastery("st1", [{ ...old, at: NOW }, recent], { now: NOW });
    expect(same.estimate).toBe(50);
  });

  it("ignores informal (practice) evidence", () => {
    const m = computeSubtopicMastery("st1", varied(1, { formal: 0 }), { now: NOW });
    expect(m.estimate).toBeNull();
    expect(m.level).toBe("none");
  });

  it("ignores evidence for other subtopics", () => {
    expect(computeSubtopicMastery("st2", varied(1), { now: NOW }).estimate).toBeNull();
  });
});

describe("evidenceLevel", () => {
  it("objective-only evidence stays insufficient", () => {
    expect(evidenceLevel([evidence(), evidence({ difficulty: "advanced" }), evidence({ type: "mcq_multi" }), evidence()])).toBe("insufficient");
  });
});

describe("summarizeSubject", () => {
  const subs = Array.from({ length: 10 }, (_, i) => subtopic(`st${i}`, "t1"));
  const topics = [topic("t1"), ...subs];
  const mastery = (id: string, estimate: number | null, classification: string | null): SubtopicMastery => ({
    ...computeSubtopicMastery(id, [], { now: NOW }),
    estimate,
    classification,
  });

  it("returns overall null when coverage < 30%", () => {
    const m = new Map([
      ["st0", mastery("st0", 80, "Good understanding")],
      ["st1", mastery("st1", 40, "Weak")],
    ]);
    const s = summarizeSubject(topics, m);
    expect(s.overall).toBeNull();
    expect(s.provisional).toBe(60);
    expect(s.coveragePct).toBe(20);
    expect(s.reason).toMatch(/30%/);
  });

  it("returns an overall score with enough classified coverage", () => {
    const m = new Map(["st0", "st1", "st2", "st3"].map((id, i) => [id, mastery(id, 50 + i * 10, "x")]));
    m.set("st4", mastery("st4", null, null));
    const s = summarizeSubject(topics, m);
    expect(s.overall).toBe(65);
    expect(s.assessed).toBe(4);
    expect(s.classified).toBe(4);
  });
});

describe("detectGaps", () => {
  const sub = subtopic("st1", "t1", { importance: 3 });
  const subs = [sub, subtopic("st2", "t1")];

  it("one missed MCQ alone is not a gap", () => {
    const q = question({ subtopicId: "st1" });
    const ev = [evidence({ questionId: q.id, ratio: 0, outcome: "incorrect" })];
    expect(detectGaps({ assessmentEvidence: ev, questions: [q], masteries: new Map(), subtopics: subs })).toEqual([]);
  });

  it("a high-confidence wrong answer is a misconception gap; importance 3 → critical", () => {
    const q = question({ subtopicId: "st1" });
    const ev = [evidence({ questionId: q.id, ratio: 0, outcome: "incorrect", confidence: 3 })];
    const gaps = detectGaps({ assessmentEvidence: ev, questions: [q], masteries: new Map(), subtopics: subs });
    expect(gaps).toHaveLength(1);
    expect(gaps[0].categories).toContain("misconception");
    expect(gaps[0].categories).toContain("critical");
    expect(gaps[0].primaryCategory).toBe("critical");
    expect(gaps[0].relatedQuestionIds).toEqual([q.id]);
    expect(gaps[0].evidence.join(" ")).toMatch(/high confidence/);
  });

  it("corroborated weak evidence without high confidence is a gap, not critical for importance 2", () => {
    const q1 = question({ subtopicId: "st2", type: "subjective" });
    const q2 = question({ subtopicId: "st2", type: "scenario" });
    const ev = [
      evidence({ subtopicId: "st2", questionId: q1.id, type: "subjective", ratio: 0.3 }),
      evidence({ subtopicId: "st2", questionId: q2.id, type: "scenario", ratio: 0.2 }),
    ];
    const gaps = detectGaps({ assessmentEvidence: ev, questions: [q1, q2], masteries: new Map(), subtopics: subs });
    expect(gaps).toHaveLength(1);
    expect(gaps[0].categories).not.toContain("critical");
    expect(gaps[0].categories).toEqual(expect.arrayContaining(["internals", "practical"]));
  });

  it("strong prior mastery suppresses the gap", () => {
    const q1 = question({ subtopicId: "st2" });
    const q2 = question({ subtopicId: "st2" });
    const ev = [evidence({ subtopicId: "st2", questionId: q1.id, ratio: 0 }), evidence({ subtopicId: "st2", questionId: q2.id, ratio: 0.5 })];
    const masteries = new Map([["st2", { ...computeSubtopicMastery("st2", [], { now: NOW }), estimate: 80 }]]);
    expect(detectGaps({ assessmentEvidence: ev, questions: [q1, q2], masteries, subtopics: subs })).toEqual([]);
  });
});

describe("nextRevision", () => {
  const prev = (intervalIndex: number): RevisionItem => ({ id: "st1", subjectId: "s1", subtopicId: "st1", intervalIndex, dueAt: 0, lastReviewedAt: 0, history: [] });

  it("weak → 1 day", () => {
    expect(nextRevision(undefined, 30, NOW)).toEqual({ intervalIndex: 0, dueAt: NOW + 1 * DAY });
    expect(nextRevision(prev(3), 30, NOW).intervalIndex).toBe(0);
  });
  it("strong advances 1 → 3 → 7 → 14 → 30 days and caps at 30", () => {
    const days: number[] = [];
    let p: RevisionItem | undefined = prev(0);
    for (let i = 0; i < 6; i++) {
      const n = nextRevision(p, 90, NOW);
      days.push((n.dueAt - NOW) / DAY);
      p = prev(n.intervalIndex);
    }
    expect(days).toEqual([3, 7, 14, 30, 30, 30]);
    expect(Math.max(...days)).toBe(REVISION_INTERVALS_DAYS[REVISION_INTERVALS_DAYS.length - 1]);
  });
  it("first strong result starts at 3 days", () => {
    expect(nextRevision(undefined, 90, NOW).dueAt - NOW).toBe(3 * DAY);
  });
  it("middling keeps the interval", () => {
    expect(nextRevision(prev(2), 65, NOW).intervalIndex).toBe(2);
    expect(nextRevision(undefined, 65, NOW).intervalIndex).toBe(0);
  });
});
