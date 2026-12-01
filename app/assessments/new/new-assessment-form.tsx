"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import * as z from "zod";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { createAssessment, runGeneration, slugify } from "@/lib/client/generation";
import { useSettings } from "@/lib/client/hooks";
import {
  ASSESSMENT_MODE_LABEL,
  DIFFICULTY_MODES,
  EXPERIENCE_LEVELS,
  LANGUAGES,
  MIN_FORMAL_QUESTIONS,
  QUICK_COUNTS,
  TYPE_GROUPS,
  type AssessmentMode,
  type DifficultyMode,
  type QuestionLanguage,
  type TypeGroupKey,
} from "@/lib/domain/constants";
import { PageHeader, Panel } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const FORMAL_MODES: AssessmentMode[] = ["full", "gap", "mastery"];
const MODE_HELP: Record<string, string> = {
  full: "Broad coverage of the whole subject map.",
  gap: "Concentrates on previously identified weaknesses and their prerequisites, using new questions.",
  mastery: "Advanced and expert scenarios, edge cases and design questions.",
};
const DIFFICULTY_HELP: Record<DifficultyMode, string> = {
  beginner: "Core concepts",
  intermediate: "Applied usage",
  advanced: "Mechanisms & trade-offs",
  expert: "Specialist depth",
  mixed: "Spread across levels",
  adaptive: "Based on your history",
};

const schema = z.object({
  subjectName: z.string().trim().min(2, "Enter a subject or technology").max(200),
  scope: z.string().max(4000).optional(),
  focusTopics: z.array(z.string().max(200)).max(50),
  experience: z.string().min(1),
  difficulty: z.enum(DIFFICULTY_MODES),
  questionCount: z.number().int().min(MIN_FORMAL_QUESTIONS, `Formal assessments need at least ${MIN_FORMAL_QUESTIONS} questions`).max(2000, "Split very large assessments into several runs"),
  durationMinutes: z.number().int().min(5).max(1440).nullable(),
});

function Segmented<T extends string>({ value, options, onChange, labels }: { value: T; options: readonly T[]; onChange: (v: T) => void; labels?: Partial<Record<T, string>> }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o}
          type="button"
          onClick={() => onChange(o)}
          className={cn(
            "rounded-md border px-3 py-1.5 text-sm capitalize transition-colors",
            value === o ? "border-primary bg-primary/10 text-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground",
          )}
        >
          {labels?.[o] ?? o}
        </button>
      ))}
    </div>
  );
}

export function NewAssessmentForm() {
  const router = useRouter();
  const params = useSearchParams();
  const settings = useSettings();
  const subjects = useLiveQuery(() => db.subjects.orderBy("updatedAt").reverse().toArray(), []);

  const initialMode = (params.get("mode") as AssessmentMode) ?? "full";
  const [subjectName, setSubjectName] = useState(params.get("subject") ?? "");
  const [scope, setScope] = useState("");
  const [focus, setFocus] = useState("");
  const [experience, setExperience] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<DifficultyMode>(initialMode === "gap" ? "adaptive" : initialMode === "mastery" ? "expert" : "mixed");
  const [count, setCount] = useState<number>(30);
  const [customCount, setCustomCount] = useState("");
  const [types, setTypes] = useState<TypeGroupKey[]>([]);
  const [language, setLanguage] = useState<QuestionLanguage | null>(null);
  const [duration, setDuration] = useState("");
  const [mode, setMode] = useState<AssessmentMode>(FORMAL_MODES.includes(initialMode) ? initialMode : "full");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const targets = useMemo(() => (params.get("targets") ?? "").split(",").filter(Boolean), [params]);

  const existing = useLiveQuery(async () => {
    const s = await db.subjects.where("slug").equals(slugify(subjectName || "-")).first();
    if (!s) return null;
    const [subs, gaps, target] = await Promise.all([
      db.topics.where("[subjectId+level]").equals([s.id, 2]).count(),
      db.gaps.where("subjectId").equals(s.id).filter((g) => g.status !== "resolved").count(),
      targets.length ? db.topics.bulkGet(targets) : Promise.resolve([]),
    ]);
    return { subject: s, subtopics: subs, openGaps: gaps, targetNames: target.filter(Boolean).map((t) => t!.name) };
  }, [subjectName, targets.join(",")]);

  const effectiveCount = customCount ? Number(customCount) : count;
  const exp = experience ?? settings.defaultExperience;
  const lang = language ?? settings.defaultLanguage;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = schema.safeParse({
      subjectName,
      scope: scope.trim() || undefined,
      focusTopics: focus.split(/[,\n]/).map((s) => s.trim()).filter(Boolean),
      experience: exp,
      difficulty,
      questionCount: effectiveCount,
      durationMinutes: duration ? Number(duration) : null,
    });
    const errs: Record<string, string> = {};
    if (!parsed.success) for (const issue of parsed.error.issues) errs[String(issue.path[0])] = issue.message;
    if ((mode === "gap" || mode === "mastery") && existing === null) errs.mode = "Gap assessments and mastery challenges need an assessed subject. Run a full assessment first.";
    if (mode === "gap" && existing && !existing.openGaps && !targets.length) errs.mode = "No open knowledge gaps for this subject yet.";
    setErrors(errs);
    if (!parsed.success || Object.keys(errs).length) return;

    setBusy(true);
    try {
      const id = await createAssessment({
        ...parsed.data,
        focusTopics: parsed.data.focusTopics,
        typePreferences: types,
        language: lang,
        mode,
        targetSubtopicIds: mode === "gap" ? targets : [],
        retestOf: params.get("retestOf") ?? undefined,
      });
      void runGeneration(id);
      router.push(`/assessments/${id}`);
    } catch (err) {
      toast.error((err as Error).message);
      setBusy(false);
    }
  }

  const perSubtopic = existing?.subtopics ? effectiveCount / existing.subtopics : null;

  return (
    <form onSubmit={submit} className="mx-auto max-w-3xl">
      <PageHeader title="New assessment" description="Questions are generated from a knowledge map of the subject, validated, and graded against rubrics written before you answer." />

      <div className="space-y-4">
        <Panel title="Subject">
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="subject">Subject, technology or concept</Label>
              <Input id="subject" list="known-subjects" placeholder="e.g. PostgreSQL, Contract Law, Financial Accounting, Distributed Systems" value={subjectName} onChange={(e) => setSubjectName(e.target.value)} aria-invalid={!!errors.subjectName} />
              <datalist id="known-subjects">{subjects?.map((s) => <option key={s.id} value={s.name} />)}</datalist>
              {errors.subjectName && <p className="text-xs text-danger">{errors.subjectName}</p>}
              {existing && (
                <p className="text-xs text-muted-foreground">
                  Known subject · {existing.subtopics} mapped subtopics · {existing.openGaps} open gaps. History is reused to avoid repeated questions.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="focus">Specific topics or subtopics <span className="text-muted-foreground">(optional, comma-separated)</span></Label>
              <Input id="focus" placeholder="e.g. indexing, MVCC, replication" value={focus} onChange={(e) => setFocus(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="scope">Scope description <span className="text-muted-foreground">(optional)</span></Label>
              <Textarea id="scope" rows={3} placeholder="What should be in or out of scope, versions, jurisdiction, standards, your role…" value={scope} onChange={(e) => setScope(e.target.value)} />
            </div>
          </div>
        </Panel>

        <Panel title="Assessment type">
          <div className="space-y-2">
            <Segmented value={mode} options={FORMAL_MODES} onChange={setMode} labels={ASSESSMENT_MODE_LABEL} />
            <p className="text-xs text-muted-foreground">{MODE_HELP[mode]}</p>
            {mode === "gap" && existing?.targetNames.length ? <p className="text-xs">Targeting: {existing.targetNames.join(", ")}</p> : null}
            {errors.mode && <p className="text-xs text-danger">{errors.mode}</p>}
          </div>
        </Panel>

        <Panel title="Difficulty & size">
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Your experience level</Label>
                <Select value={exp} onValueChange={setExperience}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{EXPERIENCE_LEVELS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Question language</Label>
                <Select value={lang} onValueChange={(v) => setLanguage(v as QuestionLanguage)}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{LANGUAGES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Difficulty</Label>
              <Segmented value={difficulty} options={DIFFICULTY_MODES} onChange={setDifficulty} />
              <p className="text-xs text-muted-foreground">{DIFFICULTY_HELP[difficulty]}{mode === "mastery" ? " · Mastery challenges always use advanced and expert questions." : ""}</p>
            </div>
            <div className="space-y-1.5">
              <Label>Number of questions</Label>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_COUNTS.map((n) => (
                  <button key={n} type="button" onClick={() => { setCount(n); setCustomCount(""); }} className={cn("rounded-md border px-3 py-1.5 text-sm tabular", !customCount && count === n ? "border-primary bg-primary/10" : "text-muted-foreground hover:bg-accent")}>
                    {n}
                  </button>
                ))}
                <Input type="number" inputMode="numeric" min={MIN_FORMAL_QUESTIONS} placeholder="Custom" className="h-8 w-28" value={customCount} onChange={(e) => setCustomCount(e.target.value)} aria-invalid={!!errors.questionCount} />
              </div>
              {errors.questionCount && <p className="text-xs text-danger">{errors.questionCount}</p>}
              <p className="text-xs text-muted-foreground">
                Minimum {MIN_FORMAL_QUESTIONS}. Large assessments are generated in batches; you can start answering as soon as the first questions are ready.
                {perSubtopic !== null && ` About ${perSubtopic.toFixed(1)} questions per mapped subtopic${perSubtopic < 1 ? " — not every subtopic will be covered" : perSubtopic < 2 ? " — per-subtopic results will be indicative only" : ""}.`}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="duration">Time limit in minutes <span className="text-muted-foreground">(optional)</span></Label>
              <Input id="duration" type="number" min={5} className="w-40" placeholder="No limit" value={duration} onChange={(e) => setDuration(e.target.value)} aria-invalid={!!errors.durationMinutes} />
              {errors.durationMinutes && <p className="text-xs text-danger">{errors.durationMinutes}</p>}
            </div>
          </div>
        </Panel>

        <Panel title="Question types" description="Leave all unchecked for the default mixed distribution (adjusted to the subject).">
          <div className="grid gap-2 sm:grid-cols-2">
            {TYPE_GROUPS.map((g) => (
              <label key={g.key} className="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm hover:bg-accent/50">
                <Checkbox checked={types.includes(g.key)} onCheckedChange={(c) => setTypes((t) => (c ? [...t, g.key] : t.filter((x) => x !== g.key)))} />
                <span className="flex-1">{g.label}</span>
                <span className="text-xs text-muted-foreground tabular">{Math.round(g.share * 100)}%</span>
              </label>
            ))}
          </div>
        </Panel>

        <div className="flex items-center justify-end gap-3 pb-8">
          <span className="text-xs text-muted-foreground">{effectiveCount || 0} questions · {ASSESSMENT_MODE_LABEL[mode]}</span>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            Generate assessment
          </Button>
        </div>
      </div>
    </form>
  );
}
