// Zod schemas shared by the AI route handlers (server) and the orchestrators (client).
// AI outputs are always parsed through these before anything is stored.
import * as z from "zod";
import { DIFFICULTIES, DIMENSIONS, QUESTION_TYPES, SKILLS } from "@/lib/domain/constants";

export const AI_TASKS = ["map", "generate", "validate", "evaluate", "analyze", "plan"] as const;
export type AiTask = (typeof AI_TASKS)[number];

export const REASONING_EFFORTS = ["low", "medium", "high"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

const dimensionKey = z.enum(DIMENSIONS.map((d) => d.key) as [string, ...string[]]);
const questionType = z.enum(QUESTION_TYPES);
const difficulty = z.enum(DIFFICULTIES);
const skill = z.enum(SKILLS);
const str = (max = 4000) => z.string().max(max);
const strList = (n = 20, max = 600) => z.array(z.string().max(max)).max(n);

const providerId = z.enum(["sarvam", "groq", "openrouter"]);

/** Per-request model overrides; the server re-validates them. API keys travel in headers, never here. */
export const aiOptions = z.object({
  provider: providerId.optional(),
  model: z.string().max(128).optional(),
  reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
  maxTokens: z.number().int().min(256).max(32000).optional(),
  /** Independent model/effort for the question-validation pass inside "generate". */
  validationProvider: providerId.optional(),
  validationModel: z.string().max(128).optional(),
  validationEffort: z.enum(REASONING_EFFORTS).optional(),
});
export type AiOptions = z.infer<typeof aiOptions>;

// ---------------------------------------------------------------- map
export const mapInput = z.object({
  subject: str(200).min(1),
  scope: str(4000).optional(),
  focusTopics: strList(50, 200).optional(),
  experience: str(40),
  existingTopics: strList(200, 200).optional(),
});
export const mapOutput = z.object({
  subject: z.string(),
  codeRelevance: z.number().min(0).max(1),
  primaryCodeLanguage: z.string(),
  topics: z
    .array(
      z.object({
        name: z.string().min(1),
        description: z.string(),
        importance: z.number().int().min(1).max(3),
        subtopics: z
          .array(
            z.object({
              name: z.string().min(1),
              importance: z.number().int().min(1).max(3),
              prerequisites: z.array(z.string()),
              productionCritical: z.boolean(),
            }),
          )
          .min(1),
      }),
    )
    .min(2),
});
export type MapOutput = z.infer<typeof mapOutput>;

// ---------------------------------------------------------------- generate
export const slotSchema = z.object({
  slotId: z.string().max(64),
  topic: str(200),
  subtopic: str(200),
  type: questionType,
  difficulty,
  skill,
});
export type SlotInput = z.infer<typeof slotSchema>;

export const generateInput = z.object({
  subject: str(200),
  scope: str(4000).optional(),
  experience: str(40),
  language: z.enum(["English", "Hindi", "Hinglish"]),
  codeLanguage: str(40),
  /** False for non-programming subjects (law, commerce…): no program code in questions. */
  technical: z.boolean().default(true),
  mode: z.enum(["full", "gap", "mastery", "practice"]),
  slots: z.array(slotSchema).min(1).max(12),
  /** One-line summaries of questions that already exist; the model must not repeat them. */
  avoid: strList(150, 200),
  /** Known weaknesses for gap/retest generation (short notes). */
  weaknessNotes: strList(30, 300).optional(),
  validate: z.boolean().default(true),
});
export type GenerateInput = z.infer<typeof generateInput>;

export const rubricSchema = z.object({
  keyPoints: z
    .array(z.object({ point: z.string(), weight: z.number().min(0).max(1) }))
    .max(12),
  dimensions: z
    .array(z.object({ key: dimensionKey, weight: z.number().min(0).max(1), criteria: z.string() }))
    .max(6),
  idealAnswer: z.string(),
  acceptableAlternatives: z.array(z.string()).max(8),
  commonMisconceptions: z.array(z.string()).max(8),
  edgeCases: z.array(z.string()).max(8),
});
export type RubricOutput = z.infer<typeof rubricSchema>;

export const generatedQuestion = z.object({
  slotId: z.string(),
  summary: z.string().max(300),
  prompt: z.string().min(10),
  code: z.string().optional().nullable(),
  codeLanguage: z.string().optional().nullable(),
  options: z.array(z.object({ id: z.string(), text: z.string() })).optional().nullable(),
  correctOptionIds: z.array(z.string()).optional().nullable(),
  explanation: z.string(),
  rubric: rubricSchema,
});
export type GeneratedQuestion = z.infer<typeof generatedQuestion>;
export const generateModelOutput = z.object({ questions: z.array(generatedQuestion) });

export const validateModelOutput = z.object({
  results: z.array(
    z.object({
      slotId: z.string(),
      verdict: z.enum(["accept", "reject"]),
      issues: z.array(z.string()),
    }),
  ),
});

export const generateResult = z.object({
  /** Model that actually generated the batch (resolved on the server). */
  model: z.string().optional(),
  accepted: z.array(generatedQuestion),
  rejected: z.array(z.object({ slotId: z.string(), reasons: z.array(z.string()) })),
});
export type GenerateResult = z.infer<typeof generateResult>;

// ---------------------------------------------------------------- evaluate
export const evalItemInput = z.object({
  itemId: z.string().max(64),
  type: questionType,
  difficulty,
  subtopic: str(200),
  prompt: str(12000),
  code: str(20000).optional().nullable(),
  rubric: rubricSchema,
  answerText: str(30000).optional().nullable(),
  answerCode: str(30000).optional().nullable(),
  /** Present for a second pass / re-evaluation. */
  previousEvaluation: z.string().max(8000).optional(),
  reviewerNote: str(2000).optional(),
});
export type EvalItemInput = z.infer<typeof evalItemInput>;

export const evaluateInput = z.object({
  subject: str(200),
  pass: z.enum(["primary", "review"]),
  items: z.array(evalItemInput).min(1).max(5),
});
export type EvaluateInput = z.infer<typeof evaluateInput>;

export const evalItemOutput = z.object({
  itemId: z.string(),
  dimensions: z.array(
    z.object({ key: dimensionKey, applicable: z.boolean(), score: z.number().min(0).max(1), note: z.string() }),
  ),
  correctPoints: z.array(z.string()),
  incorrectPoints: z.array(z.string()),
  missingConcepts: z.array(z.string()),
  misconceptions: z.array(z.string()),
  missedEdgeCases: z.array(z.string()),
  justification: z.string(),
  improvements: z.array(z.string()),
  idealAnswer: z.string(),
  relevantSubtopics: z.array(z.string()),
  uncertainty: z.number().min(0).max(1),
  flags: z.array(z.string()),
});
export type EvalItemOutput = z.infer<typeof evalItemOutput>;
export const evaluateOutput = z.object({ results: z.array(evalItemOutput) });

// ---------------------------------------------------------------- analyze
export const analyzeInput = z.object({
  subject: str(200),
  /** Pre-computed aggregates (numbers come from application code, not the model). */
  facts: z.string().max(30000),
});
export const analyzeOutput = z.object({
  summary: z.string(),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  calibrationNotes: z.string(),
  coverageNotes: z.string(),
});
export type AnalyzeOutput = z.infer<typeof analyzeOutput>;

// ---------------------------------------------------------------- plan
export const planInput = z.object({
  subject: str(200),
  gaps: z
    .array(
      z.object({
        subtopicId: z.string(),
        subtopic: z.string(),
        topic: z.string(),
        score: z.number(),
        categories: z.array(z.string()),
        evidence: z.array(z.string()).max(12),
      }),
    )
    .max(40),
  strong: z.array(z.string()).max(40),
});
export const planOutput = z.object({
  gaps: z.array(
    z.object({
      subtopicId: z.string(),
      whyItMatters: z.string(),
      prerequisites: z.array(z.string()),
      whatToLearn: z.array(z.string()),
      approach: z.string(),
      exercise: z.string(),
    }),
  ),
  steps: z.array(
    z.object({
      title: z.string(),
      detail: z.string(),
      subtopicId: z.string().nullable(),
      kind: z.enum(["study", "practice", "retest"]),
    }),
  ),
});
export type PlanOutput = z.infer<typeof planOutput>;

export const usageSchema = z.object({
  provider: z.string(),
  model: z.string(),
  promptTokens: z.number(),
  completionTokens: z.number(),
  reasoningTokens: z.number(),
  cachedTokens: z.number(),
  /** Sarvam: computed from the published ₹ price list. */
  costInr: z.number(),
  /** OpenRouter: credits charged as reported by the API. Groq does not report cost (0). */
  costUsd: z.number(),
  latencyMs: z.number(),
  calls: z.number(),
});
export type AiUsage = z.infer<typeof usageSchema>;
