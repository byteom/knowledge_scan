"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { Plus } from "lucide-react";
import { db } from "@/lib/db";
import { useKnowledge } from "@/lib/client/hooks";
import { ASSESSMENT_MODE_LABEL, GAP_CATEGORIES } from "@/lib/domain/constants";
import type { Assessment, AssessmentResult, KnowledgeGap } from "@/lib/domain/types";
import { EmptyState, PageHeader, Panel, ScoreBar, Stat, TONE_TEXT, fmtPct, relativeTime, toneForPct } from "@/components/common";
import { ProgressLine, SubjectMasteryBars } from "@/components/charts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const GAP_LABEL = Object.fromEntries(GAP_CATEGORIES.map((c) => [c.key, c.label])) as Record<string, string>;
const UNFINISHED_STATUS: Assessment["status"][] = ["not_started", "in_progress", "paused", "evaluating"];
const ACTIVE_GENERATION: Assessment["generation"]["state"][] = ["mapping", "generating", "failed"];

function useOverviewData() {
  return useLiveQuery(async () => {
    const now = Date.now();
    const [assessments, results, answered, dueRevisions, openGaps, subjects] = await Promise.all([
      db.assessments.orderBy("createdAt").reverse().toArray(),
      db.results.toArray(),
      db.evaluations.filter((e) => e.current === 1 && e.outcome !== "skipped").count(),
      db.revisions.where("dueAt").belowOrEqual(now).count(),
      db.gaps.where("status").equals("open").toArray(),
      db.subjects.toArray(),
    ]);
    return { assessments, results, answered, dueRevisions, openGaps, subjects };
  }, []);
}

export default function OverviewPage() {
  const router = useRouter();
  const data = useOverviewData();
  const knowledge = useKnowledge();

  if (!data || !knowledge) return <OverviewSkeleton />;

  const { assessments, results, answered, dueRevisions, openGaps, subjects } = data;

  if (!assessments.length) {
    return (
      <div>
        <PageHeader title="Overview" />
        <EmptyState
          title="No assessments yet"
          action={
            <Button asChild>
              <Link href="/assessments/new">Start an assessment</Link>
            </Button>
          }
        >
          Knowledge Scan generates a diagnostic assessment for any subject, grades it, and tracks which concepts you have demonstrated and which need work.
        </EmptyState>
      </div>
    );
  }

  const completed = assessments.filter((a) => a.status === "completed");
  const resultById = new Map(results.map((r) => [r.id, r]));
  const subjectName = new Map(subjects.map((s) => [s.id, s.name]));

  // Overall estimate: only from subjects whose summary is reliable, weighted by map size.
  const reliable = knowledge.filter((k) => k.summary.overall !== null);
  const weightedMean = (xs: { v: number; w: number }[]) => {
    const den = xs.reduce((s, x) => s + x.w, 0);
    return den ? Math.round((xs.reduce((s, x) => s + x.v * x.w, 0) / den) * 10) / 10 : null;
  };
  const overall = weightedMean(reliable.map((k) => ({ v: k.summary.overall as number, w: Math.max(1, k.summary.total) })));
  const provisional = weightedMean(
    knowledge.filter((k) => k.summary.provisional !== null).map((k) => ({ v: k.summary.provisional as number, w: Math.max(1, k.summary.total) })),
  );

  let strong = 0;
  let weak = 0;
  let untested = 0;
  for (const k of knowledge) {
    for (const t of k.topics) {
      if (t.level !== 2) continue;
      const m = k.masteries.get(t.id);
      if (!m || m.estimate === null) untested++;
      else if (m.classification && m.estimate > 80) strong++;
      else if (m.classification && m.estimate <= 40) weak++;
    }
  }
  const assessedSubjects = knowledge.filter((k) => k.summary.assessed > 0);

  const unfinished = assessments.filter((a) => a.status !== "completed" && (UNFINISHED_STATUS.includes(a.status) || ACTIVE_GENERATION.includes(a.generation.state)));
  const recent = assessments.slice(0, 5);

  const masteryRows = knowledge
    .filter((k) => k.summary.assessed > 0)
    .map((k) => ({ id: k.subject.id, name: k.subject.name, overall: k.summary.overall, provisional: k.summary.provisional, coveragePct: k.summary.coveragePct }));

  const formalBySubject = new Map<string, AssessmentResult[]>();
  for (const r of results) if (r.formal) formalBySubject.set(r.subjectId, [...(formalBySubject.get(r.subjectId) ?? []), r]);
  const series = [...formalBySubject.entries()]
    .map(([id, rs]) => ({
      key: id,
      label: subjectName.get(id) ?? "Unknown subject",
      points: rs.sort((a, b) => a.createdAt - b.createdAt).map((r) => ({ at: r.createdAt, pct: r.overallPct })),
    }))
    // Five most recently assessed subjects keep the categorical palette unambiguous.
    .sort((a, b) => b.points[b.points.length - 1].at - a.points[a.points.length - 1].at)
    .slice(0, 5);

  const priorities = [...openGaps].sort((a, b) => b.severity - a.severity).slice(0, 5);
  const goKnowledge = (id: string) => router.push(`/knowledge/${id}`);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Overview"
        actions={
          <Button size="sm" asChild>
            <Link href="/assessments/new">
              <Plus />
              New assessment
            </Link>
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat
          label="Estimated knowledge"
          value={overall !== null ? fmtPct(overall) : "—"}
          tone={overall !== null ? toneForPct(overall) : undefined}
          hint={overall !== null ? `${reliable.length} subject${reliable.length === 1 ? "" : "s"} with enough coverage` : `Insufficient coverage${provisional !== null ? ` · provisional ${fmtPct(provisional)}` : ""}`}
        />
        <Stat label="Completed assessments" value={completed.length} hint={`${assessments.length} total`} href="/history" />
        <Stat label="Questions answered" value={answered} />
        <Stat label="Subjects assessed" value={assessedSubjects.length} href="/knowledge" />
        <Stat
          label="Concepts"
          value={
            <span className="inline-flex items-baseline gap-2 text-lg">
              <span className="text-success">{strong}</span>
              <span className="text-xs font-normal text-muted-foreground">/</span>
              <span className="text-danger">{weak}</span>
              <span className="text-xs font-normal text-muted-foreground">/</span>
              <span className="text-muted-foreground">{untested}</span>
            </span>
          }
          hint="strong / weak / untested"
          href="/knowledge"
        />
        <Stat label="Due for revision" value={dueRevisions} tone={dueRevisions ? "amber" : undefined} hint="concepts" href="/revision" />
      </div>

      {unfinished.length > 0 && (
        <Panel title="Continue unfinished">
          <ul className="divide-y">
            {unfinished.map((a) => (
              <UnfinishedRow key={a.id} a={a} subject={a.subjectId ? subjectName.get(a.subjectId) : undefined} />
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Mastery by subject" description="Formal evidence only. Click a subject for its knowledge map.">
          <SubjectMasteryBars data={masteryRows} onSelect={goKnowledge} />
        </Panel>
        <Panel title="Progress over time" description={`Overall score of completed formal assessments${formalBySubject.size > 5 ? " (5 most recent subjects)" : ""}.`}>
          <ProgressLine series={series} onSelect={goKnowledge} />
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel
          title="Top learning priorities"
          actions={
            <Link href="/gaps" className="text-xs text-primary hover:underline">
              All gaps
            </Link>
          }
        >
          {priorities.length ? (
            <ul className="divide-y">
              {priorities.map((g) => (
                <PriorityRow key={g.id} g={g} subject={subjectName.get(g.subjectId)} />
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No open knowledge gaps.</p>
          )}
        </Panel>
        <Panel
          title="Recent activity"
          actions={
            <Link href="/history" className="text-xs text-primary hover:underline">
              History
            </Link>
          }
        >
          <ul className="divide-y">
            {recent.map((a) => {
              const r = resultById.get(a.id);
              return (
                <li key={a.id}>
                  <Link href={`/assessments/${a.id}`} className="-mx-2 flex items-center gap-3 rounded px-2 py-2 hover:bg-accent/40">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm">{(a.subjectId && subjectName.get(a.subjectId)) || a.config.subjectName}</div>
                      <div className="text-xs text-muted-foreground">
                        {ASSESSMENT_MODE_LABEL[a.config.mode]}
                        {!a.formal && " · practice"} · {relativeTime(a.completedAt ?? a.updatedAt)}
                      </div>
                    </div>
                    {a.status === "completed" && r ? (
                      <span className={cn("text-sm font-medium tabular", TONE_TEXT[toneForPct(r.overallPct)])}>{fmtPct(r.overallPct)}</span>
                    ) : (
                      <Badge variant="outline" className="font-normal text-muted-foreground">
                        {statusLabel(a)}
                      </Badge>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>
    </div>
  );
}

function statusLabel(a: Assessment): string {
  if (a.generation.state === "mapping") return "Mapping subject";
  if (a.generation.state === "failed" && a.status === "not_started") return "Generation failed";
  switch (a.status) {
    case "not_started":
      return a.generation.state === "generating" ? "Generating" : "Not started";
    case "in_progress":
      return "In progress";
    case "paused":
      return "Paused";
    case "evaluating":
      return "Evaluating";
    case "completed":
      return "Completed";
  }
}

function UnfinishedRow({ a, subject }: { a: Assessment; subject: string | undefined }) {
  let pct: number;
  let detail: string;
  if (a.status === "evaluating") {
    pct = a.evaluation.target ? (a.evaluation.done / a.evaluation.target) * 100 : 0;
    detail = `Evaluated ${a.evaluation.done} of ${a.evaluation.target}`;
  } else if (a.generation.state === "mapping") {
    pct = 0;
    detail = "Building knowledge map";
  } else if (a.status === "not_started") {
    pct = a.generation.target ? (a.generation.generated / a.generation.target) * 100 : 0;
    detail = `Generated ${a.generation.generated} of ${a.generation.target} questions`;
  } else {
    const total = a.generation.target || a.config.questionCount;
    pct = total ? ((a.currentIndex + 1) / total) * 100 : 0;
    detail = `Question ${Math.min(a.currentIndex + 1, total)} of ${total}`;
    if (a.generation.state !== "done") detail += ` · ${a.generation.generated} generated`;
  }
  const failed = a.generation.state === "failed";
  return (
    <li>
      <Link href={`/assessments/${a.id}`} className="-mx-2 flex flex-col gap-1.5 rounded px-2 py-2 hover:bg-accent/40 sm:flex-row sm:items-center sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm">{subject ?? a.config.subjectName}</div>
          <div className="text-xs text-muted-foreground">
            {ASSESSMENT_MODE_LABEL[a.config.mode]} · {statusLabel(a)} · started {relativeTime(a.startedAt ?? a.createdAt)}
          </div>
        </div>
        <div className="w-full sm:w-56">
          <div className={cn("mb-1 text-right text-xs tabular", failed ? "text-danger" : "text-muted-foreground")}>{failed ? `Generation failed · ${detail}` : detail}</div>
          <ScoreBar pct={pct} tone={failed ? "red" : "blue"} />
        </div>
      </Link>
    </li>
  );
}

function PriorityRow({ g, subject }: { g: KnowledgeGap; subject: string | undefined }) {
  return (
    <li>
      <Link href="/gaps" className="-mx-2 flex items-center gap-3 rounded px-2 py-2 hover:bg-accent/40">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm">{g.concept}</div>
          <div className="truncate text-xs text-muted-foreground">
            {subject ? `${subject} · ` : ""}
            {GAP_LABEL[g.primaryCategory] ?? g.primaryCategory}
          </div>
        </div>
        <span className={cn("text-sm font-medium tabular", TONE_TEXT[toneForPct(g.scorePct)])}>{fmtPct(g.scorePct)}</span>
      </Link>
    </li>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-7 w-40" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}
