// Central domain vocabulary. Everything numeric here is an application heuristic,
// not a scientifically validated proficiency measurement.

export const QUESTION_TYPES = [
  "mcq_single",
  "mcq_multi",
  "misconception",
  "subjective",
  "scenario",
  "incident",
  "comparison",
  "code_debug",
  "code_output",
  "code_implement",
  "edge_case",
  "architecture",
  "performance",
] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

/** Types graded deterministically from an answer key. */
export const OBJECTIVE_TYPES: readonly QuestionType[] = ["mcq_single", "mcq_multi", "misconception"];
export const isObjective = (t: QuestionType) => OBJECTIVE_TYPES.includes(t);
/** Subjects at or above this code relevance get code snippets and the code editor. */
export const TECHNICAL_THRESHOLD = 0.35;
/** Types whose answer is primarily code typed into the editor (technical subjects only). */
export const CODE_ANSWER_TYPES: readonly QuestionType[] = ["code_implement"];
/** Types whose prompt must include a code snippet. */
export const CODE_PROMPT_TYPES: readonly QuestionType[] = ["code_debug", "code_output"];
/** Types that demonstrate applied/practical knowledge (needed for mastery classification). */
export const PRACTICAL_TYPES: readonly QuestionType[] = [
  "scenario",
  "incident",
  "code_debug",
  "code_output",
  "code_implement",
  "edge_case",
  "architecture",
  "performance",
  "comparison",
];

export const QUESTION_TYPE_LABEL: Record<QuestionType, string> = {
  mcq_single: "Single choice",
  mcq_multi: "Multiple select",
  misconception: "Misconception check",
  subjective: "Explain / how it works",
  scenario: "Real-world scenario",
  incident: "Case investigation",
  comparison: "Trade-off comparison",
  code_debug: "Find the error",
  code_output: "Predict the outcome",
  code_implement: "Build / draft",
  edge_case: "Edge case / exception",
  architecture: "Design / structure",
  performance: "Optimization",
};

/** Question-type groups used for the default distribution table and user preferences. */
export const TYPE_GROUPS = [
  { key: "objective", label: "MCQ & multiple-select", share: 0.2, types: { mcq_single: 0.5, mcq_multi: 0.3, misconception: 0.2 } },
  { key: "subjective", label: "Subjective & how it works", share: 0.15, types: { subjective: 1 } },
  { key: "scenario", label: "Real-world scenarios", share: 0.2, types: { scenario: 0.6, incident: 0.2, comparison: 0.2 } },
  { key: "code", label: "Find the error & predict the outcome", share: 0.15, types: { code_debug: 0.55, code_output: 0.45 } },
  { key: "edge", label: "Edge cases & exceptions", share: 0.15, types: { edge_case: 1 } },
  { key: "design", label: "Build, design & optimization", share: 0.15, types: { code_implement: 0.34, architecture: 0.33, performance: 0.33 } },
] as const satisfies readonly {
  key: string;
  label: string;
  share: number;
  types: Partial<Record<QuestionType, number>>;
}[];
export type TypeGroupKey = (typeof TYPE_GROUPS)[number]["key"];

export const DIFFICULTIES = ["beginner", "intermediate", "advanced", "expert"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const DIFFICULTY_MODES = ["beginner", "intermediate", "advanced", "expert", "mixed", "adaptive"] as const;
export type DifficultyMode = (typeof DIFFICULTY_MODES)[number];

export const EXPERIENCE_LEVELS = ["0-1 years", "1-3 years", "3-5 years", "5-8 years", "8+ years"] as const;
export const LANGUAGES = ["English", "Hindi", "Hinglish"] as const;
export type QuestionLanguage = (typeof LANGUAGES)[number];

export const ASSESSMENT_MODES = ["full", "gap", "mastery", "practice"] as const;
export type AssessmentMode = (typeof ASSESSMENT_MODES)[number];
export const ASSESSMENT_MODE_LABEL: Record<AssessmentMode, string> = {
  full: "Full assessment",
  gap: "Gap assessment",
  mastery: "Mastery challenge",
  practice: "Revision practice",
};

export const MIN_FORMAL_QUESTIONS = 20;
export const PRACTICE_QUESTIONS = 6;
export const QUICK_COUNTS = [20, 30, 50, 75, 100] as const;

/** Cognitive abilities the blueprint spreads questions across. */
export const SKILLS = [
  "fundamentals",
  "internals",
  "implementation",
  "debugging",
  "performance",
  "edge_cases",
  "security",
  "failure_handling",
  "tradeoffs",
  "production",
] as const;
export type Skill = (typeof SKILLS)[number];
export const SKILL_LABEL: Record<Skill, string> = {
  fundamentals: "Fundamental understanding",
  internals: "How it works internally",
  implementation: "Practical application",
  debugging: "Error detection / debugging",
  performance: "Optimization",
  edge_cases: "Edge cases & exceptions",
  security: "Risk, compliance & security",
  failure_handling: "Failure & exception handling",
  tradeoffs: "Trade-offs & judgment",
  production: "Real-world practice",
};
/** Which skills a question type can naturally exercise (first = preferred). */
export const TYPE_SKILLS: Record<QuestionType, Skill[]> = {
  mcq_single: ["fundamentals", "internals", "security", "performance"],
  mcq_multi: ["fundamentals", "internals", "security", "failure_handling"],
  misconception: ["fundamentals", "internals"],
  subjective: ["internals", "fundamentals", "tradeoffs"],
  scenario: ["production", "failure_handling", "security", "implementation"],
  incident: ["production", "debugging", "failure_handling"],
  comparison: ["tradeoffs"],
  code_debug: ["debugging", "implementation", "security"],
  code_output: ["internals", "debugging"],
  code_implement: ["implementation"],
  edge_case: ["edge_cases", "failure_handling", "security"],
  architecture: ["tradeoffs", "production"],
  performance: ["performance"],
};

/** Evaluation rubric dimensions and their default weights. */
export const DIMENSIONS = [
  { key: "technical_correctness", label: "Technical correctness", weight: 0.3 },
  { key: "conceptual_understanding", label: "Conceptual understanding", weight: 0.2 },
  { key: "practical_application", label: "Practical application", weight: 0.15 },
  { key: "reasoning_quality", label: "Reasoning quality", weight: 0.15 },
  { key: "edge_case_awareness", label: "Edge-case awareness", weight: 0.1 },
  { key: "best_practices", label: "Professional best practices", weight: 0.1 },
] as const;
export type DimensionKey = (typeof DIMENSIONS)[number]["key"];

/** Dimensions that are irrelevant for a given type (weights get renormalised without them). */
export const IRRELEVANT_DIMENSIONS: Partial<Record<QuestionType, DimensionKey[]>> = {
  subjective: ["best_practices"],
  code_output: ["practical_application", "best_practices"],
  comparison: ["edge_case_awareness"],
};

export const CONFIDENCE_LEVELS = [
  { value: 0, key: "guessing", label: "Guessing", probability: 0.25 },
  { value: 1, key: "slightly", label: "Slightly confident", probability: 0.5 },
  { value: 2, key: "confident", label: "Confident", probability: 0.75 },
  { value: 3, key: "very", label: "Very confident", probability: 0.95 },
] as const;
export type ConfidenceValue = 0 | 1 | 2 | 3;

export const DEFAULT_MASTERY_THRESHOLDS = [
  { max: 20, label: "Very weak", tone: "red" },
  { max: 40, label: "Weak", tone: "red" },
  { max: 60, label: "Partial understanding", tone: "amber" },
  { max: 80, label: "Good understanding", tone: "green" },
  { max: 90, label: "Strong understanding", tone: "green" },
  { max: 100, label: "Demonstrated mastery", tone: "green" },
] as const;
export type MasteryThreshold = { max: number; label: string; tone: "red" | "amber" | "green" };

export const REVISION_INTERVALS_DAYS = [1, 3, 7, 14, 30] as const;

export const GAP_CATEGORIES = [
  { key: "critical", label: "Critical gaps" },
  { key: "fundamentals", label: "Missing fundamentals" },
  { key: "misconception", label: "Incorrect assumptions" },
  { key: "practical", label: "Weak practical knowledge" },
  { key: "internals", label: "How-it-works gaps" },
  { key: "edge_cases", label: "Edge-case knowledge gaps" },
  { key: "performance", label: "Optimization gaps" },
  { key: "security_reliability", label: "Risk, security & reliability gaps" },
] as const;
export type GapCategory = (typeof GAP_CATEGORIES)[number]["key"];
