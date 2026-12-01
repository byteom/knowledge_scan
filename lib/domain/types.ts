// Persistent record shapes (stored in the browser's IndexedDB; see lib/db.ts).
import type {
  AssessmentMode,
  ConfidenceValue,
  DimensionKey,
  Difficulty,
  DifficultyMode,
  GapCategory,
  QuestionLanguage,
  QuestionType,
  Skill,
  TypeGroupKey,
} from "./constants";
import type { AnalyzeOutput, AiUsage, ReasoningEffort, RubricOutput } from "@/lib/ai/schemas";

export type ID = string;

export interface Subject {
  id: ID;
  name: string;
  slug: string; // unique
  codeRelevance: number;
  codeLanguage: string;
  createdAt: number;
  updatedAt: number;
}

/** Topic (level 1) or subtopic (level 2) of a subject's knowledge map. */
export interface TopicNode {
  id: ID;
  subjectId: ID;
  parentId: ID | null;
  level: 1 | 2;
  name: string;
  key: string; // normalised name, unique per (subjectId, parentId)
  description?: string;
  importance: 1 | 2 | 3;
  prerequisites: string[]; // subtopic names
  productionCritical: boolean;
  order: number;
  createdAt: number;
}

export interface AssessmentConfig {
  subjectName: string;
  scope?: string;
  focusTopics: string[];
  experience: string;
  difficulty: DifficultyMode;
  questionCount: number;
  typePreferences: TypeGroupKey[]; // empty = default mixed distribution
  language: QuestionLanguage;
  durationMinutes: number | null;
  mode: AssessmentMode;
  /** Subtopic ids to concentrate on (gap/retest/practice). */
  targetSubtopicIds: ID[];
  /** Assessment this one retests, if any. */
  retestOf?: ID;
}

export interface BlueprintSlot {
  slotId: string;
  topicId: ID;
  subtopicId: ID;
  type: QuestionType;
  difficulty: Difficulty;
  skill: Skill;
  /** Filled when a question for this slot has been accepted. */
  questionId?: ID;
  attempts: number;
  lastError?: string;
}

/** Exam lifecycle (independent of question generation, so users can start before generation finishes). */
export type AssessmentStatus = "not_started" | "in_progress" | "paused" | "evaluating" | "completed";
export type GenerationState = "mapping" | "generating" | "done" | "failed";

export interface Assessment {
  id: ID;
  subjectId: ID | null; // null until mapping completes
  title: string;
  config: AssessmentConfig;
  formal: boolean; // formal assessments affect mastery; practice does not
  status: AssessmentStatus;
  blueprint: BlueprintSlot[];
  blueprintNotes: string[];
  generation: {
    state: GenerationState;
    generated: number;
    target: number;
    batchesDone: number;
    failures: number;
    lastError?: string;
    /** Set when the user stopped generation early and kept the questions generated so far. */
    stoppedEarly?: { at: number; requested: number };
  };
  evaluation: { done: number; target: number; failures: number; lastError?: string };
  analysisStatus: "pending" | "done" | "failed" | "skipped";
  currentIndex: number;
  elapsedSeconds: number;
  createdAt: number;
  startedAt?: number;
  submittedAt?: number;
  completedAt?: number;
  updatedAt: number;
}

export interface QuestionOption {
  id: string;
  text: string;
}

export interface Question {
  id: ID;
  assessmentId: ID;
  subjectId: ID;
  order: number;
  slotId: string;
  topicId: ID;
  subtopicId: ID;
  type: QuestionType;
  difficulty: Difficulty;
  skill: Skill;
  summary: string;
  fingerprint: string[];
  prompt: string;
  code?: string | null;
  codeLanguage?: string | null;
  options?: QuestionOption[] | null;
  correctOptionIds?: string[] | null;
  explanation: string;
  rubric: RubricOutput & { version: string };
  model: string;
  promptVersion: string;
  createdAt: number;
}

export interface Answer {
  id: ID; // = questionId
  assessmentId: ID;
  questionId: ID;
  text: string;
  code: string;
  selectedOptionIds: string[];
  confidence: ConfidenceValue | null;
  dontKnow: boolean;
  markedForReview: boolean;
  visited: boolean;
  timeSpentSeconds: number;
  updatedAt: number;
}

export type Outcome = "correct" | "partial" | "incorrect" | "skipped" | "dont_know";

export interface Evaluation {
  id: ID;
  assessmentId: ID;
  questionId: ID;
  revision: number; // 1 = original; re-evaluations increment
  current: 0 | 1; // indexed flag
  score: number;
  maxScore: number;
  ratio: number;
  outcome: Outcome;
  method: "deterministic" | "ai" | "ai_two_pass" | "none";
  dimensions: { key: DimensionKey; applicable: boolean; score: number; weight: number; note: string }[];
  correctPoints: string[];
  incorrectPoints: string[];
  missingConcepts: string[];
  misconceptions: string[];
  missedEdgeCases: string[];
  justification: string;
  improvements: string[];
  idealAnswer: string;
  relevantSubtopics: string[];
  uncertainty: number;
  flags: string[];
  model: string | null;
  rubricVersion: string;
  evaluationVersion: string;
  evaluatedAt: number;
  passes?: unknown[];
}

export interface ScoreBucket {
  key: string;
  label: string;
  attempted: number;
  total: number;
  score: number; // sum of ratios
  pct: number | null; // null when nothing attempted
}

export interface CalibrationReport {
  matrix: { highCorrect: number; highIncorrect: number; lowCorrect: number; lowIncorrect: number };
  dontKnow: number;
  noConfidence: number;
  brier: number | null;
  overconfidentQuestionIds: ID[];
  underconfidentQuestionIds: ID[];
  byLevel: { level: number; label: string; count: number; meanRatio: number | null }[];
}

export interface AssessmentResult {
  id: ID; // = assessmentId
  assessmentId: ID;
  subjectId: ID;
  formal: boolean;
  createdAt: number;
  updatedAt: number;
  totalQuestions: number;
  attempted: number;
  counts: Record<Outcome, number>;
  overallPct: number;
  totalScore: number;
  maxScore: number;
  coveragePct: number; // subtopics with evidence / subtopics in map
  coveredSubtopics: number;
  totalSubtopics: number;
  evidence: { level: EvidenceLevel; notes: string[] };
  byTopic: ScoreBucket[];
  bySubtopic: ScoreBucket[];
  byDifficulty: ScoreBucket[];
  byType: ScoreBucket[];
  skills: ScoreBucket[];
  dimensions: ScoreBucket[];
  heatmap: { topicId: ID; topic: string; cells: Record<Difficulty, { n: number; pct: number | null }> }[];
  calibration: CalibrationReport;
  strongest: { subtopicId: ID; name: string; pct: number }[];
  weakest: { subtopicId: ID; name: string; pct: number }[];
  analysis?: AnalyzeOutput;
  flaggedEvaluations: number;
  revisions: { at: number; overallPct: number; reason: string }[];
}

export type EvidenceLevel = "none" | "insufficient" | "limited" | "moderate" | "strong";

/** One demonstrated-performance data point for a subtopic (one per evaluated question). */
export interface MasteryEvidence {
  id: ID; // `${questionId}`
  subjectId: ID;
  topicId: ID;
  subtopicId: ID;
  assessmentId: ID;
  questionId: ID;
  type: QuestionType;
  difficulty: Difficulty;
  ratio: number;
  outcome: Outcome;
  confidence: ConfidenceValue | null;
  formal: 0 | 1;
  retest: 0 | 1;
  misconceptions: string[];
  missingConcepts: string[];
  at: number;
}

export interface KnowledgeGap {
  id: ID; // `${subtopicId}`
  subjectId: ID;
  topicId: ID;
  subtopicId: ID;
  concept: string;
  topic: string;
  categories: GapCategory[];
  primaryCategory: GapCategory;
  severity: number; // 0..1, higher = more urgent
  scorePct: number;
  evidence: string[];
  relatedQuestionIds: ID[];
  whyItMatters?: string;
  prerequisites: string[];
  whatToLearn: string[];
  approach?: string;
  exercise?: string;
  status: "open" | "studied" | "resolved";
  sourceAssessmentId: ID;
  createdAt: number;
  updatedAt: number;
}

export interface LearningPlan {
  id: ID; // = assessmentId
  assessmentId: ID;
  subjectId: ID;
  steps: { id: string; title: string; detail: string; subtopicId: ID | null; kind: "study" | "practice" | "retest"; studied: boolean }[];
  createdAt: number;
}

export interface RevisionItem {
  id: ID; // = subtopicId
  subjectId: ID;
  subtopicId: ID;
  intervalIndex: number;
  dueAt: number;
  lastReviewedAt: number;
  history: { at: number; pct: number; formal: boolean; assessmentId: ID }[];
}

export interface AiUsageLog extends AiUsage {
  id: ID;
  task: string;
  ok: boolean;
  error?: string;
  assessmentId?: ID;
  at: number;
}

export interface TaskModelSetting {
  /** "" = use the default provider. */
  provider?: "" | "sarvam" | "groq" | "openrouter";
  /** "" = use the provider's default model (server env var / built-in default). */
  model: string;
  reasoningEffort: ReasoningEffort;
  maxTokens: number | null;
}

export interface AppSettings {
  id: "app";
  models: Record<"map" | "generate" | "validate" | "evaluate" | "analyze" | "plan", TaskModelSetting>;
  evaluationConcurrency: number;
  generationConcurrency: number;
  validateQuestions: boolean;
  secondPassThreshold: number; // uncertainty above which a second pass runs
  masteryThresholds: { max: number; label: string; tone: "red" | "amber" | "green" }[];
  defaultLanguage: QuestionLanguage;
  defaultExperience: string;
  autoDownloadReport: boolean;
  persistenceGranted?: boolean;
  /** "" = the server's default provider. */
  defaultProvider?: "" | "sarvam" | "groq" | "openrouter";
  /**
   * The user's own API keys. Stored only in this browser (IndexedDB), sent only to this app's
   * server per request, never included in backups.
   */
  providerKeys?: Partial<Record<"sarvam" | "groq" | "openrouter", string>>;
  settingsVersion?: number;
  updatedAt: number;
}
