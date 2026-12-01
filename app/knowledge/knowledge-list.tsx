"use client";

import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, PageHeader, ScoreBar, TONE_TEXT, fmtPct, relativeTime, toneForPct } from "@/components/common";
import { useKnowledge } from "@/lib/client/hooks";
import { cn } from "@/lib/utils";

export function KnowledgeList() {
  const knowledge = useKnowledge();

  return (
    <div>
      <PageHeader
        title="Knowledge profile"
        description="Mastery estimates per subject, derived from every formal assessment you have completed."
        actions={
          <Button asChild size="sm">
            <Link href="/assessments/new">New assessment</Link>
          </Button>
        }
      />

      {knowledge === undefined ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-full rounded-lg" />
          ))}
        </div>
      ) : knowledge.length === 0 ? (
        <EmptyState
          title="No subjects yet"
          action={
            <Button asChild size="sm">
              <Link href="/assessments/new">Start an assessment</Link>
            </Button>
          }
        >
          A subject and its knowledge map are created the first time you take an assessment on it.
        </EmptyState>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_16px] gap-4 border-b px-4 py-2 text-xs text-muted-foreground md:grid">
            <span>Subject</span>
            <span>Mastery estimate</span>
            <span>Coverage</span>
            <span>Strong / weak</span>
            <span>Last updated</span>
            <span />
          </div>
          <ul className="divide-y">
            {knowledge.map(({ subject, summary, evidence }) => {
              const lastEvidence = evidence.reduce((m, e) => Math.max(m, e.at), 0);
              const updated = Math.max(subject.updatedAt, lastEvidence);
              return (
                <li key={subject.id}>
                  <Link
                    href={`/knowledge/${subject.id}`}
                    className="grid grid-cols-2 gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-accent/50 md:grid-cols-[minmax(0,2fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_16px] md:items-center"
                  >
                    <div className="col-span-2 min-w-0 md:col-span-1">
                      <div className="truncate text-sm font-medium">{subject.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {summary.assessed}/{summary.total} subtopics assessed
                      </div>
                    </div>

                    <div className="min-w-0">
                      <div className="text-[11px] text-muted-foreground md:hidden">Mastery estimate</div>
                      {summary.overall !== null ? (
                        <span className={cn("text-sm font-semibold tabular-nums", TONE_TEXT[toneForPct(summary.overall)])}>{fmtPct(summary.overall)}</span>
                      ) : (
                        <div className="text-xs">
                          <span className="text-muted-foreground">Insufficient coverage</span>
                          {summary.provisional !== null && (
                            <span className="ml-1 text-muted-foreground/80" title="Provisional: weighted mean of everything assessed so far">
                              · provisional {fmtPct(summary.provisional)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0">
                      <div className="text-[11px] text-muted-foreground md:hidden">Coverage</div>
                      <div className="flex items-center gap-2">
                        <ScoreBar pct={summary.coveragePct} tone="blue" className="max-w-24" />
                        <span className="text-xs tabular-nums text-muted-foreground">{fmtPct(summary.coveragePct)}</span>
                      </div>
                    </div>

                    <div className="text-xs tabular-nums">
                      <div className="text-[11px] text-muted-foreground md:hidden">Strong / weak</div>
                      <span className="text-success">{summary.strong} strong</span>
                      <span className="text-muted-foreground"> · </span>
                      <span className="text-danger">{summary.weak} weak</span>
                    </div>

                    <div className="text-xs text-muted-foreground">
                      <div className="text-[11px] md:hidden">Last updated</div>
                      {relativeTime(updated)}
                    </div>

                    <ChevronRight className="hidden size-4 text-muted-foreground md:block" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
