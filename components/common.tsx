"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { EvidenceLevel, Outcome } from "@/lib/domain/types";
import type { SubtopicMastery } from "@/lib/domain/mastery";

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Panel({ title, description, actions, children, className }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border bg-card", className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 border-b px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-medium">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions}
        </header>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, tone, href }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; href?: string }) {
  const body = (
    <div className={cn("rounded-lg border bg-card px-4 py-3", href && "transition-colors hover:bg-accent/50")}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("mt-1 text-2xl font-semibold tabular", tone && TONE_TEXT[tone])}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-12 text-center">
      <p className="text-sm font-medium">{title}</p>
      {children && <p className="mt-1 max-w-md text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export type Tone = "red" | "amber" | "green" | "neutral" | "blue";
export const TONE_TEXT: Record<Tone, string> = {
  red: "text-danger",
  amber: "text-warning",
  green: "text-success",
  neutral: "text-muted-foreground",
  blue: "text-primary",
};
export const TONE_BG: Record<Tone, string> = {
  red: "bg-danger",
  amber: "bg-warning",
  green: "bg-success",
  neutral: "bg-muted-foreground/40",
  blue: "bg-primary",
};

export const toneForPct = (p: number | null | undefined): Tone => (p === null || p === undefined ? "neutral" : p > 60 ? "green" : p > 40 ? "amber" : "red");
export const fmtPct = (p: number | null | undefined) => (p === null || p === undefined ? "—" : `${Math.round(p)}%`);

export function ScoreBar({ pct, className, tone }: { pct: number | null; className?: string; tone?: Tone }) {
  const t = tone ?? toneForPct(pct);
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-muted", className)}>
      <div className={cn("h-full rounded-full", TONE_BG[t])} style={{ width: `${Math.max(0, Math.min(100, pct ?? 0))}%` }} />
    </div>
  );
}

const EVIDENCE_COPY: Record<EvidenceLevel, { label: string; help: string }> = {
  none: { label: "Not assessed", help: "No answered questions yet." },
  insufficient: { label: "Insufficient evidence", help: "Too few or too narrow questions to classify (needs ≥3 questions incl. a non-MCQ, across difficulties or types)." },
  limited: { label: "Limited evidence", help: "Enough to classify tentatively; more varied questions would increase confidence." },
  moderate: { label: "Moderate evidence", help: "Several questions across difficulties with practical evidence." },
  strong: { label: "Strong evidence", help: "Many questions across ≥2 assessments, 3+ difficulty levels and practical types." },
};

export function EvidenceBadge({ level }: { level: EvidenceLevel }) {
  const c = EVIDENCE_COPY[level];
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex cursor-help items-center gap-1 text-xs text-muted-foreground">
          <span className={cn("inline-block size-1.5 rounded-full", { none: "bg-muted-foreground/30", insufficient: "bg-muted-foreground/50", limited: "bg-warning", moderate: "bg-primary", strong: "bg-success" }[level])} />
          {c.label}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">{c.help}</TooltipContent>
    </Tooltip>
  );
}

export function MasteryLabel({ m }: { m: SubtopicMastery | undefined }) {
  if (!m || m.estimate === null) return <span className="text-xs text-muted-foreground">Not assessed</span>;
  if (!m.classification)
    return (
      <span className="text-xs text-muted-foreground">
        Provisional {fmtPct(m.estimate)} · <EvidenceBadge level={m.level} />
      </span>
    );
  return (
    <span className={cn("text-xs font-medium", TONE_TEXT[m.tone as Tone])}>
      {m.classification}
      {m.capped && <span className="font-normal text-muted-foreground"> (mastery needs more evidence)</span>}
    </span>
  );
}

export const OUTCOME_META: Record<Outcome, { label: string; tone: Tone }> = {
  correct: { label: "Correct", tone: "green" },
  partial: { label: "Partially correct", tone: "amber" },
  incorrect: { label: "Incorrect", tone: "red" },
  skipped: { label: "Skipped", tone: "neutral" },
  dont_know: { label: "Don't know", tone: "neutral" },
};

export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  const m = OUTCOME_META[outcome];
  return (
    <Badge variant="outline" className={cn("font-normal", TONE_TEXT[m.tone])}>
      {m.label}
    </Badge>
  );
}

export function relativeTime(t: number | null | undefined) {
  if (!t) return "—";
  const diff = Date.now() - t;
  const abs = Math.abs(diff);
  const units: [number, string][] = [
    [86_400_000 * 30, "mo"],
    [86_400_000, "d"],
    [3_600_000, "h"],
    [60_000, "m"],
  ];
  for (const [ms, u] of units) if (abs >= ms) return diff >= 0 ? `${Math.floor(abs / ms)}${u} ago` : `in ${Math.ceil(abs / ms)}${u}`;
  return diff >= 0 ? "just now" : "now";
}

export function formatDuration(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
