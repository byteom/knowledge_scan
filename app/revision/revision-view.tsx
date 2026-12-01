"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, PageHeader, Panel, TONE_TEXT, fmtPct, relativeTime, toneForPct } from "@/components/common";
import { createAssessment, runGeneration } from "@/lib/client/generation";
import { useSettings } from "@/lib/client/hooks";
import { db } from "@/lib/db";
import { PRACTICE_QUESTIONS, REVISION_INTERVALS_DAYS } from "@/lib/domain/constants";
import type { AppSettings, LearningPlan, RevisionItem, Subject, TopicNode } from "@/lib/domain/types";
import { cn } from "@/lib/utils";

type Row = { item: RevisionItem; subject: Subject | undefined; subtopic: TopicNode | undefined; topic: TopicNode | undefined };

export function RevisionView() {
  const settings = useSettings();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const rows = useLiveQuery(async (): Promise<Row[]> => {
    const items = await db.revisions.orderBy("dueAt").toArray();
    const [subjects, subtopics] = await Promise.all([db.subjects.toArray(), db.topics.bulkGet(items.map((i) => i.subtopicId))]);
    const parents = await db.topics.bulkGet(subtopics.map((s) => s?.parentId ?? "").filter(Boolean));
    const subjectById = new Map(subjects.map((s) => [s.id, s]));
    const parentById = new Map(parents.filter((p): p is TopicNode => !!p).map((p) => [p.id, p]));
    return items.map((item, i) => ({
      item,
      subject: subjectById.get(item.subjectId),
      subtopic: subtopics[i],
      topic: subtopics[i]?.parentId ? parentById.get(subtopics[i]!.parentId!) : undefined,
    }));
  }, []);

  const plans = useLiveQuery(async () => {
    const [ps, subjects] = await Promise.all([db.plans.orderBy("createdAt").reverse().toArray(), db.subjects.toArray()]);
    const names = new Map(subjects.map((s) => [s.id, s.name]));
    return ps.map((p) => ({ plan: p, subjectName: names.get(p.subjectId) }));
  }, []);

  const due = rows?.filter((r) => r.item.dueAt <= now) ?? [];
  const upcoming = rows?.filter((r) => r.item.dueAt > now) ?? [];

  return (
    <div>
      <PageHeader
        title="Revision & retest"
        description="Practice updates the revision schedule only; formal assessments (20+ questions) update mastery."
      />

      {rows === undefined ? (
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-lg" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing scheduled">Subtopics are scheduled for revision automatically after they are assessed.</EmptyState>
      ) : (
        <div className="space-y-6">
          <RevisionSection title="Due now" empty="Nothing is due right now." rows={due} settings={settings} />
          <RevisionSection title="Upcoming" empty="No upcoming revisions." rows={upcoming} settings={settings} />
        </div>
      )}

      <h2 className="mt-10 mb-2 text-sm font-medium">Learning plans</h2>
      {plans === undefined ? (
        <Skeleton className="h-32 w-full rounded-lg" />
      ) : plans.length === 0 ? (
        <EmptyState title="No learning plans yet">A learning plan is generated after a formal assessment is evaluated.</EmptyState>
      ) : (
        <div className="space-y-4">
          {plans.map(({ plan, subjectName }) => (
            <PlanCard key={plan.id} plan={plan} subjectName={subjectName} />
          ))}
        </div>
      )}
    </div>
  );
}

function RevisionSection({ title, empty, rows, settings }: { title: string; empty: string; rows: Row[]; settings: AppSettings }) {
  return (
    <section>
      <h2 className="mb-2 flex items-baseline gap-2 text-sm font-medium">
        {title}
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{rows.length}</span>
      </h2>
      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-4 text-center text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-card">
          <ul className="divide-y">
            {rows.map((r) => (
              <RevisionRow key={r.item.id} row={r} settings={settings} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function RevisionRow({ row, settings }: { row: Row; settings: AppSettings }) {
  const { item, subject, subtopic, topic } = row;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const last = item.history[item.history.length - 1];
  const interval = REVISION_INTERVALS_DAYS[Math.min(item.intervalIndex, REVISION_INTERVALS_DAYS.length - 1)];
  const name = subtopic?.name ?? "Unknown subtopic";

  const practice = async () => {
    if (!subject) return;
    setBusy(true);
    try {
      const id = await createAssessment({
        subjectName: subject.name,
        scope: undefined,
        focusTopics: [],
        experience: settings.defaultExperience,
        difficulty: "adaptive",
        questionCount: PRACTICE_QUESTIONS,
        typePreferences: [],
        language: settings.defaultLanguage,
        durationMinutes: null,
        mode: "practice",
        targetSubtopicIds: [item.subtopicId],
      });
      void runGeneration(id);
      router.push(`/assessments/${id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not create the practice session.");
      setBusy(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 px-4 py-3 md:flex-row md:items-center md:justify-between">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium">{name}</div>
        <div className="text-xs text-muted-foreground">
          {topic ? `${topic.name} · ` : ""}
          {subject ? (
            <Link href={`/knowledge/${subject.id}`} className="hover:underline">
              {subject.name}
            </Link>
          ) : (
            "Unknown subject"
          )}
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>
            Interval <span className="text-foreground tabular-nums">{interval} {interval === 1 ? "day" : "days"}</span>
          </span>
          <span>
            Due <span className="text-foreground">{relativeTime(item.dueAt)}</span>
          </span>
          <span>
            Last result <span className={cn("tabular-nums", last ? TONE_TEXT[toneForPct(last.pct)] : "")}>{last ? fmtPct(last.pct) : "—"}</span>
          </span>
          {item.history.length > 1 && (
            <span className="tabular-nums">
              History{" "}
              {item.history.slice(-6).map((h, i) => (
                <span key={`${h.assessmentId}-${h.at}`} title={`${new Date(h.at).toLocaleDateString()} · ${h.formal ? "formal" : "practice"}`}>
                  {i > 0 && " → "}
                  <span className={TONE_TEXT[toneForPct(h.pct)]}>{Math.round(h.pct)}</span>
                  {!h.formal && <span>p</span>}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>
      {subject && (
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void practice()} disabled={busy}>
            {busy ? "Creating…" : "Practice (informal)"}
          </Button>
          <Button size="sm" asChild>
            <Link href={`/assessments/new?mode=gap&subject=${encodeURIComponent(subject.name)}&targets=${item.subtopicId}`}>Formal retest</Link>
          </Button>
        </div>
      )}
    </li>
  );
}

function PlanCard({ plan, subjectName }: { plan: LearningPlan; subjectName: string | undefined }) {
  const done = plan.steps.filter((s) => s.studied).length;
  const toggle = (stepId: string, studied: boolean) => {
    void db.plans.update(plan.id, { steps: plan.steps.map((s) => (s.id === stepId ? { ...s, studied } : s)) });
  };
  return (
    <Panel
      title={subjectName ?? "Unknown subject"}
      description={`Created ${relativeTime(plan.createdAt)} · ${done}/${plan.steps.length} steps done`}
      actions={
        <Button size="sm" variant="ghost" asChild>
          <Link href={`/assessments/${plan.assessmentId}`}>View assessment</Link>
        </Button>
      }
    >
      {plan.steps.length === 0 ? (
        <p className="text-xs text-muted-foreground">This plan has no steps.</p>
      ) : (
        <ol className="space-y-2.5">
          {plan.steps.map((s) => (
            <li key={s.id} className="flex gap-3">
              <Checkbox id={`${plan.id}-${s.id}`} checked={s.studied} onCheckedChange={(v) => toggle(s.id, v === true)} className="mt-0.5" />
              <label htmlFor={`${plan.id}-${s.id}`} className="min-w-0 cursor-pointer">
                <span className={cn("text-sm", s.studied && "text-muted-foreground line-through")}>{s.title}</span>
                <span className="ml-2 rounded border px-1 py-px text-[10px] text-muted-foreground capitalize">{s.kind}</span>
                {s.detail && <span className="mt-0.5 block text-xs text-muted-foreground">{s.detail}</span>}
              </label>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
