// Assessment creation pipeline: knowledge map → coverage blueprint → batched generation + validation.
// Every step checkpoints to IndexedDB, so a refresh or closed tab resumes where it stopped
// and already-generated questions are never regenerated.
import { db, getSettings, uid } from "@/lib/db";
import { callAi, pool, withLock } from "./ai";
import { planBlueprint, type PlannerSubtopic } from "@/lib/domain/blueprint";
import { computeSubtopicMastery } from "@/lib/domain/mastery";
import { dedupeText, findDuplicate, fingerprint, normalize } from "@/lib/domain/question-checks";
import { MIN_FORMAL_QUESTIONS, TECHNICAL_THRESHOLD, type QuestionType } from "@/lib/domain/constants";
import { PROMPT_VERSION, RUBRIC_VERSION } from "@/lib/ai/prompts";
import type { GenerateResult, MapOutput, SlotInput } from "@/lib/ai/schemas";
import type { Assessment, AssessmentConfig, BlueprintSlot, Question, Subject, TopicNode } from "@/lib/domain/types";

export const slugify = (s: string) => normalize(s).replace(/\s+/g, "-").slice(0, 80) || "subject";

export async function createAssessment(config: AssessmentConfig): Promise<string> {
  const formal = config.mode !== "practice";
  if (formal && config.questionCount < MIN_FORMAL_QUESTIONS) throw new Error(`Formal assessments need at least ${MIN_FORMAL_QUESTIONS} questions.`);
  if (!Number.isInteger(config.questionCount) || config.questionCount < 1) throw new Error("Question count must be a positive integer.");
  const existing = await db.subjects.where("slug").equals(slugify(config.subjectName)).first();
  const id = uid();
  const now = Date.now();
  const a: Assessment = {
    id,
    subjectId: existing?.id ?? null,
    title: config.subjectName.trim(),
    config,
    formal,
    status: "not_started",
    blueprint: [],
    blueprintNotes: [],
    generation: { state: "mapping", generated: 0, target: config.questionCount, batchesDone: 0, failures: 0 },
    evaluation: { done: 0, target: config.questionCount, failures: 0 },
    analysisStatus: "pending",
    currentIndex: 0,
    elapsedSeconds: 0,
    createdAt: now,
    updatedAt: now,
  };
  await db.assessments.add(a);
  return id;
}

const running = new Set<string>();
/** In-flight generation per assessment in this tab, so "Stop" can cancel its AI requests. */
const controllers = new Map<string, AbortController>();

/** Idempotent entry point: safe to call repeatedly (and from several tabs). */
export async function runGeneration(assessmentId: string) {
  if (running.has(assessmentId)) return;
  running.add(assessmentId);
  const ctrl = new AbortController();
  controllers.set(assessmentId, ctrl);
  try {
    await withLock(`generate:${assessmentId}`, async () => {
      let a = await db.assessments.get(assessmentId);
      if (!a || a.generation.state === "done") return;
      await patch(assessmentId, { generation: { ...a.generation, state: a.generation.state === "failed" ? (a.subjectId && a.blueprint.length ? "generating" : "mapping") : a.generation.state, lastError: undefined } });
      try {
        a = (await db.assessments.get(assessmentId))!;
        if (!a.subjectId || !a.blueprint.length) await mapAndPlan(a, ctrl.signal);
        await generateQuestions(assessmentId, ctrl.signal);
      } catch (e) {
        if (ctrl.signal.aborted) return; // stopGeneration already wrote the final state
        const cur = await db.assessments.get(assessmentId);
        if (cur) await patch(assessmentId, { generation: { ...cur.generation, state: "failed", lastError: (e as Error).message } });
      }
    });
  } finally {
    running.delete(assessmentId);
    controllers.delete(assessmentId);
  }
}

/**
 * Stop generation now and keep only the questions already generated (in-flight requests are cancelled).
 * The assessment shrinks to the kept questions; below the formal minimum it becomes informal practice,
 * so a short run can never distort mastery estimates.
 */
export async function stopGeneration(assessmentId: string): Promise<{ kept: number; formal: boolean }> {
  controllers.get(assessmentId)?.abort();
  return db.transaction("rw", db.assessments, db.questions, async () => {
    const a = (await db.assessments.get(assessmentId))!;
    if (a.generation.state === "done") return { kept: a.blueprint.length, formal: a.formal };
    const kept = a.blueprint.filter((s) => s.questionId);
    if (!kept.length) {
      await patch(assessmentId, { generation: { ...a.generation, state: "failed", lastError: "Stopped before any question was ready. Retry to continue generating." } });
      return { kept: 0, formal: a.formal };
    }
    // Re-number so questions stay contiguous (rejected slots can leave holes in the original order).
    for (let i = 0; i < kept.length; i++) await db.questions.update(kept[i].questionId!, { order: i });
    const formal = a.formal && kept.length >= MIN_FORMAL_QUESTIONS;
    const notes = [
      ...a.blueprintNotes,
      `Generation was stopped early: ${kept.length} of ${a.blueprint.length} planned questions were kept, so coverage is lower than planned.`,
      ...(a.formal && !formal ? [`With fewer than ${MIN_FORMAL_QUESTIONS} questions this run counts as informal practice: it updates revision scheduling but not mastery estimates.`] : []),
    ];
    await patch(assessmentId, {
      blueprint: kept,
      blueprintNotes: notes,
      formal,
      currentIndex: Math.min(a.currentIndex, kept.length - 1),
      generation: { ...a.generation, state: "done", generated: kept.length, target: kept.length, lastError: undefined, stoppedEarly: { at: Date.now(), requested: a.blueprint.length } },
      evaluation: { ...a.evaluation, target: kept.length },
    });
    return { kept: kept.length, formal };
  });
}

async function patch(id: string, changes: Partial<Assessment>) {
  await db.assessments.update(id, { ...changes, updatedAt: Date.now() });
}

// ---------------------------------------------------------------- stage 1 + 2

async function mapAndPlan(a: Assessment, signal?: AbortSignal) {
  const cfg = a.config;
  let subject = a.subjectId ? await db.subjects.get(a.subjectId) : await db.subjects.where("slug").equals(slugify(cfg.subjectName)).first();
  let topics = subject ? await db.topics.where("subjectId").equals(subject.id).toArray() : [];

  const needsMap = !subject || !topics.length || Boolean(cfg.scope?.trim()) || cfg.focusTopics.length > 0;
  if (needsMap && !(cfg.mode === "gap" || cfg.mode === "practice")) {
    const map = await callAi<MapOutput>(
      "map",
      {
        subject: cfg.subjectName,
        scope: cfg.scope,
        focusTopics: cfg.focusTopics,
        experience: cfg.experience,
        existingTopics: topics.map((t) => t.name).slice(0, 200),
      },
      { assessmentId: a.id, signal },
    );
    ({ subject, topics } = await mergeMap(cfg.subjectName, subject, map));
  } else if (!subject || !topics.length) {
    throw new Error("This subject has no knowledge map yet. Run a full assessment first.");
  }

  // Build planner input from the subject map plus prior demonstrated mastery.
  const evidence = await db.evidence.where("subjectId").equals(subject!.id).toArray();
  const subs = topics.filter((t) => t.level === 2);
  const topicById = new Map(topics.map((t) => [t.id, t]));
  const byKey = new Map(subs.map((s) => [s.key, s]));
  let pool: PlannerSubtopic[] = subs.map((s) => ({
    id: s.id,
    topicId: s.parentId!,
    topicName: topicById.get(s.parentId!)?.name ?? "",
    name: s.name,
    importance: s.importance,
    productionCritical: s.productionCritical,
    mastery: computeSubtopicMastery(s.id, evidence).estimate,
  }));

  // Focus restriction from user-entered subtopics (matched by name against the map).
  if (cfg.focusTopics.length && cfg.mode === "full") {
    const wanted = cfg.focusTopics.map(normalize);
    const hit = pool.filter((p) => wanted.some((w) => normalize(p.name).includes(w) || normalize(p.topicName).includes(w) || w.includes(normalize(p.name))));
    if (hit.length >= 3) pool = hit;
  }

  if (cfg.mode === "gap" || cfg.mode === "practice") {
    let targets = new Set(cfg.targetSubtopicIds);
    if (!targets.size) {
      const open = await db.gaps.where("subjectId").equals(subject!.id).filter((g) => g.status !== "resolved").toArray();
      targets = new Set(open.map((g) => g.subtopicId));
      if (!targets.size) for (const p of pool) if (p.mastery !== null && p.mastery < 60) targets.add(p.id);
    }
    if (!targets.size) throw new Error("No known weaknesses for this subject yet — run a full assessment first.");
    const prereqOf = new Map<string, string[]>();
    for (const id of targets) {
      const s = subs.find((x) => x.id === id);
      for (const name of s?.prerequisites ?? []) {
        const p = byKey.get(normalize(name));
        if (p && !targets.has(p.id)) prereqOf.set(p.id, [...(prereqOf.get(p.id) ?? []), id]);
      }
    }
    pool = pool
      .filter((p) => targets.has(p.id) || prereqOf.has(p.id))
      .map((p) => ({ ...p, targeted: targets.has(p.id), prerequisiteOf: prereqOf.get(p.id) }));
  } else if (cfg.mode === "mastery") {
    const advanced = pool.filter((p) => p.importance >= 2);
    if (advanced.length >= 5) pool = advanced;
  }

  const { slots, notes } = planBlueprint({
    seed: a.id,
    count: cfg.questionCount,
    mode: cfg.mode,
    difficulty: cfg.difficulty,
    typePreferences: cfg.typePreferences,
    codeRelevance: subject!.codeRelevance,
    subtopics: pool,
  });
  await patch(a.id, {
    subjectId: subject!.id,
    title: subject!.name,
    blueprint: slots,
    blueprintNotes: notes,
    generation: { ...a.generation, state: "generating", target: slots.length },
    evaluation: { ...a.evaluation, target: slots.length },
  });
}

export async function mergeMap(name: string, subject: Subject | undefined, map: MapOutput) {
  const now = Date.now();
  return db.transaction("rw", db.subjects, db.topics, async () => {
    if (!subject) {
      subject = { id: uid(), name: name.trim(), slug: slugify(name), codeRelevance: map.codeRelevance, codeLanguage: map.primaryCodeLanguage, createdAt: now, updatedAt: now };
      await db.subjects.add(subject);
    } else {
      await db.subjects.update(subject.id, { codeRelevance: map.codeRelevance, codeLanguage: map.primaryCodeLanguage, updatedAt: now });
    }
    const sid = subject.id;
    const existing = await db.topics.where("subjectId").equals(sid).toArray();
    const find = (parentId: string | null, key: string) => existing.find((t) => t.parentId === parentId && t.key === key);
    let order = existing.length;
    for (const t of map.topics) {
      const key = normalize(t.name);
      let topic = find(null, key);
      if (!topic) {
        topic = { id: uid(), subjectId: sid, parentId: null, level: 1, name: t.name.trim(), key, description: t.description, importance: t.importance as 1 | 2 | 3, prerequisites: [], productionCritical: false, order: order++, createdAt: now };
        await db.topics.add(topic);
        existing.push(topic);
      }
      for (const s of t.subtopics) {
        const skey = normalize(s.name);
        // a subtopic name already present under another topic stays where it is (keeps history linked)
        if (existing.some((x) => x.level === 2 && x.key === skey)) continue;
        const node: TopicNode = {
          id: uid(),
          subjectId: sid,
          parentId: topic.id,
          level: 2,
          name: s.name.trim(),
          key: skey,
          importance: s.importance as 1 | 2 | 3,
          prerequisites: s.prerequisites,
          productionCritical: s.productionCritical,
          order: order++,
          createdAt: now,
        };
        await db.topics.add(node);
        existing.push(node);
      }
    }
    return { subject: (await db.subjects.get(sid))!, topics: existing };
  });
}

// ---------------------------------------------------------------- stage 3

const FALLBACK_TYPE: Partial<Record<QuestionType, QuestionType>> = {
  code_output: "code_debug",
  code_debug: "scenario",
  code_implement: "architecture",
  incident: "scenario",
  mcq_multi: "mcq_single",
  misconception: "mcq_single",
  comparison: "subjective",
  architecture: "scenario",
  performance: "scenario",
};
const MAX_SLOT_ATTEMPTS = 6;

async function generateQuestions(assessmentId: string, signal?: AbortSignal) {
  const settings = await getSettings();
  const a0 = (await db.assessments.get(assessmentId))!;
  const subject = (await db.subjects.get(a0.subjectId!))!;
  const topics = await db.topics.where("subjectId").equals(subject.id).toArray();
  const nameOf = new Map(topics.map((t) => [t.id, t.name]));
  // Fingerprints of every question ever asked for this subject → no repeats across retests.
  const history = await db.questions.where("subjectId").equals(subject.id).toArray();
  const known = history.map((q) => q.fingerprint);
  const summariesBySub = new Map<string, string[]>();
  for (const q of history) summariesBySub.set(q.subtopicId, [...(summariesBySub.get(q.subtopicId) ?? []), q.summary]);
  const weakness = new Map<string, string[]>();
  if (a0.config.mode !== "full") {
    const ev = await db.evidence.where("subjectId").equals(subject.id).toArray();
    for (const e of ev) if (e.ratio < 0.7) weakness.set(e.subtopicId, [...(weakness.get(e.subtopicId) ?? []), ...e.misconceptions, ...e.missingConcepts]);
  }

  for (let round = 0; round < MAX_SLOT_ATTEMPTS; round++) {
    if (signal?.aborted) return;
    const a = (await db.assessments.get(assessmentId))!;
    if (a.generation.state === "done") return; // stopped (possibly from another tab)
    const pending = a.blueprint.filter((s) => !s.questionId);
    if (!pending.length) break;

    // Small batches run in parallel: output length dominates latency, so 4-5 questions per call
    // across several concurrent calls finishes much sooner than a few large calls.
    // The very first batch is tiny so the learner can start answering quickly.
    const batches: BlueprintSlot[][] = [];
    let cur: BlueprintSlot[] = [];
    const firstRound = a.generation.generated === 0 && round === 0;
    for (const s of pending) {
      cur.push(s);
      const heavy = cur.some((x) => ["code_debug", "code_output", "code_implement", "incident", "architecture"].includes(x.type));
      const size = firstRound && batches.length === 0 ? 3 : heavy ? 4 : 5;
      if (cur.length >= size) {
        batches.push(cur);
        cur = [];
      }
    }
    if (cur.length) batches.push(cur);

    const results = await pool(batches, settings.generationConcurrency, async (batch) => {
      if (signal?.aborted) return;
      const slots: SlotInput[] = batch.map((s) => ({
        slotId: s.slotId,
        topic: nameOf.get(s.topicId) ?? "",
        subtopic: nameOf.get(s.subtopicId) ?? "",
        type: s.attempts >= 3 ? (FALLBACK_TYPE[s.type] ?? "subjective") : s.type,
        difficulty: s.difficulty,
        skill: s.skill,
      }));
      const avoid = [...new Set(batch.flatMap((s) => summariesBySub.get(s.subtopicId) ?? []))].slice(-150);
      const notes = [...new Set(batch.flatMap((s) => weakness.get(s.subtopicId) ?? []))].slice(0, 30);
      const res = await callAi<GenerateResult>(
        "generate",
        {
          subject: subject.name,
          scope: a.config.scope,
          experience: a.config.experience,
          language: a.config.language,
          codeLanguage: subject.codeLanguage || "text",
          technical: subject.codeRelevance >= TECHNICAL_THRESHOLD,
          mode: a.config.mode,
          slots,
          avoid,
          weaknessNotes: notes.length ? notes : undefined,
          validate: settings.validateQuestions,
        },
        { assessmentId, signal },
      );
      if (signal?.aborted) return;
      await storeBatch(assessmentId, subject.id, slots, res, known, summariesBySub);
    });

    if (signal?.aborted) return;
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    if (failed.length) {
      const msg = (failed[0].reason as Error).message;
      const cur2 = (await db.assessments.get(assessmentId))!;
      await patch(assessmentId, { generation: { ...cur2.generation, failures: cur2.generation.failures + failed.length, lastError: msg } });
      // Non-retryable errors (bad key, no credits) won't improve by looping.
      if (failed.every((f) => (f.reason as { retryable?: boolean }).retryable === false)) throw new Error(msg);
    }
  }

  const a = (await db.assessments.get(assessmentId))!;
  const missing = a.blueprint.filter((s) => !s.questionId).length;
  if (missing) throw new Error(`${missing} question slot(s) could not be generated after several attempts${a.generation.lastError ? `: ${a.generation.lastError}` : ""}. Retry to continue — generated questions are kept.`);
  await patch(assessmentId, { generation: { ...a.generation, state: "done", generated: a.blueprint.length, lastError: undefined } });
}

async function storeBatch(
  assessmentId: string,
  subjectId: string,
  slots: SlotInput[],
  res: GenerateResult,
  known: string[][],
  summariesBySub: Map<string, string[]>,
) {
  const typeBySlot = new Map(slots.map((s) => [s.slotId, s.type]));
  const settingsModel = (await getSettings()).models.generate.model;
  await db.transaction("rw", db.assessments, db.questions, async () => {
    const a = (await db.assessments.get(assessmentId))!;
    if (a.generation.state === "done") return; // stopped while this batch was in flight
    const rejectedReasons = new Map(res.rejected.map((r) => [r.slotId, r.reasons.join("; ")]));
    for (const g of res.accepted) {
      const slot = a.blueprint.find((s) => s.slotId === g.slotId);
      if (!slot || slot.questionId) continue;
      const fp = fingerprint(dedupeText(g));
      if (findDuplicate(fp, known) >= 0) {
        rejectedReasons.set(g.slotId, "near-duplicate of an existing question");
        continue;
      }
      const q: Question = {
        id: uid(),
        assessmentId,
        subjectId,
        order: a.blueprint.indexOf(slot),
        slotId: slot.slotId,
        topicId: slot.topicId,
        subtopicId: slot.subtopicId,
        type: typeBySlot.get(g.slotId) ?? slot.type,
        difficulty: slot.difficulty,
        skill: slot.skill,
        summary: g.summary,
        fingerprint: fp,
        prompt: g.prompt,
        code: g.code || null,
        codeLanguage: g.codeLanguage || null,
        options: g.options ?? null,
        correctOptionIds: g.correctOptionIds ?? null,
        explanation: g.explanation,
        rubric: { ...g.rubric, version: RUBRIC_VERSION },
        model: res.model || settingsModel || "server default",
        promptVersion: PROMPT_VERSION,
        createdAt: Date.now(),
      };
      await db.questions.add(q);
      known.push(fp);
      summariesBySub.set(slot.subtopicId, [...(summariesBySub.get(slot.subtopicId) ?? []), g.summary]);
      slot.questionId = q.id;
      slot.type = q.type;
      slot.lastError = undefined;
    }
    for (const s of slots) {
      const slot = a.blueprint.find((x) => x.slotId === s.slotId);
      if (slot && !slot.questionId) {
        slot.attempts++;
        slot.lastError = rejectedReasons.get(s.slotId) ?? "not returned";
      }
    }
    const generated = a.blueprint.filter((s) => s.questionId).length;
    await db.assessments.update(assessmentId, {
      blueprint: a.blueprint,
      generation: { ...a.generation, generated, batchesDone: a.generation.batchesDone + 1 },
      updatedAt: Date.now(),
    });
  });
}

/** Questions in blueprint order (only generated ones). */
export async function orderedQuestions(assessmentId: string) {
  return db.questions.where("[assessmentId+order]").between([assessmentId, -Infinity], [assessmentId, Infinity]).toArray();
}

export type { Subject, TopicNode };
