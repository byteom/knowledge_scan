"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { AlertTriangle, Loader2, Play, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { db } from "@/lib/db";
import { runGeneration } from "@/lib/client/generation";
import { runEvaluation } from "@/lib/client/evaluation";
import { ASSESSMENT_MODE_LABEL, DIFFICULTIES, QUESTION_TYPE_LABEL, type QuestionType } from "@/lib/domain/constants";
import type { Assessment } from "@/lib/domain/types";
import { EmptyState, PageHeader, Panel, Stat } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { ReportView } from "@/components/report/report-view";
import { StopGenerationButton } from "@/components/stop-generation";
import { Exam } from "./exam";

export function AssessmentView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const a = useLiveQuery(() => db.assessments.get(id), [id], null as Assessment | null | undefined);

  if (a === null) return <Skeleton className="h-[600px] w-full" />;
  if (a === undefined)
    return (
      <EmptyState title="Assessment not found" action={<Button asChild><Link href="/assessments/new">New assessment</Link></Button>}>
        It may have been created in another browser. Data is stored locally on each device.
      </EmptyState>
    );
  if (a.status === "completed") return <ReportView assessmentId={a.id} />;
  if (a.status === "evaluating") return <Evaluating a={a} />;
  if (a.status === "in_progress" || a.status === "paused") return <Exam assessment={a} />;
  return <PreStart a={a} />;
}

function GenerationProgress({ a }: { a: Assessment }) {
  const [retrying, setRetrying] = useState(false);
  const g = a.generation;
  const pct = g.target ? (g.generated / g.target) * 100 : 0;
  const label =
    g.state === "mapping" ? "Building the knowledge map…" : g.state === "generating" ? `Generating and validating questions · ${g.generated}/${g.target}` : g.state === "done" ? `All ${g.target} questions ready` : "Generation stopped";
  async function retry() {
    setRetrying(true);
    await runGeneration(a.id);
    setRetrying(false);
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2">
          {(g.state === "mapping" || g.state === "generating") && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          {label}
        </span>
        <span className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground tabular">{g.batchesDone} batches{g.failures ? ` · ${g.failures} failed requests` : ""}</span>
          <StopGenerationButton a={a} />
        </span>
      </div>
      <Progress value={g.state === "mapping" ? 3 : pct} />
      {g.state === "failed" && (
        <div className="flex flex-col gap-2 rounded-md border border-danger/30 bg-danger/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />{g.lastError ?? "Generation failed."} Already generated questions are kept.</span>
          <Button size="sm" variant="outline" onClick={retry} disabled={retrying}>
            {retrying ? <Loader2 className="animate-spin" /> : <RotateCcw />} Retry
          </Button>
        </div>
      )}
      {g.state === "generating" && g.lastError && <p className="text-xs text-muted-foreground">Last issue (retrying automatically): {g.lastError}</p>}
      {g.stoppedEarly && <p className="text-xs text-muted-foreground">Stopped early — kept {g.generated} of {g.stoppedEarly.requested} planned questions.</p>}
    </div>
  );
}

function PreStart({ a }: { a: Assessment }) {
  const topics = useLiveQuery(async () => (a.subjectId ? db.topics.where("subjectId").equals(a.subjectId).toArray() : []), [a.subjectId], []);
  const name = new Map(topics.map((t) => [t.id, t.name]));
  const byType = new Map<QuestionType, number>();
  const byDiff = new Map<string, number>();
  const topicCount = new Map<string, number>();
  for (const s of a.blueprint) {
    byType.set(s.type, (byType.get(s.type) ?? 0) + 1);
    byDiff.set(s.difficulty, (byDiff.get(s.difficulty) ?? 0) + 1);
    topicCount.set(s.topicId, (topicCount.get(s.topicId) ?? 0) + 1);
  }
  const subtopicsInMap = topics.filter((t) => t.level === 2).length;
  const covered = new Set(a.blueprint.map((s) => s.subtopicId)).size;
  const minToStart = Math.min(5, a.generation.target);
  const canStart = a.generation.generated >= minToStart && a.generation.state !== "mapping";

  async function start() {
    await db.assessments.update(a.id, { status: "in_progress", startedAt: a.startedAt ?? Date.now(), updatedAt: Date.now() });
    if (a.generation.state !== "done") toast.message("Remaining questions keep generating in the background.");
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={a.title}
        description={`${ASSESSMENT_MODE_LABEL[a.config.mode]} · ${a.config.difficulty} · ${a.config.language}${a.config.durationMinutes ? ` · ${a.config.durationMinutes} min limit` : ""}`}
        actions={
          <Button onClick={start} disabled={!canStart}>
            <Play /> {a.startedAt ? "Resume" : "Start assessment"}
          </Button>
        }
      />
      <div className="space-y-4">
        <Panel title="Preparation">
          <GenerationProgress a={a} />
          {!canStart && a.generation.state !== "failed" && <p className="mt-2 text-xs text-muted-foreground">You can start once the first {minToStart} questions have passed validation.</p>}
        </Panel>

        {a.blueprint.length > 0 && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label="Questions" value={a.blueprint.length} />
              <Stat label="Subtopics covered" value={`${covered}/${subtopicsInMap || "—"}`} hint={subtopicsInMap ? `${Math.round((covered / subtopicsInMap) * 100)}% of the map` : undefined} />
              <Stat label="Topics" value={topicCount.size} />
              <Stat label="Question formats" value={byType.size} />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <Panel title="Blueprint by format">
                <ul className="space-y-1 text-sm">
                  {[...byType.entries()].sort((x, y) => y[1] - x[1]).map(([t, n]) => (
                    <li key={t} className="flex justify-between"><span>{QUESTION_TYPE_LABEL[t]}</span><span className="tabular text-muted-foreground">{n}</span></li>
                  ))}
                </ul>
              </Panel>
              <Panel title="Blueprint by topic & difficulty">
                <ul className="space-y-1 text-sm">
                  {[...topicCount.entries()].sort((x, y) => y[1] - x[1]).map(([t, n]) => (
                    <li key={t} className="flex justify-between gap-3"><span className="truncate">{name.get(t) ?? "…"}</span><span className="tabular text-muted-foreground">{n}</span></li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-3 border-t pt-3 text-xs text-muted-foreground">
                  {DIFFICULTIES.map((d) => <span key={d} className="capitalize">{d}: <span className="tabular text-foreground">{byDiff.get(d) ?? 0}</span></span>)}
                </div>
              </Panel>
            </div>
            {a.blueprintNotes.length > 0 && (
              <Panel title="Coverage & reliability">
                <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                  {a.blueprintNotes.map((n) => <li key={n}>{n}</li>)}
                  <li>A single assessment never proves complete knowledge of a subject; mastery is only assigned after enough varied evidence.</li>
                </ul>
              </Panel>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Evaluating({ a }: { a: Assessment }) {
  const [busy, setBusy] = useState(false);
  const e = a.evaluation;
  async function retry() {
    setBusy(true);
    await db.assessments.update(a.id, { evaluation: { ...e, lastError: undefined } });
    await runEvaluation(a.id);
    setBusy(false);
  }
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={a.title} description="Your answers are saved. Evaluation continues in the background — you can leave this page." />
      <Panel title="Evaluating answers">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="flex items-center gap-2">
              {!e.lastError && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
              {e.done}/{e.target} answers evaluated
            </span>
            <span className="text-xs text-muted-foreground">Objective questions are scored instantly; written answers are graded against rubrics</span>
          </div>
          <Progress value={e.target ? (e.done / e.target) * 100 : 0} />
          {e.lastError && (
            <div className="flex flex-col gap-2 rounded-md border border-danger/30 bg-danger/5 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
              <span className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" />{e.lastError}. Completed evaluations are kept and will not be billed again.</span>
              <Button size="sm" variant="outline" onClick={retry} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <RotateCcw />} Retry remaining
              </Button>
            </div>
          )}
        </div>
      </Panel>
    </div>
  );
}
