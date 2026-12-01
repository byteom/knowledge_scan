"use client";

import Link from "next/link";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { AlertTriangle, ChevronDown, ChevronRight, Download, Loader2, RefreshCw, RotateCcw, X } from "lucide-react";
import { db } from "@/lib/db";
import type { AnalyzeOutput } from "@/lib/ai/schemas";
import { orderedQuestions } from "@/lib/client/generation";
import { reevaluate, retryAnalysis } from "@/lib/client/evaluation";
import { downloadReport } from "@/lib/client/report";
import { ASSESSMENT_MODE_LABEL, CONFIDENCE_LEVELS, DIMENSIONS, GAP_CATEGORIES, QUESTION_TYPE_LABEL, SKILL_LABEL, isObjective } from "@/lib/domain/constants";
import type { Answer, Evaluation, KnowledgeGap, LearningPlan, Outcome, Question } from "@/lib/domain/types";
import { EmptyState, EvidenceBadge, OUTCOME_META, OutcomeBadge, PageHeader, Panel, ScoreBar, Stat, TONE_TEXT, fmtPct, formatDuration, toneForPct } from "@/components/common";
import { BucketList, CalibrationMatrix, CoverageHeatmap, OutcomeDonut, ProgressLine, SkillRadar, TopicBars } from "@/components/charts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 10;
const GAP_LABEL = Object.fromEntries(GAP_CATEGORIES.map((c) => [c.key, c.label])) as Record<string, string>;
const DIM_LABEL = Object.fromEntries(DIMENSIONS.map((d) => [d.key, d.label])) as Record<string, string>;
const METHOD_LABEL: Record<Evaluation["method"], string> = {
  deterministic: "Deterministic (answer key)",
  ai: "AI",
  ai_two_pass: "AI two-pass",
  none: "Not evaluated",
};

const fmtDate = (t: number | undefined) => (t ? new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
const fmtDateTime = (t: number | undefined) => (t ? new Date(t).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const fmtNum = (n: number) => String(Math.round(n * 100) / 100);

function useReportData(assessmentId: string) {
  return useLiveQuery(async () => {
    const assessment = await db.assessments.get(assessmentId);
    if (!assessment) return null;
    const [result, subject, questions, answers, evaluations, plan, topics] = await Promise.all([
      db.results.get(assessmentId),
      assessment.subjectId ? db.subjects.get(assessment.subjectId) : undefined,
      orderedQuestions(assessmentId),
      db.answers.where("assessmentId").equals(assessmentId).toArray(),
      db.evaluations.where("[assessmentId+current]").equals([assessmentId, 1]).toArray(),
      db.plans.get(assessmentId),
      assessment.subjectId ? db.topics.where("subjectId").equals(assessment.subjectId).toArray() : [],
    ]);
    const [gaps, history] = await Promise.all([
      assessment.subjectId ? db.gaps.where("subjectId").equals(assessment.subjectId).filter((g) => g.sourceAssessmentId === assessmentId).toArray() : ([] as KnowledgeGap[]),
      result ? db.results.where("subjectId").equals(result.subjectId).toArray() : [],
    ]);
    return { assessment, result, subject, questions, answers, evaluations, plan, topics, gaps, history };
  }, [assessmentId]);
}

export function ReportView({ assessmentId }: { assessmentId: string }) {
  const data = useReportData(assessmentId);
  const reviewRef = useRef<HTMLDivElement>(null);
  const [topicFilter, setTopicFilter] = useState<string | null>(null);

  const derived = useMemo(() => {
    if (!data) return null;
    const topicName = new Map(data.topics.map((t) => [t.id, t.name]));
    const evalByQ = new Map(data.evaluations.map((e) => [e.questionId, e]));
    const ansByQ = new Map(data.answers.map((a) => [a.questionId, a]));
    const qById = new Map(data.questions.map((q) => [q.id, q]));
    return { topicName, evalByQ, ansByQ, qById };
  }, [data]);

  if (data === undefined || !derived) return <ReportSkeleton />;
  if (data === null) return <EmptyState title="Assessment not found">It may have been removed from this browser.</EmptyState>;
  const { assessment, result, subject, questions, plan, gaps, history } = data;
  if (!result) return <EmptyState title="Result not available">This assessment has no computed result yet.</EmptyState>;

  const subjectName = subject?.name ?? assessment.config.subjectName;
  const weakIds = result.weakest.map((w) => w.subtopicId);
  const retestHref = `/assessments/new?mode=gap&subject=${encodeURIComponent(subjectName)}&targets=${weakIds.join(",")}`;

  const formalPts = history.filter((r) => r.formal).sort((a, b) => a.createdAt - b.createdAt).map((r) => ({ at: r.createdAt, pct: r.overallPct }));
  const practicePts = history.filter((r) => !r.formal).sort((a, b) => a.createdAt - b.createdAt).map((r) => ({ at: r.createdAt, pct: r.overallPct }));
  const series = [
    ...(formalPts.length ? [{ key: "formal", label: "Formal assessments", points: formalPts }] : []),
    ...(practicePts.length ? [{ key: "practice", label: "Practice", points: practicePts }] : []),
  ];

  const focusTopic = (topicId: string) => {
    setTopicFilter(topicId);
    reviewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const c = result.counts;
  const overconfident = result.calibration.overconfidentQuestionIds.map((id) => derived.qById.get(id)).filter((q): q is Question => !!q);

  return (
    <div className="space-y-4">
      <PageHeader
        title={subjectName}
        description={
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{ASSESSMENT_MODE_LABEL[assessment.config.mode]}</span>
            <span aria-hidden>·</span>
            <span>{fmtDate(assessment.submittedAt ?? assessment.completedAt ?? result.createdAt)}</span>
            {!assessment.formal && (
              <Badge variant="outline" className="font-normal">
                Practice — does not affect mastery
              </Badge>
            )}
          </span>
        }
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm">
                  <Download />
                  Download report
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {(
                  [
                    ["html", "HTML"],
                    ["md", "Markdown"],
                    ["json", "JSON"],
                  ] as const
                ).map(([fmt, label]) => (
                  <DropdownMenuItem
                    key={fmt}
                    onSelect={() => downloadReport(assessmentId, fmt).catch((e: unknown) => toast.error("Download failed", { description: e instanceof Error ? e.message : String(e) }))}
                  >
                    {label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {weakIds.length > 0 && (
              <Button size="sm" asChild>
                <Link href={retestHref}>
                  <RotateCcw />
                  Retest weak areas
                </Link>
              </Button>
            )}
          </>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Overall score" value={fmtPct(result.overallPct)} tone={toneForPct(result.overallPct)} hint={`${fmtNum(result.totalScore)} / ${fmtNum(result.maxScore)} points`} />
        <Stat
          label="Attempted"
          value={
            <>
              {result.attempted}
              <span className="text-sm font-normal text-muted-foreground"> / {result.totalQuestions}</span>
            </>
          }
          hint={`${c.correct} correct · ${c.partial} partial · ${c.incorrect} incorrect · ${c.skipped + c.dont_know} skipped${c.dont_know ? ` (${c.dont_know} don't know)` : ""}`}
        />
        <Stat label="Topic coverage" value={fmtPct(result.coveragePct)} hint={`${result.coveredSubtopics} of ${result.totalSubtopics} subtopics`} />
        <Stat label="Flagged evaluations" value={result.flaggedEvaluations} tone={result.flaggedEvaluations ? "amber" : undefined} hint="High uncertainty or flagged by evaluator" />
      </div>

      <Panel title="Evidence sufficiency" actions={<EvidenceBadge level={result.evidence.level} />}>
        <ul className="list-disc space-y-1 pl-4 text-xs text-muted-foreground">
          {result.evidence.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      </Panel>

      {/* Skills / dimensions / outcomes */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Skill scores" description="Question-type evidence blended with the matching rubric dimension.">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            <BucketList data={result.skills} />
            <SkillRadar data={result.skills} />
          </div>
        </Panel>
        <div className="space-y-4">
          <Panel title="Outcomes">
            <OutcomeDonut counts={result.counts} />
          </Panel>
          <Panel title="Rubric dimensions" description="Average across AI-evaluated answers where the dimension applied.">
            {result.dimensions.some((d) => d.pct !== null) ? <BucketList data={result.dimensions.filter((d) => d.pct !== null)} /> : <p className="text-xs text-muted-foreground">No rubric-scored answers.</p>}
          </Panel>
        </div>
      </div>

      <Panel title="Topic performance" description="Click a topic to review its questions.">
        <TopicBars data={result.byTopic} onSelect={focusTopic} />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="By difficulty">
          <BucketList data={result.byDifficulty} />
        </Panel>
        <Panel title="By question type">
          <BucketList data={result.byType} />
        </Panel>
      </div>

      <Panel title="Coverage heatmap" description="Topics × difficulty for this assessment. Click a topic to review its questions.">
        <CoverageHeatmap rows={result.heatmap} onSelect={focusTopic} />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Confidence calibration">
          <CalibrationMatrix report={result.calibration} />
        </Panel>
        <Panel title="Concepts you believed you understood" description="Answered with high confidence but scored below 60%.">
          {overconfident.length ? (
            <ul className="divide-y text-sm">
              {overconfident.map((q) => (
                <li key={q.id} className="py-2 first:pt-0 last:pb-0">
                  <div className="text-sm">{q.summary || q.prompt.slice(0, 120)}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    Q{q.order + 1} · {derived.topicName.get(q.subtopicId) ?? "—"} · {fmtPct((derived.evalByQ.get(q.id)?.ratio ?? 0) * 100)}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">None — no high-confidence answers scored below 60%.</p>
          )}
        </Panel>
      </div>

      <Panel title="Progress in this subject" description="Overall score of each completed assessment over time.">
        <ProgressLine series={series} />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Strongest concepts">
          <ConceptList items={result.strongest} empty="No subtopic reached 60% in this assessment." />
        </Panel>
        <Panel title="Weakest concepts">
          <ConceptList items={result.weakest} empty="No subtopic scored below 60%." />
        </Panel>
      </div>

      <AnalysisPanel assessmentId={assessmentId} status={assessment.analysisStatus} analysis={result.analysis} />

      <div className="grid gap-4 lg:grid-cols-2">
        <GapsPanel gaps={gaps} formal={assessment.formal} />
        <PlanPanel plan={plan} topicName={derived.topicName} />
      </div>

      <div ref={reviewRef} className="scroll-mt-16">
        <QuestionReview
          questions={questions}
          evalByQ={derived.evalByQ}
          ansByQ={derived.ansByQ}
          topicName={derived.topicName}
          topicFilter={topicFilter}
          onClearTopic={() => setTopicFilter(null)}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- sections

function ReportSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-64" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-40" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}

function ConceptList({ items, empty }: { items: { subtopicId: string; name: string; pct: number }[]; empty: string }) {
  if (!items.length) return <p className="text-xs text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-2">
      {items.map((s) => (
        <li key={s.subtopicId}>
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="truncate">{s.name}</span>
            <span className={cn("tabular font-medium", TONE_TEXT[toneForPct(s.pct)])}>{fmtPct(s.pct)}</span>
          </div>
          <ScoreBar pct={s.pct} className="mt-1" />
        </li>
      ))}
    </ul>
  );
}

function AnalysisPanel({
  assessmentId,
  status,
  analysis,
}: {
  assessmentId: string;
  status: "pending" | "done" | "failed" | "skipped";
  analysis: AnalyzeOutput | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await retryAnalysis(assessmentId);
    } catch (e) {
      toast.error("Analysis failed again", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  let body: ReactNode;
  if (status === "pending" && !analysis) {
    body = (
      <div className="space-y-2">
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          Writing analysis…
        </p>
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-5/6" />
        <Skeleton className="h-4 w-2/3" />
      </div>
    );
  } else if (analysis) {
    body = (
      <div className="space-y-4 text-sm">
        <p className="leading-relaxed">{analysis.summary}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextList title="Strengths" items={analysis.strengths} />
          <TextList title="Weaknesses" items={analysis.weaknesses} />
        </div>
        {analysis.calibrationNotes && (
          <div>
            <h3 className="text-xs font-medium text-muted-foreground">Calibration</h3>
            <p className="mt-1 leading-relaxed">{analysis.calibrationNotes}</p>
          </div>
        )}
        {analysis.coverageNotes && (
          <div>
            <h3 className="text-xs font-medium text-muted-foreground">Coverage</h3>
            <p className="mt-1 leading-relaxed">{analysis.coverageNotes}</p>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">Narrative written by AI from the computed results above; all numbers come from application scoring.</p>
      </div>
    );
  } else if (status === "failed") {
    body = null;
  } else {
    body = <p className="text-xs text-muted-foreground">No AI analysis was generated for this assessment.</p>;
  }
  return (
    <Panel
      title="Analysis"
      actions={
        status === "failed" ? (
          <Button size="sm" variant="outline" onClick={retry} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Retry
          </Button>
        ) : undefined
      }
    >
      {status === "failed" && (
        <div className={cn("flex items-start gap-2 rounded-md border border-danger/30 px-3 py-2 text-xs text-danger", analysis && "mb-4")}>
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>The AI analysis or learning plan could not be generated. Scores and charts above are unaffected.</span>
        </div>
      )}
      {body}
    </Panel>
  );
}

function TextList({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {items.length ? (
        <ul className="mt-1 list-disc space-y-1 pl-4">
          {items.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">None noted.</p>
      )}
    </div>
  );
}

function GapsPanel({ gaps, formal }: { gaps: KnowledgeGap[]; formal: boolean }) {
  const sorted = [...gaps].sort((a, b) => b.severity - a.severity);
  return (
    <Panel
      title="Knowledge gaps"
      description="Detected from this assessment."
      actions={
        <Link href="/gaps" className="text-xs text-primary hover:underline">
          All gaps
        </Link>
      }
    >
      {!sorted.length ? (
        <p className="text-xs text-muted-foreground">{formal ? "No gaps were detected from this assessment." : "Practice sessions do not create knowledge gaps."}</p>
      ) : (
        <ul className="divide-y">
          {sorted.map((g) => (
            <li key={g.id} className="py-2.5 first:pt-0 last:pb-0">
              <div className="flex items-baseline justify-between gap-2">
                <Link href="/gaps" className="truncate text-sm font-medium hover:underline">
                  {g.concept}
                </Link>
                <span className={cn("shrink-0 text-xs font-medium tabular", TONE_TEXT[toneForPct(g.scorePct)])}>{fmtPct(g.scorePct)}</span>
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {g.topic} · {g.categories.map((k) => GAP_LABEL[k] ?? k).join(", ")}
                {g.status !== "open" && ` · ${g.status}`}
              </div>
              {g.whatToLearn.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
                  {g.whatToLearn.slice(0, 4).map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

async function setStepStudied(planId: string, stepId: string, studied: boolean) {
  await db.plans
    .where("id")
    .equals(planId)
    .modify((p: LearningPlan) => {
      const s = p.steps.find((x) => x.id === stepId);
      if (s) s.studied = studied;
    });
}

const STEP_KIND_LABEL = { study: "Study", practice: "Practice", retest: "Retest" } as const;

function PlanPanel({ plan, topicName }: { plan: LearningPlan | undefined; topicName: Map<string, string> }) {
  const done = plan?.steps.filter((s) => s.studied).length ?? 0;
  return (
    <Panel title="Learning plan" description={plan ? `${done} of ${plan.steps.length} steps marked studied` : undefined}>
      {!plan || !plan.steps.length ? (
        <p className="text-xs text-muted-foreground">No learning plan for this assessment.</p>
      ) : (
        <>
          <ol className="space-y-3">
            {plan.steps.map((s, i) => (
              <li key={s.id} className="flex gap-3">
                <Checkbox
                  id={`step-${s.id}`}
                  checked={s.studied}
                  onCheckedChange={(v) => setStepStudied(plan.id, s.id, v === true).catch(() => toast.error("Could not update the plan"))}
                  className="mt-0.5"
                  aria-label={`Mark step ${i + 1} studied`}
                />
                <label htmlFor={`step-${s.id}`} className="min-w-0 flex-1 cursor-pointer">
                  <div className={cn("text-sm font-medium", s.studied && "text-muted-foreground line-through")}>
                    {i + 1}. {s.title}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {STEP_KIND_LABEL[s.kind]}
                    {s.subtopicId && topicName.get(s.subtopicId) ? ` · ${topicName.get(s.subtopicId)}` : ""}
                  </div>
                  {s.detail && <p className="mt-1 text-xs leading-relaxed">{s.detail}</p>}
                </label>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-[11px] text-muted-foreground">Marking a step studied never changes mastery — only a later formal assessment can.</p>
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- question review

type OutcomeFilter = "all" | Outcome | "flagged";
const FILTERS: { key: OutcomeFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "incorrect", label: "Incorrect" },
  { key: "partial", label: "Partial" },
  { key: "correct", label: "Correct" },
  { key: "skipped", label: "Skipped" },
  { key: "dont_know", label: "Don't know" },
  { key: "flagged", label: "Flagged" },
];

function QuestionReview({
  questions,
  evalByQ,
  ansByQ,
  topicName,
  topicFilter,
  onClearTopic,
}: {
  questions: Question[];
  evalByQ: Map<string, Evaluation>;
  ansByQ: Map<string, Answer>;
  topicName: Map<string, string>;
  topicFilter: string | null;
  onClearTopic: () => void;
}) {
  const [filter, setFilter] = useState<OutcomeFilter>("all");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<Set<string>>(() => new Set());

  const outcomeOf = (q: Question): Outcome => evalByQ.get(q.id)?.outcome ?? "skipped";
  const isFlagged = (q: Question) => {
    const e = evalByQ.get(q.id);
    return !!e && (e.uncertainty >= 0.5 || e.flags.length > 0);
  };
  const filtered = questions.filter(
    (q) => (!topicFilter || q.topicId === topicFilter) && (filter === "all" || (filter === "flagged" ? isFlagged(q) : outcomeOf(q) === filter)),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * PAGE_SIZE, current * PAGE_SIZE + PAGE_SIZE);
  const allOpen = visible.length > 0 && visible.every((q) => open.has(q.id));

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <Panel
      title="Question review"
      description={`${filtered.length} of ${questions.length} questions`}
      actions={
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            setOpen((prev) => {
              const next = new Set(prev);
              for (const q of visible) {
                if (allOpen) next.delete(q.id);
                else next.add(q.id);
              }
              return next;
            })
          }
        >
          {allOpen ? "Collapse page" : "Expand page"}
        </Button>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {FILTERS.map((f) => (
          <Button
            key={f.key}
            size="xs"
            variant={filter === f.key ? "secondary" : "ghost"}
            onClick={() => {
              setFilter(f.key);
              setPage(0);
            }}
          >
            {f.label}
          </Button>
        ))}
        {topicFilter && (
          <Badge variant="outline" className="gap-1 font-normal">
            Topic: {topicName.get(topicFilter) ?? topicFilter}
            <button
              type="button"
              aria-label="Clear topic filter"
              onClick={() => {
                onClearTopic();
                setPage(0);
              }}
              className="rounded hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </Badge>
        )}
      </div>

      {!visible.length ? (
        <p className="py-6 text-center text-xs text-muted-foreground">No questions match this filter.</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {visible.map((q) => (
            <QuestionItem key={q.id} q={q} e={evalByQ.get(q.id)} a={ansByQ.get(q.id)} subtopic={topicName.get(q.subtopicId) ?? "—"} open={open.has(q.id)} onToggle={() => toggle(q.id)} />
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular">
            Page {current + 1} of {pages}
          </span>
          <div className="flex gap-1.5">
            <Button size="xs" variant="outline" disabled={current === 0} onClick={() => setPage(current - 1)}>
              Previous
            </Button>
            <Button size="xs" variant="outline" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </Panel>
  );
}

function QuestionItem({ q, e, a, subtopic, open, onToggle }: { q: Question; e: Evaluation | undefined; a: Answer | undefined; subtopic: string; open: boolean; onToggle: () => void }) {
  const outcome: Outcome = e?.outcome ?? "skipped";
  return (
    <li>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-accent/40">
        {open ? <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span className="font-medium text-foreground tabular">Q{q.order + 1}</span>
            <span>{QUESTION_TYPE_LABEL[q.type]}</span>
            <span aria-hidden>·</span>
            <span className="capitalize">{q.difficulty}</span>
            <span aria-hidden>·</span>
            <span className="truncate">{subtopic}</span>
          </div>
          <div className="mt-0.5 line-clamp-2 text-sm">{q.summary || q.prompt}</div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <OutcomeBadge outcome={outcome} />
          <span className="text-xs tabular text-muted-foreground">{e ? `${fmtNum(e.score)} / ${fmtNum(e.maxScore)}` : "—"}</span>
        </div>
      </button>
      {open && <QuestionDetail q={q} e={e} a={a} />}
    </li>
  );
}

function QuestionDetail({ q, e, a }: { q: Question; e: Evaluation | undefined; a: Answer | undefined }) {
  const objective = isObjective(q.type);
  const confidence = a?.confidence ?? null;
  const selected = new Set(a?.selectedOptionIds ?? []);
  const correct = new Set(q.correctOptionIds ?? []);
  return (
    <div className="space-y-4 border-t bg-muted/20 px-3 py-3 text-sm sm:px-9">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>Skill: {SKILL_LABEL[q.skill]}</span>
        <span>Confidence: {a?.dontKnow ? "Don't know" : confidence === null ? "Not given" : CONFIDENCE_LEVELS[confidence].label}</span>
        {a && a.timeSpentSeconds > 0 && <span>Time: {formatDuration(a.timeSpentSeconds)}</span>}
      </div>

      <p className="whitespace-pre-wrap leading-relaxed">{q.prompt}</p>
      {q.code && <pre className="overflow-x-auto whitespace-pre-wrap rounded-md border bg-muted/50 p-3 font-mono text-xs">{q.code}</pre>}

      {q.options && q.options.length > 0 && (
        <ul className="space-y-1.5">
          {q.options.map((o) => {
            const isSel = selected.has(o.id);
            const isKey = correct.has(o.id);
            return (
              <li
                key={o.id}
                className={cn(
                  "flex items-start gap-2 rounded-md border px-2.5 py-1.5 text-sm",
                  isKey && "border-success/50",
                  isSel && !isKey && "border-danger/50",
                )}
              >
                <span className="font-mono text-xs uppercase text-muted-foreground">{o.id}</span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap">{o.text}</span>
                <span className="flex shrink-0 gap-1">
                  {isSel && (
                    <Badge variant="outline" className={cn("font-normal", isKey ? "text-success" : "text-danger")}>
                      Your answer
                    </Badge>
                  )}
                  {isKey && (
                    <Badge variant="outline" className="font-normal text-success">
                      Correct
                    </Badge>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {!objective && (
        <div>
          <h4 className="text-xs font-medium text-muted-foreground">Your answer</h4>
          {a?.dontKnow ? (
            <p className="mt-1 text-xs text-muted-foreground">Marked “don&apos;t know”.</p>
          ) : !a || (!a.text.trim() && !a.code.trim()) ? (
            <p className="mt-1 text-xs text-muted-foreground">No answer given.</p>
          ) : (
            <div className="mt-1 space-y-2">
              {a.text.trim() && <p className="whitespace-pre-wrap rounded-md border bg-background p-3 leading-relaxed">{a.text}</p>}
              {a.code.trim() && <pre className="overflow-x-auto whitespace-pre-wrap rounded-md border bg-background p-3 font-mono text-xs">{a.code}</pre>}
            </div>
          )}
        </div>
      )}
      {objective && a?.dontKnow && <p className="text-xs text-muted-foreground">Marked “don&apos;t know”.</p>}

      {objective && q.explanation && <Section title="Explanation">{q.explanation}</Section>}

      {e ? <EvaluationDetail q={q} e={e} /> : <p className="text-xs text-muted-foreground">Not evaluated.</p>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h4 className="text-xs font-medium text-muted-foreground">{title}</h4>
      <div className="mt-1 whitespace-pre-wrap leading-relaxed">{children}</div>
    </div>
  );
}

function PointList({ title, items, tone }: { title: string; items: string[]; tone?: "green" | "red" | "amber" }) {
  if (!items.length) return null;
  return (
    <div>
      <h4 className={cn("text-xs font-medium", tone ? TONE_TEXT[tone] : "text-muted-foreground")}>{title}</h4>
      <ul className="mt-1 list-disc space-y-0.5 pl-4">
        {items.map((s, i) => (
          <li key={i}>{s}</li>
        ))}
      </ul>
    </div>
  );
}

function EvaluationDetail({ q, e }: { q: Question; e: Evaluation }) {
  const dims = e.dimensions.filter((d) => d.applicable);
  const canReevaluate = !isObjective(q.type) && (e.method === "ai" || e.method === "ai_two_pass");
  return (
    <div className="space-y-3 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-medium">
          Evaluation · <span className={TONE_TEXT[OUTCOME_META[e.outcome].tone]}>{fmtPct(e.ratio * 100)}</span>
        </h4>
        {canReevaluate && <ReevaluateDialog question={q} />}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <PointList title="Correct points" items={e.correctPoints} tone="green" />
        <PointList title="Incorrect points" items={e.incorrectPoints} tone="red" />
        <PointList title="Missing concepts" items={e.missingConcepts} tone="amber" />
        <PointList title="Misconceptions" items={e.misconceptions} tone="red" />
        <PointList title="Missed edge cases" items={e.missedEdgeCases} tone="amber" />
        <PointList title="Improvements" items={e.improvements} />
      </div>

      {dims.length > 0 && (
        <div>
          <h4 className="text-xs font-medium text-muted-foreground">Rubric dimensions</h4>
          <ul className="mt-1 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
            {dims.map((d) => (
              <li key={d.key} className="flex justify-between gap-2" title={d.note || undefined}>
                <span className="truncate">{DIM_LABEL[d.key] ?? d.key}</span>
                <span className={cn("tabular", TONE_TEXT[toneForPct(d.score * 100)])}>{fmtPct(d.score * 100)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {e.justification && <Section title="Justification">{e.justification}</Section>}
      {e.idealAnswer && (
        <div>
          <h4 className="text-xs font-medium text-muted-foreground">Ideal answer</h4>
          <div className="mt-1 whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-sm leading-relaxed">{e.idealAnswer}</div>
        </div>
      )}

      {e.flags.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-warning">Flags:</span>
          {e.flags.map((f, i) => (
            <Badge key={i} variant="outline" className="font-normal">
              {f}
            </Badge>
          ))}
        </div>
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 border-t pt-2 text-[11px] text-muted-foreground sm:grid-cols-4">
        <Meta label="Method" value={METHOD_LABEL[e.method]} />
        <Meta label="Model" value={e.model ?? "—"} />
        <Meta label="Uncertainty" value={`${Math.round(e.uncertainty * 100)}%`} />
        <Meta label="Revision" value={String(e.revision)} />
        <Meta label="Rubric version" value={e.rubricVersion || "—"} />
        <Meta label="Evaluation version" value={e.evaluationVersion || "—"} />
        <Meta label="Evaluated" value={fmtDateTime(e.evaluatedAt)} />
      </dl>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt>{label}</dt>
      <dd className="truncate text-foreground" title={value}>
        {value}
      </dd>
    </div>
  );
}

function ReevaluateDialog({ question }: { question: Question }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const ev = await reevaluate(question.id, note);
      toast.success(`Question ${question.order + 1} re-evaluated`, { description: `New score ${fmtNum(ev.score)} / ${fmtNum(ev.maxScore)} (revision ${ev.revision}).` });
      setOpen(false);
      setNote("");
    } catch (err) {
      toast.error("Re-evaluation failed", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
      <DialogTrigger asChild>
        <Button size="xs" variant="outline">
          <RefreshCw />
          Request re-evaluation
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Re-evaluate question {question.order + 1}</DialogTitle>
          <DialogDescription>
            A reviewer pass re-grades your answer with the previous evaluation as context. The result becomes a new revision; earlier revisions are kept.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={note}
          onChange={(ev) => setNote(ev.target.value)}
          placeholder="Optional: what do you think was graded incorrectly?"
          rows={4}
          maxLength={2000}
          disabled={busy}
        />
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {busy ? "Re-evaluating…" : "Re-evaluate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
