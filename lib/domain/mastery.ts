// Mastery estimation, evidence sufficiency, gap detection and revision scheduling. Pure functions.
import {
  DEFAULT_MASTERY_THRESHOLDS,
  DIFFICULTIES,
  PRACTICAL_TYPES,
  REVISION_INTERVALS_DAYS,
  isObjective,
  type Difficulty,
  type GapCategory,
  type MasteryThreshold,
  type QuestionType,
} from "./constants";
import type { EvidenceLevel, MasteryEvidence, Question, RevisionItem, TopicNode } from "./types";

const DIFF_WEIGHT: Record<Difficulty, number> = { beginner: 0.7, intermediate: 1, advanced: 1.25, expert: 1.5 };
const HALF_LIFE_DAYS = 120;
const DAY = 86_400_000;

export type SubtopicMastery = {
  subtopicId: string;
  estimate: number | null; // 0..100, null = not assessed
  level: EvidenceLevel;
  classification: string | null; // null = not assessed or insufficient evidence
  tone: "red" | "amber" | "green" | "neutral";
  capped: boolean; // estimate high but mastery label withheld for lack of evidence
  questions: number;
  assessments: number;
  difficulties: Difficulty[];
  types: QuestionType[];
  lastAssessedAt: number | null;
  history: { assessmentId: string; at: number; pct: number; retest: boolean }[];
  misconceptions: string[];
  missingConcepts: string[];
  retests: number;
};

function typeWeight(t: QuestionType) {
  if (isObjective(t)) return 0.6;
  if (PRACTICAL_TYPES.includes(t)) return 1.2;
  return 1;
}

export function evidenceLevel(ev: MasteryEvidence[]): EvidenceLevel {
  if (!ev.length) return "none";
  const n = ev.length;
  const assessments = new Set(ev.map((e) => e.assessmentId)).size;
  const diffs = new Set(ev.map((e) => e.difficulty)).size;
  const types = new Set(ev.map((e) => e.type)).size;
  const nonObjective = ev.some((e) => !isObjective(e.type));
  const practical = ev.some((e) => PRACTICAL_TYPES.includes(e.type));
  if (n < 3 || !nonObjective) return "insufficient";
  if (n >= 8 && assessments >= 2 && diffs >= 3 && practical) return "strong";
  if (n >= 5 && diffs >= 2 && practical) return "moderate";
  if (diffs >= 2 || types >= 2) return "limited";
  return "insufficient";
}

export function classify(score: number, thresholds: MasteryThreshold[] = DEFAULT_MASTERY_THRESHOLDS as unknown as MasteryThreshold[]) {
  const t = thresholds.find((x) => score <= x.max) ?? thresholds[thresholds.length - 1];
  return { label: t.label, tone: t.tone };
}

export function computeSubtopicMastery(
  subtopicId: string,
  evidence: MasteryEvidence[],
  opts: { now?: number; thresholds?: MasteryThreshold[] } = {},
): SubtopicMastery {
  const now = opts.now ?? Date.now();
  const ev = evidence.filter((e) => e.subtopicId === subtopicId && e.formal === 1);
  const base: SubtopicMastery = {
    subtopicId,
    estimate: null,
    level: "none",
    classification: null,
    tone: "neutral",
    capped: false,
    questions: 0,
    assessments: 0,
    difficulties: [],
    types: [],
    lastAssessedAt: null,
    history: [],
    misconceptions: [],
    missingConcepts: [],
    retests: 0,
  };
  if (!ev.length) return base;

  let num = 0;
  let den = 0;
  for (const e of ev) {
    const age = Math.max(0, now - e.at) / DAY;
    const w = DIFF_WEIGHT[e.difficulty] * typeWeight(e.type) * Math.pow(0.5, age / HALF_LIFE_DAYS);
    num += w * e.ratio;
    den += w;
  }
  const estimate = Math.round((num / den) * 1000) / 10;
  const level = evidenceLevel(ev);
  const assessments = new Set(ev.map((e) => e.assessmentId));
  const byAssessment = new Map<string, MasteryEvidence[]>();
  for (const e of ev) byAssessment.set(e.assessmentId, [...(byAssessment.get(e.assessmentId) ?? []), e]);
  const history = [...byAssessment.entries()]
    .map(([assessmentId, es]) => ({
      assessmentId,
      at: Math.max(...es.map((x) => x.at)),
      pct: Math.round((es.reduce((s, x) => s + x.ratio, 0) / es.length) * 1000) / 10,
      retest: es.some((x) => x.retest === 1),
    }))
    .sort((a, b) => a.at - b.at);

  let classification: string | null = null;
  let tone: SubtopicMastery["tone"] = "neutral";
  let capped = false;
  if (level !== "insufficient" && level !== "none") {
    const c = classify(estimate, opts.thresholds);
    classification = c.label;
    tone = c.tone;
    // "Demonstrated mastery" needs independent confirmation and hard practical evidence.
    const hardPractical = ev.some((e) => PRACTICAL_TYPES.includes(e.type) && (e.difficulty === "advanced" || e.difficulty === "expert") && e.ratio >= 0.8);
    const top = (opts.thresholds ?? DEFAULT_MASTERY_THRESHOLDS)[(opts.thresholds ?? DEFAULT_MASTERY_THRESHOLDS).length - 1];
    if (classification === top.label && !(assessments.size >= 2 && hardPractical)) {
      const below = (opts.thresholds ?? DEFAULT_MASTERY_THRESHOLDS)[(opts.thresholds ?? DEFAULT_MASTERY_THRESHOLDS).length - 2];
      classification = below.label;
      capped = true;
    }
  }
  return {
    subtopicId,
    estimate,
    level,
    classification,
    tone,
    capped,
    questions: ev.length,
    assessments: assessments.size,
    difficulties: DIFFICULTIES.filter((d) => ev.some((e) => e.difficulty === d)),
    types: [...new Set(ev.map((e) => e.type))],
    lastAssessedAt: Math.max(...ev.map((e) => e.at)),
    history,
    misconceptions: [...new Set(ev.flatMap((e) => e.misconceptions))].slice(0, 12),
    missingConcepts: [...new Set(ev.flatMap((e) => e.missingConcepts))].slice(0, 12),
    retests: ev.filter((e) => e.retest === 1).length,
  };
}

export type SubjectSummary = {
  overall: number | null; // null when evidence/coverage is too thin to aggregate honestly
  provisional: number | null; // raw weighted mean over anything assessed
  coveragePct: number;
  assessed: number;
  classified: number;
  total: number;
  strong: number;
  weak: number;
  reason?: string;
};

export function summarizeSubject(topics: TopicNode[], masteries: Map<string, SubtopicMastery>): SubjectSummary {
  const subs = topics.filter((t) => t.level === 2);
  let num = 0;
  let den = 0;
  let pnum = 0;
  let pden = 0;
  let assessed = 0;
  let classified = 0;
  let strong = 0;
  let weak = 0;
  for (const s of subs) {
    const m = masteries.get(s.id);
    if (!m || m.estimate === null) continue;
    assessed++;
    pnum += s.importance * m.estimate;
    pden += s.importance;
    if (m.classification) {
      classified++;
      num += s.importance * m.estimate;
      den += s.importance;
      if (m.estimate > 80) strong++;
      if (m.estimate <= 40) weak++;
    }
  }
  const coverage = subs.length ? assessed / subs.length : 0;
  const reliable = coverage >= 0.3 && classified >= 3;
  return {
    overall: reliable && den ? Math.round((num / den) * 10) / 10 : null,
    provisional: pden ? Math.round((pnum / pden) * 10) / 10 : null,
    coveragePct: Math.round(coverage * 1000) / 10,
    assessed,
    classified,
    total: subs.length,
    strong,
    weak,
    reason: reliable ? undefined : coverage < 0.3 ? "Less than 30% of the knowledge map has been assessed." : "Fewer than 3 subtopics have enough evidence for a classification.",
  };
}

// ---------------------------------------------------------------- gaps

export type DetectedGap = {
  subtopicId: string;
  categories: GapCategory[];
  primaryCategory: GapCategory;
  severity: number;
  scorePct: number;
  evidence: string[];
  relatedQuestionIds: string[];
};

const meanRatio = (xs: MasteryEvidence[]) => (xs.length ? xs.reduce((s, x) => s + x.ratio, 0) / xs.length : null);

export function detectGaps(args: {
  assessmentEvidence: MasteryEvidence[];
  questions: Question[];
  masteries: Map<string, SubtopicMastery>;
  subtopics: TopicNode[];
}): DetectedGap[] {
  const qById = new Map(args.questions.map((q) => [q.id, q]));
  const subById = new Map(args.subtopics.map((s) => [s.id, s]));
  const bySub = new Map<string, MasteryEvidence[]>();
  for (const e of args.assessmentEvidence) bySub.set(e.subtopicId, [...(bySub.get(e.subtopicId) ?? []), e]);

  const gaps: DetectedGap[] = [];
  for (const [subtopicId, ev] of bySub) {
    const thisPct = (meanRatio(ev) ?? 0) * 100;
    const m = args.masteries.get(subtopicId);
    const est = m?.estimate ?? thisPct;
    const highConfWrong = ev.filter((e) => e.confidence !== null && e.confidence >= 2 && e.ratio < 0.6);
    const weakNonObjective = ev.some((e) => !isObjective(e.type) && e.ratio < 0.5);
    // One missed MCQ alone is not a gap; require low performance plus corroboration.
    const isGap = est < 60 && thisPct < 60 && (ev.length >= 2 || weakNonObjective || highConfWrong.length > 0 || ev.some((e) => e.outcome === "dont_know"));
    if (!isGap) continue;

    const cats = new Set<GapCategory>();
    const low = (f: (e: MasteryEvidence) => boolean) => {
      const xs = ev.filter(f);
      const r = meanRatio(xs);
      return r !== null && r < 0.5;
    };
    const skillOf = (e: MasteryEvidence) => qById.get(e.questionId)?.skill;
    if (highConfWrong.length || ev.some((e) => e.misconceptions.length)) cats.add("misconception");
    if (low((e) => e.difficulty === "beginner" || e.difficulty === "intermediate" || skillOf(e) === "fundamentals")) cats.add("fundamentals");
    if (low((e) => PRACTICAL_TYPES.includes(e.type) && e.type !== "edge_case")) cats.add("practical");
    if (low((e) => e.type === "subjective" || e.type === "code_output" || skillOf(e) === "internals")) cats.add("internals");
    if (low((e) => e.type === "edge_case" || skillOf(e) === "edge_cases")) cats.add("edge_cases");
    if (low((e) => e.type === "performance" || skillOf(e) === "performance")) cats.add("performance");
    if (low((e) => ["security", "failure_handling"].includes(skillOf(e) ?? ""))) cats.add("security_reliability");
    const sub = subById.get(subtopicId);
    const important = sub ? sub.importance === 3 || sub.productionCritical : false;
    if ((est < 40 && important) || highConfWrong.length >= 2) cats.add("critical");
    if (!cats.size) cats.add(isObjective(ev[0].type) ? "fundamentals" : "practical");

    const order: GapCategory[] = ["critical", "misconception", "fundamentals", "internals", "practical", "edge_cases", "performance", "security_reliability"];
    const categories = order.filter((c) => cats.has(c));
    const severity = Math.min(1, ((60 - Math.min(est, 60)) / 60) * 0.6 + (important ? 0.2 : 0) + Math.min(0.2, highConfWrong.length * 0.1));

    const evidence = ev.flatMap((e) => {
      const q = qById.get(e.questionId);
      const label = q ? `${q.summary || q.prompt.slice(0, 80)}` : "question";
      const conf = e.confidence !== null && e.confidence >= 2 ? " (answered with high confidence)" : "";
      return [`${Math.round(e.ratio * 100)}% on “${label}”${conf}`, ...e.misconceptions.map((m) => `Misconception: ${m}`), ...e.missingConcepts.slice(0, 2).map((m) => `Missing: ${m}`)];
    });
    gaps.push({
      subtopicId,
      categories,
      primaryCategory: categories[0],
      severity: Math.round(severity * 100) / 100,
      scorePct: Math.round(est * 10) / 10,
      evidence: [...new Set(evidence)].slice(0, 10),
      relatedQuestionIds: ev.filter((e) => e.ratio < 0.85).map((e) => e.questionId),
    });
  }
  return gaps.sort((a, b) => b.severity - a.severity);
}

// ---------------------------------------------------------------- revision

/** Spaced repetition: weak → back to 1 day; solid → advance one interval; middling → stay. */
export function nextRevision(prev: RevisionItem | undefined, pct: number, now = Date.now()): Pick<RevisionItem, "intervalIndex" | "dueAt"> {
  const idx = prev?.intervalIndex ?? -1;
  let next: number;
  if (pct < 50) next = 0;
  else if (pct < 80) next = Math.max(0, idx);
  else next = Math.min(REVISION_INTERVALS_DAYS.length - 1, idx + 1);
  if (!prev && pct >= 80) next = 1;
  return { intervalIndex: next, dueAt: now + REVISION_INTERVALS_DAYS[next] * DAY };
}
