"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, ChevronRight } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, OutcomeBadge, PageHeader, TONE_TEXT, fmtPct, relativeTime, toneForPct } from "@/components/common";
import { useKnowledge } from "@/lib/client/hooks";
import { db } from "@/lib/db";
import { GAP_CATEGORIES, type GapCategory } from "@/lib/domain/constants";
import type { KnowledgeGap, Subject } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

const CATEGORY_LABEL = Object.fromEntries(GAP_CATEGORIES.map((c) => [c.key, c.label])) as Record<GapCategory, string>;

function severityMeta(s: number) {
  if (s >= 0.66) return { label: "High", className: "text-danger" };
  if (s >= 0.33) return { label: "Medium", className: "text-warning" };
  return { label: "Low", className: "text-muted-foreground" };
}

export function GapsView() {
  const gaps = useLiveQuery(() => db.gaps.toArray(), []);
  const subjects = useLiveQuery(() => db.subjects.toArray(), []);
  const knowledge = useKnowledge();
  const [subjectId, setSubjectId] = useState("all");
  const [showResolved, setShowResolved] = useState(false);

  const subjectById = useMemo(() => new Map((subjects ?? []).map((s) => [s.id, s])), [subjects]);
  const estimates = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const k of knowledge ?? []) for (const [id, sm] of k.masteries) m.set(id, sm.estimate);
    return m;
  }, [knowledge]);

  if (gaps === undefined || subjects === undefined) {
    return (
      <div>
        <PageHeader title="Knowledge gaps" />
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 w-full rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  const filtered = gaps.filter((g) => subjectId === "all" || g.subjectId === subjectId).sort((a, b) => b.severity - a.severity);
  const active = filtered.filter((g) => g.status !== "resolved");
  const resolved = filtered.filter((g) => g.status === "resolved");
  const groups = GAP_CATEGORIES.map((c) => ({ ...c, gaps: active.filter((g) => g.primaryCategory === c.key) })).filter((g) => g.gaps.length);

  return (
    <div>
      <PageHeader
        title="Knowledge gaps"
        description="Specific concepts where formal assessments showed weak or incorrect understanding, grouped by kind of gap."
        actions={
          subjects.length > 0 && (
            <Select value={subjectId} onValueChange={setSubjectId}>
              <SelectTrigger size="sm" className="w-52" aria-label="Filter by subject">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All subjects</SelectItem>
                {subjects.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      />

      {active.length === 0 ? (
        <EmptyState title={filtered.length ? "No open gaps" : "No gaps detected"}>
          {filtered.length
            ? "Every detected gap has been resolved by a later assessment."
            : "Gaps are detected from evaluated formal assessments when performance on a subtopic is low and corroborated by more than one signal."}
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {groups.map((group) => (
            <section key={group.key}>
              <h2 className="mb-2 flex items-baseline gap-2 text-sm font-medium">
                {group.label}
                <span className="text-xs font-normal tabular-nums text-muted-foreground">{group.gaps.length}</span>
              </h2>
              <div className="space-y-3">
                {group.gaps.map((g) => (
                  <GapCard key={g.id} gap={g} subject={subjectById.get(g.subjectId)} estimate={estimates.get(g.subtopicId)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {resolved.length > 0 && (
        <section className="mt-8">
          <Button variant="ghost" size="sm" onClick={() => setShowResolved((v) => !v)} aria-expanded={showResolved} className="-ml-2">
            {showResolved ? <ChevronDown /> : <ChevronRight />}
            Resolved gaps
            <span className="tabular-nums text-muted-foreground">{resolved.length}</span>
          </Button>
          {showResolved && (
            <div className="mt-2 overflow-hidden rounded-lg border bg-card">
              <ul className="divide-y">
                {resolved.map((g) => {
                  const est = estimates.get(g.subtopicId);
                  return (
                    <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                      <div className="min-w-0">
                        <div className="truncate text-sm">{g.concept}</div>
                        <div className="text-xs text-muted-foreground">
                          {g.topic} · {subjectById.get(g.subjectId)?.name ?? "Unknown subject"} · resolved {relativeTime(g.updatedAt)}
                        </div>
                      </div>
                      <span className={cn("text-sm tabular-nums", TONE_TEXT[toneForPct(est)])}>{est != null ? fmtPct(est) : "Not assessed"}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function GapCard({ gap, subject, estimate }: { gap: KnowledgeGap; subject: Subject | undefined; estimate: number | null | undefined }) {
  const sev = severityMeta(gap.severity);
  const current = estimate ?? gap.scorePct;
  const others = gap.categories.filter((c) => c !== gap.primaryCategory);
  const hasGuidance = !!(gap.whyItMatters || gap.whatToLearn.length || gap.approach || gap.exercise);
  const retestHref = `/assessments/new?mode=gap&subject=${encodeURIComponent(subject?.name ?? "")}&targets=${gap.subtopicId}`;

  const setStatus = async (status: KnowledgeGap["status"]) => {
    await db.gaps.update(gap.id, { status, updatedAt: Date.now() });
    toast.success(status === "studied" ? "Marked as studied" : "Gap reopened");
  };

  return (
    <article className="rounded-lg border bg-card">
      <header className="flex flex-col gap-2 border-b px-4 py-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium">{gap.concept}</h3>
            {gap.status === "studied" && (
              <Badge variant="secondary" className="font-normal">
                Studied
              </Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {gap.topic} ·{" "}
            {subject ? (
              <Link href={`/knowledge/${subject.id}`} className="hover:underline">
                {subject.name}
              </Link>
            ) : (
              "Unknown subject"
            )}{" "}
            · detected {relativeTime(gap.createdAt)}
          </p>
          {others.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {others.map((c) => (
                <span key={c} className="rounded border px-1.5 py-px text-[11px] text-muted-foreground">
                  {CATEGORY_LABEL[c]}
                </span>
              ))}
            </div>
          )}
        </div>
        <div className="flex shrink-0 gap-5 text-xs">
          <div>
            <div className="text-muted-foreground">Current estimate</div>
            <div className={cn("text-sm font-semibold tabular-nums", TONE_TEXT[toneForPct(current)])}>{fmtPct(current)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">Severity</div>
            <div className={cn("text-sm font-semibold", sev.className)}>{sev.label}</div>
          </div>
        </div>
      </header>

      <div className="grid gap-4 px-4 py-3 lg:grid-cols-2">
        <div className="min-w-0 space-y-3">
          <Block title="Evidence">
            {gap.evidence.length ? (
              <ul className="list-disc space-y-0.5 pl-4">
                {gap.evidence.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : (
              <span className="text-muted-foreground">No evidence recorded</span>
            )}
          </Block>
          {gap.prerequisites.length > 0 && (
            <Block title="Prerequisites">
              <ul className="list-disc space-y-0.5 pl-4">
                {gap.prerequisites.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Block>
          )}
          <RelatedAnswers ids={gap.relatedQuestionIds} />
        </div>

        <div className="min-w-0 space-y-3">
          {hasGuidance ? (
            <>
              {gap.whyItMatters && <Block title="Why it matters">{gap.whyItMatters}</Block>}
              {gap.whatToLearn.length > 0 && (
                <Block title="What exactly to learn">
                  <ul className="list-disc space-y-0.5 pl-4">
                    {gap.whatToLearn.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </Block>
              )}
              {gap.approach && <Block title="Suggested approach">{gap.approach}</Block>}
              {gap.exercise && <Block title="Practical exercise">{gap.exercise}</Block>}
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Learning guidance is generated after evaluation.</p>
          )}
        </div>
      </div>

      <footer className="flex flex-col gap-2 border-t px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">Marking as studied does not change mastery — only a retest can.</p>
        <div className="flex flex-wrap gap-2">
          {gap.status === "open" ? (
            <Button size="sm" variant="outline" onClick={() => void setStatus("studied")}>
              Mark as studied
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => void setStatus("open")}>
              Reopen
            </Button>
          )}
          {subject && (
            <Button size="sm" asChild>
              <Link href={retestHref}>Retest</Link>
            </Button>
          )}
        </div>
      </footer>
    </article>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="text-xs leading-relaxed">
      <div className="mb-0.5 text-[11px] font-medium text-muted-foreground">{title}</div>
      <div>{children}</div>
    </div>
  );
}

function RelatedAnswers({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState(false);
  if (!ids.length) return null;
  return (
    <div className="text-xs">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground">
        {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        Related answers ({ids.length})
      </button>
      {open && <RelatedAnswerList ids={ids} />}
    </div>
  );
}

function RelatedAnswerList({ ids }: { ids: string[] }) {
  const rows = useLiveQuery(async () => {
    const [questions, answers, evaluations] = await Promise.all([
      db.questions.bulkGet(ids),
      db.answers.bulkGet(ids),
      db.evaluations.where("questionId").anyOf(ids).toArray(),
    ]);
    const current = new Map(evaluations.filter((e) => e.current === 1).map((e) => [e.questionId, e]));
    return ids.flatMap((id, i) => {
      const q = questions[i];
      if (!q) return [];
      return [{ q, a: answers[i], ev: current.get(id) }];
    });
  }, [ids.join(",")]);

  if (rows === undefined) return <Skeleton className="mt-2 h-16 w-full" />;
  if (!rows.length) return <p className="mt-2 text-muted-foreground">The related questions are no longer available.</p>;
  return (
    <ul className="mt-2 space-y-2">
      {rows.map(({ q, a, ev }) => {
        const answerText = a ? [a.text, a.code].filter(Boolean).join("\n").trim() || (a.selectedOptionIds.length ? q.options?.filter((o) => a.selectedOptionIds.includes(o.id)).map((o) => o.text).join("; ") : "") : "";
        return (
          <li key={q.id} className="rounded-md border bg-muted/30 p-2.5">
            <div className="flex items-start justify-between gap-2">
              <Link href={`/assessments/${q.assessmentId}`} className="min-w-0 font-medium hover:underline">
                {q.summary || q.prompt.slice(0, 120)}
              </Link>
              {ev && <OutcomeBadge outcome={ev.outcome} />}
            </div>
            <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-muted-foreground">
              {a?.dontKnow ? "Answered “don't know”." : answerText ? `Your answer: ${answerText.slice(0, 300)}${answerText.length > 300 ? "…" : ""}` : "No answer given."}
            </p>
            {ev && ev.misconceptions.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-danger">
                {ev.misconceptions.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
