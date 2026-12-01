import { describe, expect, it } from "vitest";
import { dedupeText, findDuplicate, fingerprint, normalizeObjective, similarity, structuralIssues } from "@/lib/domain/question-checks";
import { generated, rubric } from "./helpers";

const opts = (...texts: string[]) => texts.map((t, i) => ({ id: String.fromCharCode(97 + i), text: t }));
const issues = (...args: Parameters<typeof structuralIssues>) => structuralIssues(...args).join(" | ");

describe("structuralIssues — objective", () => {
  it("accepts a valid single-choice and multi-select question", () => {
    expect(structuralIssues(generated("mcq_single"), "mcq_single")).toEqual([]);
    expect(structuralIssues(generated("mcq_multi"), "mcq_multi")).toEqual([]);
    expect(structuralIssues(generated("misconception"), "misconception")).toEqual([]);
  });
  it("option count must be 3-6", () => {
    expect(issues(generated("mcq_single", { options: opts("x", "y") }), "mcq_single")).toMatch(/needs 3-6 options, got 2/);
    expect(issues(generated("mcq_single", { options: opts("1", "2", "3", "4", "5", "6", "7") }), "mcq_single")).toMatch(/got 7/);
  });
  it("duplicate option ids (case-insensitive)", () => {
    const q = generated("mcq_single", { options: [{ id: "a", text: "x" }, { id: "A", text: "y" }, { id: "c", text: "z" }] });
    expect(issues(q, "mcq_single")).toMatch(/duplicate option ids/);
  });
  it("duplicate option texts (normalised)", () => {
    expect(issues(generated("mcq_single", { options: opts("Same text", "same  text.", "Other") }), "mcq_single")).toMatch(/duplicate option texts/);
  });
  it("missing answer key", () => {
    expect(issues(generated("mcq_single", { correctOptionIds: [] }), "mcq_single")).toMatch(/missing answer key/);
    expect(issues(generated("mcq_single", { correctOptionIds: null }), "mcq_single")).toMatch(/missing answer key/);
  });
  it("answer key referencing an unknown option", () => {
    expect(issues(generated("mcq_single", { correctOptionIds: ["z"] }), "mcq_single")).toMatch(/unknown option/);
  });
  it("single-choice with two keys", () => {
    expect(issues(generated("mcq_single", { correctOptionIds: ["a", "b"] }), "mcq_single")).toMatch(/exactly one correct option/);
  });
  it("multi-select with one key, or all options keyed", () => {
    expect(issues(generated("mcq_multi", { correctOptionIds: ["a"] }), "mcq_multi")).toMatch(/at least 2 correct/);
    expect(issues(generated("mcq_multi", { correctOptionIds: ["a", "b", "c", "d"] }), "mcq_multi")).toMatch(/at least 1 incorrect/);
  });
  it("all/none of the above", () => {
    expect(issues(generated("mcq_single", { options: opts("x", "y", "All of the above") }), "mcq_single")).toMatch(/all\/none of the above/);
    expect(issues(generated("mcq_single", { options: opts("x", "y", "None of the above") }), "mcq_single")).toMatch(/all\/none of the above/);
  });
  it("empty option and too-short prompt", () => {
    expect(issues(generated("mcq_single", { options: opts("x", "y", "  ") }), "mcq_single")).toMatch(/empty option/);
    expect(issues(generated("mcq_single", { prompt: "Too short?" }), "mcq_single")).toMatch(/prompt too short/);
  });
});

describe("structuralIssues — material & rubric", () => {
  it("code_debug / code_output need material", () => {
    expect(issues(generated("code_debug", { code: null }), "code_debug")).toMatch(/needs material/);
    expect(issues(generated("code_output", { code: "x" }), "code_output")).toMatch(/needs material/);
    expect(structuralIssues(generated("code_debug", { code: "function f(a) { return a + 1 }" }), "code_debug")).toEqual([]);
  });
  it("incident needs evidence material", () => {
    expect(issues(generated("incident"), "incident")).toMatch(/without evidence material/);
  });
  it("subjective questions need a complete rubric", () => {
    const { version: _v, ...r } = rubric();
    expect(structuralIssues(generated("subjective"), "subjective")).toEqual([]);
    expect(issues(generated("subjective", { rubric: { ...r, keyPoints: [] } }), "subjective")).toMatch(/no key points/);
    expect(issues(generated("subjective", { rubric: { ...r, dimensions: [] } }), "subjective")).toMatch(/no dimensions/);
    expect(issues(generated("subjective", { rubric: { ...r, idealAnswer: " " } }), "subjective")).toMatch(/no ideal answer/);
  });
});

describe("normalizeObjective", () => {
  it("lowercases ids and keys", () => {
    const q = normalizeObjective(generated("mcq_single", { options: [{ id: "A ", text: " x " }, { id: "B", text: "y" }, { id: "C", text: "z" }], correctOptionIds: [" A"] }));
    expect(q.options!.map((o) => o.id)).toEqual(["a", "b", "c"]);
    expect(q.options![0].text).toBe("x");
    expect(q.correctOptionIds).toEqual(["a"]);
  });
});

describe("duplicate detection", () => {
  const existing = [
    "When is consideration sufficient to make a promise enforceable under contract law?",
    "What is the difference between a primary key and a foreign key in a relational database?",
  ].map(fingerprint);

  it("detects a near-paraphrase", () => {
    const cand = fingerprint("In a relational database, what is the difference between a primary key and a foreign key?");
    expect(findDuplicate(cand, existing)).toBe(1);
  });
  it("does not flag a different question", () => {
    const cand = fingerprint("How does PostgreSQL MVCC let readers avoid blocking writers during concurrent transactions?");
    expect(findDuplicate(cand, existing)).toBe(-1);
  });
  it("similarity is 0 for empty input and 1 for identical", () => {
    expect(similarity([], ["x"])).toBe(0);
    const f = fingerprint(dedupeText({ summary: "Accrual basis", prompt: "Explain accrual accounting for unpaid wages" }));
    expect(similarity(f, f)).toBe(1);
  });
});
