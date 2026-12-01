"use client";

import { Fragment, use, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { EmptyState, EvidenceBadge, MasteryLabel, PageHeader, Stat, TONE_TEXT, fmtPct, relativeTime, toneForPct, type Tone } from "@/components/common";
import { useKnowledge } from "@/lib/client/hooks";
import { db } from "@/lib/db";
import { DIFFICULTIES, QUESTION_TYPE_LABEL } from "@/lib/domain/constants";
import type { SubtopicMastery } from "@/lib/domain/mastery";
import type { TopicNode } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

type Filter = "all" | "weak" | "partial" | "strong" | "not_assessed" | "insufficient";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "weak", label: "Weak" },
  { key: "partial", label: "Partial" },
  { key: "strong", label: "Strong" },
  { key: "not_assessed", label: "Not assessed" },
  { key: "insufficient", label: "Insufficient evidence" },
];

function matchesFilter(m: SubtopicMastery | undefined, f: Filter) {
  if (f === "all") return true;
  if (!m || m.estimate === null) return f === "not_assessed";
  if (!m.classification) return f === "insufficient";
  if (f === "weak") return m.tone === "red";
  if (f === "partial") return m.tone === "amber";
  if (f === "strong") return m.tone === "green";
  return false;
}

const IMPORTANCE_LABEL: Record<1 | 2 | 3, string> = { 1: "Supporting", 2: "Important", 3: "Core" };
const GRID = "md:grid-cols-[16px_minmax(0,2.2fr)_72px_minmax(0,1.4fr)_minmax(0,1.2fr)_56px_80px]";

export function SubjectView({ params }: { params: Promise<{ subjectId: string }> }) {
  const { subjectId } = use(params);
  const knowledge = useKnowledge(subjectId);
  const openGaps = useLiveQuery(
    async () => {
      const gaps = await db.gaps.where("subjectId").equals(subjectId).toArray();
      return new Set(gaps.filter((g) => g.status !== "resolved").map((g) => g.subtopicId));
    },
    [subjectId],
  );
  const latestResult = useLiveQuery(
    async () => {
      const results = await db.results.where("subjectId").equals(subjectId).toArray();
      return results.filter((r) => r.formal).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
    },
    [subjectId],
  );

  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const k = knowledge?.[0];
  const tree = useMemo(() => {
    if (!k) return [];
    const topics = k.topics.filter((t) => t.level === 1);
    const q = query.trim().toLowerCase();
    return topics
      .map((topic) => {
        const subs = k.topics.filter((t) => t.level === 2 && t.parentId === topic.id);
        const topicMatches = q && topic.name.toLowerCase().includes(q);
        const visible = subs.filter((s) => matchesFilter(k.masteries.get(s.id), filter) && (!q || topicMatches || s.name.toLowerCase().includes(q)));
        return { topic, subs, visible };
      })
      .filter((t) => t.visible.length > 0);
  }, [k, filter, query]);

  if (knowledge === undefined) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-24 w-full rounded-lg" />
        <Skeleton className="h-64 w-full rounded-lg" />
      </div>
    );
  }
  if (!k) {
    return (
      <EmptyState
        title="Subject not found"
        action={
          <Button asChild size="sm" variant="outline">
            <Link href="/knowledge">Back to knowledge profile</Link>
          </Button>
        }
      >
        This subject does not exist in this browser&apos;s data.
      </EmptyState>
    );
  }

  const { subject, summary, masteries } = k;
  const base = `/assessments/new?subject=${encodeURIComponent(subject.name)}`;
  const gapTargets = openGaps && openGaps.size ? `&targets=${[...openGaps].join(",")}` : "";
  const counts = Object.fromEntries(FILTERS.map((f) => [f.key, k.topics.filter((t) => t.level === 2 && matchesFilter(masteries.get(t.id), f.key)).length])) as Record<Filter, number>;

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div>
      <PageHeader
        title={subject.name}
        description={
          <>
            <Link href="/knowledge" className="hover:underline">
              Knowledge profile
            </Link>{" "}
            · {summary.total} subtopics in the knowledge map
          </>
        }
        actions={
          <>
            <Button asChild size="sm">
              <Link href={`${base}&mode=full`}>Full assessment</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={`${base}&mode=gap${gapTargets}`}>Gap assessment</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link href={`${base}&mode=mastery`}>Mastery challenge</Link>
            </Button>
          </>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Mastery estimate"
          value={summary.overall !== null ? fmtPct(summary.overall) : <span className="text-base font-medium text-muted-foreground">Insufficient coverage</span>}
          tone={summary.overall !== null ? toneForPct(summary.overall) : undefined}
          hint={summary.overall === null ? (summary.provisional !== null ? `Provisional ${fmtPct(summary.provisional)} · ${summary.reason ?? ""}` : summary.reason) : "Importance-weighted, recency-decayed"}
        />
        <Stat label="Coverage" value={fmtPct(summary.coveragePct)} hint={`${summary.assessed} of ${summary.total} subtopics assessed`} />
        <Stat
          label="Evidence sufficiency"
          value={`${summary.classified}/${summary.assessed}`}
          hint="Assessed subtopics with enough evidence to classify"
        />
        <Stat
          label="Latest assessment score"
          value={latestResult ? fmtPct(latestResult.overallPct) : "—"}
          tone={latestResult ? toneForPct(latestResult.overallPct) : undefined}
          hint={latestResult ? `${relativeTime(latestResult.createdAt)} · ${summary.strong} strong, ${summary.weak} weak subtopics` : "No formal assessment completed yet"}
          href={latestResult ? `/assessments/${latestResult.assessmentId}` : undefined}
        />
      </div>

      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <Button key={f.key} size="xs" variant={filter === f.key ? "secondary" : "ghost"} onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}>
              {f.label}
              <span className="tabular-nums text-muted-foreground">{counts[f.key]}</span>
            </Button>
          ))}
        </div>
        <div className="relative sm:w-64">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search topics" className="h-8 pl-8" aria-label="Search topics" />
        </div>
      </div>

      {summary.total === 0 ? (
        <EmptyState title="No knowledge map yet">The map is created when the first assessment for this subject is generated.</EmptyState>
      ) : tree.length === 0 ? (
        <EmptyState title="No subtopics match">Try another filter or search term.</EmptyState>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <div className={cn("hidden gap-3 border-b px-3 py-2 text-xs text-muted-foreground md:grid", GRID)}>
            <span />
            <span>Subtopic</span>
            <span className="text-right">Estimate</span>
            <span>Mastery</span>
            <span>Evidence</span>
            <span className="text-right">Qs</span>
            <span className="text-right">Last assessed</span>
          </div>
          {tree.map(({ topic, subs, visible }) => (
            <TopicGroup key={topic.id} topic={topic} subs={subs} visible={visible} masteries={masteries} openGaps={openGaps} expanded={expanded} onToggle={toggle} />
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Estimates are application heuristics weighted by difficulty, question type and recency — not validated proficiency measurements. Untested subtopics are never scored.
      </p>
    </div>
  );
}

function TopicGroup({
  topic,
  subs,
  visible,
  masteries,
  openGaps,
  expanded,
  onToggle,
}: {
  topic: TopicNode;
  subs: TopicNode[];
  visible: TopicNode[];
  masteries: Map<string, SubtopicMastery>;
  openGaps: Set<string> | undefined;
  expanded: Set<string>;
  onToggle: (id: string) => void;
}) {
  const assessed = subs.filter((s) => masteries.get(s.id)?.estimate != null).length;
  return (
    <div className="border-b last:border-b-0">
      <div className="flex items-center justify-between gap-3 bg-muted/40 px-3 py-2">
        <div className="min-w-0">
          <span className="text-sm font-medium">{topic.name}</span>
          {topic.productionCritical && <CriticalMark />}
        </div>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {assessed}/{subs.length} assessed
        </span>
      </div>
      <ul className="divide-y">
        {visible.map((s) => (
          <SubtopicRow key={s.id} sub={s} m={masteries.get(s.id)} hasGap={!!openGaps?.has(s.id)} open={expanded.has(s.id)} onToggle={() => onToggle(s.id)} />
        ))}
      </ul>
    </div>
  );
}

function CriticalMark() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="ml-2 cursor-help rounded border px-1 py-px text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Critical</span>
      </TooltipTrigger>
      <TooltipContent>Critical in real-world practice</TooltipContent>
    </Tooltip>
  );
}

function SubtopicRow({ sub, m, hasGap, open, onToggle }: { sub: TopicNode; m: SubtopicMastery | undefined; hasGap: boolean; open: boolean; onToggle: () => void }) {
  const assessed = !!m && m.estimate !== null;
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={cn("grid w-full grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2 text-left transition-colors hover:bg-accent/40", GRID)}
      >
        {open ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-sm">{sub.name}</span>
          {sub.importance === 3 && <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Core</span>}
          {sub.productionCritical && <CriticalMark />}
          {hasGap && (
            <span className="shrink-0 rounded border border-danger/40 px-1 py-px text-[10px] font-medium text-danger">Open gap</span>
          )}
        </span>
        <span className="text-right text-sm tabular-nums">
          {!assessed ? (
            <span className="text-xs text-muted-foreground">Not assessed</span>
          ) : m.classification ? (
            <span className={cn("font-medium", TONE_TEXT[m.tone as Tone])}>{fmtPct(m.estimate)}</span>
          ) : (
            <span className="text-muted-foreground" title="Provisional: not enough evidence to classify">
              ~{fmtPct(m.estimate)}
            </span>
          )}
        </span>
        <span className="col-start-2 min-w-0 md:col-start-auto">
          {assessed && !m.classification ? <span className="text-xs text-muted-foreground">Needs more evidence</span> : <MasteryLabel m={m} />}
        </span>
        <span className="col-start-2 min-w-0 md:col-start-auto">{assessed && <EvidenceBadge level={m.level} />}</span>
        <span className="hidden text-right text-xs tabular-nums text-muted-foreground md:block">{m?.questions ?? 0}</span>
        <span className="hidden text-right text-xs text-muted-foreground md:block">{assessed ? relativeTime(m.lastAssessedAt) : "—"}</span>
      </button>
      {open && <SubtopicDetails sub={sub} m={m} />}
    </li>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-xs">{children}</dd>
    </div>
  );
}

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 64;
  const h = 18;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * (w - 4) + 2},${h - 2 - (v / 100) * (h - 4)}`).join(" ");
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="text-primary" aria-hidden>
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function SubtopicDetails({ sub, m }: { sub: TopicNode; m: SubtopicMastery | undefined }) {
  const assessed = !!m && m.estimate !== null;
  return (
    <div className="border-t bg-muted/20 px-3 py-3 md:pl-10">
      {sub.description && <p className="mb-3 text-xs text-muted-foreground">{sub.description}</p>}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-4">
        <Field label="Questions attempted">{m?.questions ?? 0}</Field>
        <Field label="Independent assessments">{m?.assessments ?? 0}</Field>
        <Field label="Difficulty coverage">
          <span className="inline-flex items-center gap-1">
            {DIFFICULTIES.map((d) => {
              const covered = !!m?.difficulties.includes(d);
              return (
                <Tooltip key={d}>
                  <TooltipTrigger asChild>
                    <span className={cn("inline-block size-2 cursor-help rounded-full", covered ? "bg-primary" : "border border-muted-foreground/40")} aria-label={`${d}: ${covered ? "covered" : "not covered"}`} />
                  </TooltipTrigger>
                  <TooltipContent className="capitalize">
                    {d}: {covered ? "covered" : "not covered"}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </span>
        </Field>
        <Field label="Question types">
          {m && m.types.length ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="cursor-help underline decoration-dotted underline-offset-2">{m.types.length} types</span>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{m.types.map((t) => QUESTION_TYPE_LABEL[t]).join(", ")}</TooltipContent>
            </Tooltip>
          ) : (
            "0 types"
          )}
        </Field>
        <Field label="Last assessed">{assessed ? relativeTime(m.lastAssessedAt) : "Never"}</Field>
        <Field label="Retest questions">{m?.retests ?? 0}</Field>
        <Field label="Importance">
          {IMPORTANCE_LABEL[sub.importance]}
          {sub.productionCritical && " · critical in practice"}
        </Field>
        <Field label="Score history">
          {m && m.history.length ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="tabular-nums">
                {m.history.map((h, i) => (
                  <Fragment key={h.assessmentId}>
                    {i > 0 && <span className="text-muted-foreground"> → </span>}
                    <Link href={`/assessments/${h.assessmentId}`} className={cn("hover:underline", TONE_TEXT[toneForPct(h.pct)])} title={new Date(h.at).toLocaleDateString()}>
                      {Math.round(h.pct)}
                      {h.retest && <span className="text-muted-foreground">r</span>}
                    </Link>
                  </Fragment>
                ))}
              </span>
              <Sparkline values={m.history.map((h) => h.pct)} />
            </span>
          ) : (
            <span className="text-muted-foreground">No assessments yet</span>
          )}
        </Field>
      </dl>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <ListBlock title="Misconceptions" items={m?.misconceptions ?? []} empty="None recorded" />
        <ListBlock title="Missing concepts" items={m?.missingConcepts ?? []} empty="None recorded" />
        <ListBlock title="Prerequisites" items={sub.prerequisites} empty="None listed" />
      </div>
    </div>
  );
}

function ListBlock({ title, items, empty }: { title: string; items: string[]; empty: string }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] text-muted-foreground">{title}</div>
      {items.length ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-xs">
          {items.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : (
        <div className="mt-0.5 text-xs text-muted-foreground">{empty}</div>
      )}
    </div>
  );
}
