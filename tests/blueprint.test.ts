import { describe, expect, it } from "vitest";
import { apportion, planBlueprint, typeWeights, type PlannerInput, type PlannerSubtopic } from "@/lib/domain/blueprint";
import { OBJECTIVE_TYPES, QUESTION_TYPES, TYPE_GROUPS, type QuestionType } from "@/lib/domain/constants";

function subtopics(topics = 4, per = 4, over: (i: number) => Partial<PlannerSubtopic> = () => ({})): PlannerSubtopic[] {
  const out: PlannerSubtopic[] = [];
  let i = 0;
  for (let t = 0; t < topics; t++)
    for (let s = 0; s < per; s++, i++)
      out.push({
        id: `st${t}-${s}`,
        topicId: `t${t}`,
        topicName: `Topic ${t}`,
        name: `Sub ${t}.${s}`,
        importance: ((i % 3) + 1) as 1 | 2 | 3,
        productionCritical: i % 5 === 0,
        mastery: null,
        ...over(i),
      });
  return out;
}

const base = (over: Partial<PlannerInput> = {}): PlannerInput => ({
  seed: "seed-1",
  count: 20,
  mode: "full",
  difficulty: "mixed",
  typePreferences: [],
  codeRelevance: 0.8,
  subtopics: subtopics(),
  ...over,
});

const countBy = <T>(xs: T[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<T, number>());

describe("apportion", () => {
  it.each([0, 1, 7, 20, 37, 100, 251])("sums exactly to %i", (total) => {
    const r = apportion({ a: 0.33, b: 0.33, c: 0.34, d: 0.0001, e: 0 }, total);
    expect(Object.values(r).reduce((s, n) => s + n, 0)).toBe(total);
    expect(r.e).toBe(0);
  });
  it("returns zeros for empty weights", () => {
    expect(apportion({ a: 0, b: 0 }, 10)).toEqual({ a: 0, b: 0 });
  });
});

describe("planBlueprint", () => {
  it.each([20, 37, 100, 250])("produces exactly %i slots with unique ids", (count) => {
    const { slots } = planBlueprint(base({ count }));
    expect(slots).toHaveLength(count);
    expect(new Set(slots.map((s) => s.slotId)).size).toBe(count);
  });

  it("does not enforce the formal minimum itself", () => {
    expect(planBlueprint(base({ count: 5 })).slots).toHaveLength(5);
  });

  it.each([16, 20, 37])("covers every subtopic when count (%i) ≥ subtopic count", (count) => {
    const subs = subtopics();
    const { slots } = planBlueprint(base({ count, subtopics: subs }));
    expect(new Set(slots.map((s) => s.subtopicId))).toEqual(new Set(subs.map((s) => s.id)));
  });

  it("notes uncovered subtopics when count < subtopic count", () => {
    const { slots, notes } = planBlueprint(base({ count: 10 }));
    expect(new Set(slots.map((s) => s.subtopicId)).size).toBe(10);
    expect(notes.join(" ")).toMatch(/cannot cover all 16 subtopics/);
  });

  it.each([20, 37, 100, 250])("type distribution for %i is within ±1 of the TYPE_GROUPS target", (count) => {
    const { slots } = planBlueprint(base({ count }));
    const got = countBy(slots.map((s) => s.type));
    const target = new Map<QuestionType, number>();
    for (const g of TYPE_GROUPS)
      for (const [t, share] of Object.entries(g.types) as [QuestionType, number][]) target.set(t, (target.get(t) ?? 0) + g.share * share * count);
    for (const t of QUESTION_TYPES) expect(Math.abs((got.get(t) ?? 0) - (target.get(t) ?? 0)), t).toBeLessThanOrEqual(1);
  });

  it("is deterministic for the same seed and differs for another", () => {
    const a = planBlueprint(base({ count: 40 }));
    const b = planBlueprint(base({ count: 40 }));
    const c = planBlueprint(base({ count: 40, seed: "other" }));
    expect(a).toEqual(b);
    expect(JSON.stringify(c.slots)).not.toEqual(JSON.stringify(a.slots));
  });

  it("gap mode concentrates on targeted subtopics", () => {
    const subs = subtopics(4, 4, (i) => (i < 2 ? { targeted: true, mastery: 30, importance: 2 } : { mastery: 75, importance: 2 }));
    const { slots, notes } = planBlueprint(base({ count: 40, mode: "gap", difficulty: "adaptive", subtopics: subs }));
    const per = countBy(slots.map((s) => s.subtopicId));
    const targeted = subs.filter((s) => s.targeted).map((s) => per.get(s.id) ?? 0);
    const others = subs.filter((s) => !s.targeted).map((s) => per.get(s.id) ?? 0);
    expect(Math.min(...targeted)).toBeGreaterThan(Math.max(...others));
    expect(targeted.reduce((a, b) => a + b, 0) / 2).toBeGreaterThan((others.reduce((a, b) => a + b, 0) / others.length) * 2);
    expect(notes.join(" ")).toMatch(/2 targeted subtopic/);
  });

  it("mastery mode uses only advanced/expert difficulty and fewer objective questions", () => {
    const { slots } = planBlueprint(base({ count: 50, mode: "mastery" }));
    expect(slots.every((s) => s.difficulty === "advanced" || s.difficulty === "expert")).toBe(true);
    const objective = slots.filter((s) => OBJECTIVE_TYPES.includes(s.type)).length;
    const full = planBlueprint(base({ count: 50 })).slots.filter((s) => OBJECTIVE_TYPES.includes(s.type)).length;
    expect(objective).toBeLessThan(full);
  });

  it("typePreferences restricts types to the chosen groups", () => {
    const { slots } = planBlueprint(base({ count: 30, typePreferences: ["objective", "edge"] }));
    const allowed = new Set<string>(["mcq_single", "mcq_multi", "misconception", "edge_case"]);
    expect(slots.every((s) => allowed.has(s.type))).toBe(true);
    const w = typeWeights({ mode: "full", typePreferences: ["subjective"], codeRelevance: 1 });
    expect(Object.entries(w).filter(([, v]) => v > 0).map(([k]) => k)).toEqual(["subjective"]);
  });

  it("orders difficulty easiest-first within each block of ten", () => {
    const order = ["beginner", "intermediate", "advanced", "expert"];
    const { slots } = planBlueprint(base({ count: 37 }));
    for (let i = 0; i < slots.length; i += 10) {
      const ranks = slots.slice(i, i + 10).map((s) => order.indexOf(s.difficulty));
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
  });

  it("throws without subtopics", () => {
    expect(() => planBlueprint(base({ subtopics: [] }))).toThrow(/no subtopics/);
  });
});
