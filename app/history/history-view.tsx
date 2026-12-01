"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, PageHeader, Panel, TONE_TEXT, fmtPct, formatDuration, relativeTime, toneForPct } from "@/components/common";
import { HistoryChart, type HistorySeries } from "@/components/history-chart";
import { db } from "@/lib/db";
import { ASSESSMENT_MODES, ASSESSMENT_MODE_LABEL, type AssessmentMode } from "@/lib/domain/constants";
import type { Assessment, AssessmentResult } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 20;

const STATUS_META: Record<Assessment["status"], { label: string; className: string }> = {
  not_started: { label: "Not started", className: "text-muted-foreground" },
  in_progress: { label: "In progress", className: "text-primary" },
  paused: { label: "Paused", className: "text-warning" },
  evaluating: { label: "Evaluating", className: "text-primary" },
  completed: { label: "Completed", className: "text-success" },
};

function statusOf(a: Assessment) {
  if (a.generation.state === "failed") return { label: "Generation failed", className: "text-danger" };
  if (a.status === "not_started" && (a.generation.state === "mapping" || a.generation.state === "generating")) return { label: "Generating", className: "text-muted-foreground" };
  return STATUS_META[a.status];
}

export function HistoryView() {
  const [subjectId, setSubjectId] = useState("all");
  const [mode, setMode] = useState<"all" | AssessmentMode>("all");
  const [page, setPage] = useState(0);

  const subjects = useLiveQuery(() => db.subjects.orderBy("updatedAt").reverse().toArray(), []);
  const formalResults = useLiveQuery(() => db.results.orderBy("createdAt").filter((r) => r.formal).toArray(), []);

  const data = useLiveQuery(async () => {
    const matches = (a: Assessment) => (subjectId === "all" || a.subjectId === subjectId) && (mode === "all" || a.config.mode === mode);
    const filtered = subjectId === "all" && mode === "all";
    const base = () => db.assessments.orderBy("createdAt").reverse();
    const [total, rows] = await Promise.all([
      filtered ? db.assessments.count() : base().filter(matches).count(),
      (filtered ? base() : base().filter(matches)).offset(page * PAGE_SIZE).limit(PAGE_SIZE).toArray(),
    ]);
    const results = await db.results.bulkGet(rows.map((r) => r.id));
    const byId = new Map<string, AssessmentResult>();
    results.forEach((r) => r && byId.set(r.assessmentId, r));
    return { total, rows, results: byId };
  }, [subjectId, mode, page]);

  const subjectName = useMemo(() => new Map((subjects ?? []).map((s) => [s.id, s.name])), [subjects]);

  const series = useMemo<HistorySeries[]>(() => {
    if (!formalResults || !subjects) return [];
    // Fixed color order: by subject index in the (stable) creation order of subjects with results.
    const order = [...subjects].sort((a, b) => a.createdAt - b.createdAt);
    return order
      .map((s) => ({ id: s.id, name: s.name, points: formalResults.filter((r) => r.subjectId === s.id).map((r) => ({ at: r.createdAt, pct: r.overallPct })) }))
      .filter((s) => s.points.length > 0)
      .map((s, colorIndex) => ({ ...s, colorIndex }))
      .filter((s) => subjectId === "all" || s.id === subjectId);
  }, [formalResults, subjects, subjectId]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <div>
      <PageHeader
        title="Assessment history"
        description="Every assessment taken in this browser, newest first."
        actions={
          <>
            <Select
              value={subjectId}
              onValueChange={(v) => {
                setSubjectId(v);
                setPage(0);
              }}
            >
              <SelectTrigger size="sm" className="w-44" aria-label="Filter by subject">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All subjects</SelectItem>
                {(subjects ?? []).map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={mode}
              onValueChange={(v) => {
                setMode(v as "all" | AssessmentMode);
                setPage(0);
              }}
            >
              <SelectTrigger size="sm" className="w-44" aria-label="Filter by mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All modes</SelectItem>
                {ASSESSMENT_MODES.map((m) => (
                  <SelectItem key={m} value={m}>
                    {ASSESSMENT_MODE_LABEL[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
      />

      {series.length > 0 && (
        <Panel title="Formal assessment scores over time" description="Overall score of each completed formal assessment, per subject." className="mb-6">
          <HistoryChart series={series} />
        </Panel>
      )}

      {data === undefined ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-12 w-full rounded-lg" />
          ))}
        </div>
      ) : data.total === 0 ? (
        <EmptyState
          title={subjectId === "all" && mode === "all" ? "No assessments yet" : "No assessments match these filters"}
          action={
            subjectId === "all" && mode === "all" ? (
              <Button asChild size="sm">
                <Link href="/assessments/new">Start an assessment</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr className="text-left">
                  <th className="px-4 py-2 font-normal">Assessment</th>
                  <th className="px-3 py-2 font-normal">Mode</th>
                  <th className="px-3 py-2 font-normal">Status</th>
                  <th className="px-3 py-2 text-right font-normal">Questions</th>
                  <th className="px-3 py-2 text-right font-normal">Score</th>
                  <th className="px-3 py-2 text-right font-normal">Coverage</th>
                  <th className="px-3 py-2 text-right font-normal">Time spent</th>
                  <th className="px-4 py-2 text-right font-normal">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.rows.map((a) => {
                  const r = data.results.get(a.id);
                  const st = statusOf(a);
                  const subject = a.subjectId ? subjectName.get(a.subjectId) : undefined;
                  return (
                    <tr key={a.id} className="transition-colors hover:bg-accent/40">
                      <td className="max-w-[260px] px-4 py-2.5">
                        <Link href={`/assessments/${a.id}`} className="block truncate font-medium hover:underline">
                          {a.title}
                        </Link>
                        {subject && subject !== a.title && <div className="truncate text-xs text-muted-foreground">{subject}</div>}
                      </td>
                      <td className="px-3 py-2.5 text-xs whitespace-nowrap">
                        {ASSESSMENT_MODE_LABEL[a.config.mode]}
                        {!a.formal && <span className="text-muted-foreground"> · informal</span>}
                      </td>
                      <td className={cn("px-3 py-2.5 text-xs whitespace-nowrap", st.className)}>{st.label}</td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums">
                        {a.generation.state === "done" ? a.generation.target : `${a.generation.generated}/${a.generation.target}`}
                      </td>
                      <td className={cn("px-3 py-2.5 text-right font-medium tabular-nums", r && TONE_TEXT[toneForPct(r.overallPct)])}>{r ? fmtPct(r.overallPct) : <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-muted-foreground">{r ? fmtPct(r.coveragePct) : "—"}</td>
                      <td className="px-3 py-2.5 text-right text-xs tabular-nums text-muted-foreground">{a.elapsedSeconds ? formatDuration(a.elapsedSeconds) : "—"}</td>
                      <td className="px-4 py-2.5 text-right text-xs whitespace-nowrap text-muted-foreground" title={new Date(a.createdAt).toLocaleString()}>
                        {new Date(a.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}
                        <div className="text-[11px]">{relativeTime(a.createdAt)}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {pages > 1 && (
            <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
              <span className="tabular-nums">
                {page * PAGE_SIZE + 1}–{Math.min(data.total, (page + 1) * PAGE_SIZE)} of {data.total}
              </span>
              <div className="flex items-center gap-1">
                <Button size="icon-sm" variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
                  <ChevronLeft />
                </Button>
                <span className="px-2 tabular-nums">
                  Page {page + 1} of {pages}
                </span>
                <Button size="icon-sm" variant="outline" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
                  <ChevronRight />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
