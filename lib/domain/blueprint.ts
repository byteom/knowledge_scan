// Stage 2 — coverage planning. Pure and deterministic (seeded), so blueprints are reproducible and testable.
import {
  DIFFICULTIES,
  SKILLS,
  TYPE_GROUPS,
  TYPE_SKILLS,
  type AssessmentMode,
  type Difficulty,
  type DifficultyMode,
  type QuestionType,
  type Skill,
  type TypeGroupKey,
} from "./constants";
import type { BlueprintSlot } from "./types";

export type PlannerSubtopic = {
  id: string;
  topicId: string;
  topicName: string;
  name: string;
  importance: 1 | 2 | 3;
  productionCritical: boolean;
  /** Prior estimated mastery 0..100, or null when never assessed. */
  mastery: number | null;
  /** True when the user explicitly targeted this subtopic (gap/retest). */
  targeted?: boolean;
  /** True when included only as a prerequisite of a targeted subtopic. */
  prerequisiteOf?: string[];
};

export type PlannerInput = {
  seed: string;
  count: number;
  mode: AssessmentMode;
  difficulty: DifficultyMode;
  typePreferences: TypeGroupKey[];
  codeRelevance: number;
  subtopics: PlannerSubtopic[];
};

export function seededRandom(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Largest-remainder apportionment: integer counts that sum exactly to `total`. */
export function apportion<K extends string>(weights: Record<K, number>, total: number): Record<K, number> {
  const keys = (Object.keys(weights) as K[]).filter((k) => weights[k] > 0);
  const sum = keys.reduce((s, k) => s + weights[k], 0);
  const out = Object.fromEntries((Object.keys(weights) as K[]).map((k) => [k, 0])) as Record<K, number>;
  if (!sum || total <= 0) return out;
  const raw = keys.map((k) => ({ k, v: (weights[k] / sum) * total }));
  let assigned = 0;
  for (const r of raw) {
    out[r.k] = Math.floor(r.v);
    assigned += out[r.k];
  }
  raw
    .sort((a, b) => b.v - Math.floor(b.v) - (a.v - Math.floor(a.v)) || weights[b.k] - weights[a.k])
    .slice(0, total - assigned)
    .forEach((r) => out[r.k]++);
  return out;
}

export function typeWeights(input: Pick<PlannerInput, "mode" | "typePreferences" | "codeRelevance">): Record<QuestionType, number> {
  const groupWeight: Record<string, number> = {};
  for (const g of TYPE_GROUPS) groupWeight[g.key] = g.share;
  if (input.typePreferences.length) {
    for (const g of TYPE_GROUPS) if (!input.typePreferences.includes(g.key)) groupWeight[g.key] = 0;
  }
  if (input.mode === "mastery") {
    groupWeight.objective *= 0.4;
    groupWeight.scenario *= 1.3;
    groupWeight.edge *= 1.4;
    groupWeight.design *= 1.3;
  }
  const w = {} as Record<QuestionType, number>;
  for (const g of TYPE_GROUPS) {
    for (const [t, share] of Object.entries(g.types) as [QuestionType, number][]) {
      w[t] = (w[t] ?? 0) + groupWeight[g.key] * share;
    }
  }
  return w;
}

function difficultyFor(mode: DifficultyMode, assessmentMode: AssessmentMode, mastery: number | null, rnd: () => number): Difficulty {
  const pick = (dist: [Difficulty, number][]) => {
    let r = rnd();
    for (const [d, p] of dist) {
      if ((r -= p) <= 0) return d;
    }
    return dist[dist.length - 1][0];
  };
  if (assessmentMode === "mastery") return pick([["advanced", 0.45], ["expert", 0.55]]);
  const adaptive = mode === "adaptive" || assessmentMode === "gap" || assessmentMode === "practice";
  if (adaptive) {
    if (mastery === null) return pick([["beginner", 0.15], ["intermediate", 0.45], ["advanced", 0.3], ["expert", 0.1]]);
    if (mastery < 40) return pick([["beginner", 0.45], ["intermediate", 0.45], ["advanced", 0.1]]);
    if (mastery < 75) return pick([["intermediate", 0.5], ["advanced", 0.4], ["expert", 0.1]]);
    return pick([["advanced", 0.55], ["expert", 0.45]]);
  }
  if (mode === "mixed") return pick([["beginner", 0.15], ["intermediate", 0.35], ["advanced", 0.35], ["expert", 0.15]]);
  const i = DIFFICULTIES.indexOf(mode as Difficulty);
  const lower = DIFFICULTIES[Math.max(0, i - 1)];
  const higher = DIFFICULTIES[Math.min(3, i + 1)];
  return pick([[mode as Difficulty, 0.7], [lower, 0.15], [higher, 0.15]]);
}

function subtopicWeight(s: PlannerSubtopic, mode: AssessmentMode) {
  let w = s.importance + (s.productionCritical ? 0.5 : 0);
  if (mode === "gap" || mode === "practice") {
    if (s.targeted) w *= 2.5;
    else if (s.prerequisiteOf?.length) w *= 0.8;
    if (s.mastery !== null) w *= 1 + (100 - s.mastery) / 100;
  }
  if (mode === "mastery" && s.mastery !== null) w *= 0.6 + s.mastery / 100;
  return w;
}

/** Spread subtopic picks across topics (round-robin by topic, heaviest first within a topic). */
function roundRobin(list: PlannerSubtopic[], weightOf: (s: PlannerSubtopic) => number): PlannerSubtopic[] {
  const byTopic = new Map<string, PlannerSubtopic[]>();
  for (const s of [...list].sort((a, b) => weightOf(b) - weightOf(a))) {
    byTopic.set(s.topicId, [...(byTopic.get(s.topicId) ?? []), s]);
  }
  const topics = [...byTopic.values()].sort((a, b) => weightOf(b[0]) - weightOf(a[0]));
  const out: PlannerSubtopic[] = [];
  for (let round = 0; out.length < list.length; round++) {
    for (const t of topics) if (t[round]) out.push(t[round]);
  }
  return out;
}

export function planBlueprint(input: PlannerInput): { slots: BlueprintSlot[]; notes: string[] } {
  const { count, mode } = input;
  const rnd = seededRandom(input.seed);
  const notes: string[] = [];
  if (!input.subtopics.length) throw new Error("Knowledge map has no subtopics to plan against");

  // 1. how many questions per subtopic
  const weightOf = (s: PlannerSubtopic) => subtopicWeight(s, mode);
  const ordered = roundRobin(input.subtopics, weightOf);
  const perSubtopic = new Map<string, number>();
  if (count >= ordered.length) {
    for (const s of ordered) perSubtopic.set(s.id, 1);
    const extra = apportion(Object.fromEntries(ordered.map((s) => [s.id, weightOf(s)])), count - ordered.length);
    for (const [id, n] of Object.entries(extra)) perSubtopic.set(id, (perSubtopic.get(id) ?? 0) + n);
  } else {
    for (const s of ordered.slice(0, count)) perSubtopic.set(s.id, 1);
    notes.push(
      `${count} questions cannot cover all ${ordered.length} subtopics; ${ordered.length - count} lower-priority subtopics remain unassessed in this run.`,
    );
  }

  // 2. sequence of subtopic picks, interleaved across topics so consecutive questions vary
  const remaining = new Map(perSubtopic);
  const picks: PlannerSubtopic[] = [];
  while (picks.length < count) {
    let progressed = false;
    for (const s of ordered) {
      const n = remaining.get(s.id) ?? 0;
      if (n > 0) {
        picks.push(s);
        remaining.set(s.id, n - 1);
        progressed = true;
        if (picks.length === count) break;
      }
    }
    if (!progressed) break;
  }

  // 3. exact type counts, spread evenly through the sequence
  const typeCounts = apportion(typeWeights(input), count);
  const typeSeq: QuestionType[] = [];
  const pool = Object.entries(typeCounts).filter(([, n]) => n > 0) as [QuestionType, number][];
  const placed = Object.fromEntries(pool.map(([t]) => [t, 0])) as Record<QuestionType, number>;
  for (let i = 0; i < count; i++) {
    // choose the type that is most "behind" its ideal pace (stride scheduling)
    let best: QuestionType | null = null;
    let bestLag = -Infinity;
    for (const [t, n] of pool) {
      if (placed[t] >= n) continue;
      const lag = ((i + 1) * n) / count - placed[t] + rnd() * 0.01;
      if (lag > bestLag) {
        bestLag = lag;
        best = t;
      }
    }
    typeSeq.push(best!);
    placed[best!]++;
  }

  // 4. avoid giving one subtopic the same type twice where a swap can fix it
  const usedPair = new Set<string>();
  for (let i = 0; i < count; i++) {
    const key = `${picks[i].id}|${typeSeq[i]}`;
    if (!usedPair.has(key)) {
      usedPair.add(key);
      continue;
    }
    for (let j = i + 1; j < count; j++) {
      const a = `${picks[i].id}|${typeSeq[j]}`;
      const b = `${picks[j].id}|${typeSeq[i]}`;
      if (!usedPair.has(a) && a !== b) {
        [typeSeq[i], typeSeq[j]] = [typeSeq[j], typeSeq[i]];
        break;
      }
    }
    usedPair.add(`${picks[i].id}|${typeSeq[i]}`);
  }

  // 5. difficulty + skill (balance skills across the whole assessment)
  const skillUse = Object.fromEntries(SKILLS.map((s) => [s, 0])) as Record<Skill, number>;
  const slots: BlueprintSlot[] = picks.map((s, i) => {
    const type = typeSeq[i];
    const allowed = TYPE_SKILLS[type];
    const skill = [...allowed].sort((a, b) => skillUse[a] - skillUse[b] || allowed.indexOf(a) - allowed.indexOf(b))[0];
    skillUse[skill]++;
    return {
      slotId: `s${String(i + 1).padStart(3, "0")}`,
      topicId: s.topicId,
      subtopicId: s.id,
      type,
      difficulty: difficultyFor(input.difficulty, mode, s.mastery, rnd),
      skill,
      attempts: 0,
    };
  });

  // Present easier material first within each block of ten without losing topic interleaving.
  const rank = (d: Difficulty) => DIFFICULTIES.indexOf(d);
  const blocks: BlueprintSlot[] = [];
  for (let i = 0; i < slots.length; i += 10) blocks.push(...slots.slice(i, i + 10).sort((a, b) => rank(a.difficulty) - rank(b.difficulty)));
  blocks.forEach((s, i) => (s.slotId = `s${String(i + 1).padStart(3, "0")}`));

  const single = [...perSubtopic.values()].filter((n) => n === 1).length;
  if (single && count >= ordered.length) notes.push(`${single} subtopics get a single question; their results are indicative, not conclusive.`);
  const targeted = input.subtopics.filter((s) => s.targeted).length;
  if (targeted) notes.push(`Focused on ${targeted} targeted subtopic(s) plus prerequisites.`);
  return { slots: blocks, notes };
}
