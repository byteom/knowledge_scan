// Local-first persistence in the browser's IndexedDB (no server database).
// Data is never deleted by the app; the browser is asked to keep it persistent.
import Dexie, { type EntityTable } from "dexie";
import type {
  AiUsageLog,
  Answer,
  AppSettings,
  Assessment,
  AssessmentResult,
  Evaluation,
  KnowledgeGap,
  LearningPlan,
  MasteryEvidence,
  Question,
  RevisionItem,
  Subject,
  TopicNode,
} from "@/lib/domain/types";
import { DEFAULT_MASTERY_THRESHOLDS } from "@/lib/domain/constants";

export class KnowledgeDB extends Dexie {
  subjects!: EntityTable<Subject, "id">;
  topics!: EntityTable<TopicNode, "id">;
  assessments!: EntityTable<Assessment, "id">;
  questions!: EntityTable<Question, "id">;
  answers!: EntityTable<Answer, "id">;
  evaluations!: EntityTable<Evaluation, "id">;
  results!: EntityTable<AssessmentResult, "id">;
  evidence!: EntityTable<MasteryEvidence, "id">;
  gaps!: EntityTable<KnowledgeGap, "id">;
  plans!: EntityTable<LearningPlan, "id">;
  revisions!: EntityTable<RevisionItem, "id">;
  aiUsage!: EntityTable<AiUsageLog, "id">;
  settings!: EntityTable<AppSettings, "id">;

  constructor(name = "knowledge-scan") {
    super(name);
    this.version(1).stores({
      subjects: "id, &slug, updatedAt",
      topics: "id, subjectId, parentId, [subjectId+level], [subjectId+parentId+key]",
      assessments: "id, subjectId, status, createdAt, [subjectId+createdAt]",
      questions: "id, assessmentId, subjectId, subtopicId, [assessmentId+order], &[assessmentId+slotId]",
      answers: "id, assessmentId",
      evaluations: "id, assessmentId, questionId, [assessmentId+current], [questionId+revision]",
      results: "id, subjectId, createdAt",
      evidence: "id, subjectId, subtopicId, assessmentId, [subjectId+formal], at",
      gaps: "id, subjectId, status, primaryCategory, updatedAt",
      plans: "id, subjectId, createdAt",
      revisions: "id, subjectId, dueAt",
      aiUsage: "id, task, at, assessmentId",
      settings: "id",
    });
  }
}

export const db = new KnowledgeDB();

export const uid = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const DEFAULT_SETTINGS: AppSettings = {
  id: "app",
  models: {
    map: { model: "", reasoningEffort: "medium", maxTokens: null },
    generate: { model: "", reasoningEffort: "medium", maxTokens: null },
    validate: { model: "", reasoningEffort: "low", maxTokens: null },
    evaluate: { model: "", reasoningEffort: "medium", maxTokens: null },
    analyze: { model: "", reasoningEffort: "low", maxTokens: null },
    plan: { model: "", reasoningEffort: "medium", maxTokens: null },
  },
  evaluationConcurrency: 4,
  generationConcurrency: 4,
  validateQuestions: true,
  secondPassThreshold: 0.35,
  masteryThresholds: DEFAULT_MASTERY_THRESHOLDS.map((t) => ({ ...t })),
  defaultLanguage: "English",
  defaultExperience: "3-5 years",
  autoDownloadReport: true,
  defaultProvider: "",
  providerKeys: {},
  settingsVersion: 2,
  updatedAt: 0,
};

export async function getSettings(database: KnowledgeDB = db): Promise<AppSettings> {
  const s = await database.settings.get("app");
  if (!s) return DEFAULT_SETTINGS;
  const merged = { ...DEFAULT_SETTINGS, ...s, models: { ...DEFAULT_SETTINGS.models, ...s.models } };
  if ((s.settingsVersion ?? 1) < 2) {
    // v1 stored "sarvam-105b" as an explicit default, which silently overrode the server's env model.
    for (const k of Object.keys(merged.models) as (keyof AppSettings["models"])[]) {
      if (merged.models[k].model === "sarvam-105b") merged.models[k] = { ...merged.models[k], model: "" };
    }
    if (merged.generationConcurrency === 2) merged.generationConcurrency = DEFAULT_SETTINGS.generationConcurrency;
    merged.settingsVersion = 2;
  }
  return merged;
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
