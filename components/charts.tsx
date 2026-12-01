"use client";

import type { ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  Rectangle,
  ResponsiveContainer,
  Sector,
  Tooltip,
  XAxis,
  YAxis,
  type BarShapeProps,
  type PieSectorShapeProps,
  type TooltipContentProps,
} from "recharts";
import { cn } from "@/lib/utils";
import { DIFFICULTIES } from "@/lib/domain/constants";
import type { AssessmentResult, CalibrationReport, Outcome, ScoreBucket } from "@/lib/domain/types";
import { OUTCOME_META, ScoreBar, TONE_TEXT, fmtPct, toneForPct, type Tone } from "@/components/common";

// ---------------------------------------------------------------- shared styling

const TONE_VAR: Record<Tone, string> = {
  red: "var(--danger)",
  amber: "var(--warning)",
  green: "var(--success)",
  neutral: "var(--muted-foreground)",
  blue: "var(--primary)",
};
const toneVar = (pct: number | null | undefined) => TONE_VAR[toneForPct(pct)];
const SERIES_COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const TICK = { fill: "var(--muted-foreground)", fontSize: 11 };
const AXIS_LINE = { stroke: "var(--border)" };

function TooltipBox({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm">
      {title && <div className="mb-0.5 font-medium">{title}</div>}
      <div className="space-y-0.5 text-muted-foreground">{children}</div>
    </div>
  );
}

function ChartEmpty({ children = "No data yet." }: { children?: ReactNode }) {
  return <div className="flex h-24 items-center justify-center text-xs text-muted-foreground">{children}</div>;
}

const truncate = (s: string, n = 22) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------------------------------------------------------------- TopicBars

type BarRow = { key: string; label: string; pct: number; rawPct: number | null; total: number; attempted: number };

export function TopicBars({ data, onSelect }: { data: ScoreBucket[]; onSelect?: (key: string) => void }) {
  if (!data.length) return <ChartEmpty />;
  const rows: BarRow[] = data.map((b) => ({ key: b.key, label: b.label, pct: b.pct ?? 0, rawPct: b.pct, total: b.total, attempted: b.attempted }));
  const height = Math.max(120, rows.length * 30 + 30);
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 12, bottom: 4, left: 4 }} barCategoryGap={8}>
          <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(v: number) => `${v}%`} />
          <YAxis type="category" dataKey="label" width={130} tick={TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(v: string) => truncate(v)} />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.5 }}
            content={({ active, payload }: TooltipContentProps) => {
              const r = active ? (payload?.[0]?.payload as BarRow | undefined) : undefined;
              if (!r) return null;
              return (
                <TooltipBox title={r.label}>
                  <div>Score {fmtPct(r.rawPct)}</div>
                  <div>
                    {r.attempted} attempted of {r.total} question{r.total === 1 ? "" : "s"}
                  </div>
                </TooltipBox>
              );
            }}
          />
          <Bar
            dataKey="pct"
            maxBarSize={16}
            isAnimationActive={false}
            cursor={onSelect ? "pointer" : undefined}
            onClick={onSelect ? (d) => d.payload && onSelect((d.payload as BarRow).key) : undefined}
            shape={(p: BarShapeProps) => {
              const { key, ...rest } = p as BarShapeProps & { key?: React.Key };
              return <Rectangle key={key} {...rest} radius={[0, 4, 4, 0]} fill={toneVar((p.payload as BarRow).rawPct)} />;
            }}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

// ---------------------------------------------------------------- SkillRadar

export function SkillRadar({ data }: { data: ScoreBucket[] }) {
  const points = data.filter((b) => b.pct !== null);
  if (!points.length) return <ChartEmpty>No skill evidence in this assessment.</ChartEmpty>;
  if (points.length < 3) return <BucketList data={points} />;
  const rows = points.map((b) => ({ label: b.label, pct: b.pct as number, total: b.total }));
  return (
    <div className="h-64 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <RadarChart data={rows} outerRadius="70%" margin={{ top: 8, right: 24, bottom: 8, left: 24 }}>
          <PolarGrid stroke="var(--border)" />
          <PolarAngleAxis dataKey="label" tick={TICK} tickFormatter={(v: string) => truncate(v, 18)} />
          <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
          <Tooltip
            content={({ active, payload }: TooltipContentProps) => {
              const r = active ? (payload?.[0]?.payload as (typeof rows)[number] | undefined) : undefined;
              if (!r) return null;
              return (
                <TooltipBox title={r.label}>
                  <div>Score {fmtPct(r.pct)}</div>
                  <div>{r.total} data points</div>
                </TooltipBox>
              );
            }}
          />
          <Radar dataKey="pct" stroke="var(--chart-1)" strokeWidth={1.5} fill="var(--chart-1)" fillOpacity={0.15} isAnimationActive={false} dot={{ r: 2.5, fill: "var(--chart-1)", strokeWidth: 0 }} />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Compact label · bar · value list for small sets of buckets. */
export function BucketList({ data, onSelect }: { data: ScoreBucket[]; onSelect?: (key: string) => void }) {
  if (!data.length) return <ChartEmpty />;
  return (
    <ul className="space-y-2">
      {data.map((b) => {
        const inner = (
          <>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate">{b.label}</span>
              <span className="shrink-0 tabular text-muted-foreground">
                <span className={cn("font-medium", TONE_TEXT[toneForPct(b.pct)])}>{fmtPct(b.pct)}</span> · {b.total}
              </span>
            </div>
            <ScoreBar pct={b.pct} className="mt-1" />
          </>
        );
        return (
          <li key={b.key}>
            {onSelect ? (
              <button type="button" onClick={() => onSelect(b.key)} className="block w-full rounded text-left hover:bg-accent/40">
                {inner}
              </button>
            ) : (
              inner
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------- OutcomeDonut

const OUTCOME_ORDER: Outcome[] = ["correct", "partial", "incorrect", "skipped", "dont_know"];
const OUTCOME_COLOR: Record<Outcome, string> = {
  correct: "var(--success)",
  partial: "var(--warning)",
  incorrect: "var(--danger)",
  skipped: "var(--muted-foreground)",
  dont_know: "var(--chart-5)",
};

export function OutcomeDonut({ counts }: { counts: Record<Outcome, number> }) {
  const total = OUTCOME_ORDER.reduce((s, k) => s + (counts[k] ?? 0), 0);
  const rows = OUTCOME_ORDER.map((k) => ({ key: k, label: OUTCOME_META[k].label, value: counts[k] ?? 0, color: OUTCOME_COLOR[k] }));
  const nonZero = rows.filter((r) => r.value > 0);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row">
      <div className="relative size-40 shrink-0">
        {total > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Tooltip
                content={({ active, payload }: TooltipContentProps) => {
                  const r = active ? (payload?.[0]?.payload as (typeof rows)[number] | undefined) : undefined;
                  if (!r) return null;
                  return (
                    <TooltipBox title={r.label}>
                      {r.value} of {total} ({Math.round((r.value / total) * 100)}%)
                    </TooltipBox>
                  );
                }}
              />
              <Pie
                data={nonZero}
                dataKey="value"
                nameKey="label"
                innerRadius="68%"
                outerRadius="100%"
                paddingAngle={nonZero.length > 1 ? 1.5 : 0}
                stroke="var(--card)"
                strokeWidth={1}
                isAnimationActive={false}
                shape={(p: PieSectorShapeProps) => {
                  // Recharts includes `key` in shape props; React requires keys to be passed directly, not spread.
                  const { key, ...rest } = p as PieSectorShapeProps & { key?: React.Key };
                  return <Sector key={key} {...rest} fill={(p.payload as (typeof rows)[number]).color} />;
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        ) : (
          <div className="size-full rounded-full border-[14px] border-muted" />
        )}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold tabular">{total}</span>
          <span className="text-[11px] text-muted-foreground">questions</span>
        </div>
      </div>
      <ul className="w-full space-y-1.5 text-xs">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2">
            <span className="size-2 shrink-0 rounded-sm" style={{ background: r.color }} />
            <span className="flex-1">{r.label}</span>
            <span className="tabular font-medium">{r.value}</span>
            <span className="w-9 text-right tabular text-muted-foreground">{total ? `${Math.round((r.value / total) * 100)}%` : "—"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- CoverageHeatmap

export function CoverageHeatmap({ rows, onSelect }: { rows: AssessmentResult["heatmap"]; onSelect?: (topicId: string) => void }) {
  if (!rows.length) return <ChartEmpty />;
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[480px] gap-1 text-xs" style={{ gridTemplateColumns: `minmax(140px, 1.6fr) repeat(${DIFFICULTIES.length}, minmax(64px, 1fr))` }}>
        <div />
        {DIFFICULTIES.map((d) => (
          <div key={d} className="px-1 pb-1 text-center text-[11px] capitalize text-muted-foreground">
            {d}
          </div>
        ))}
        {rows.map((r) => (
          <HeatRow key={r.topicId} row={r} onSelect={onSelect} />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
        <LegendSwatch color="var(--danger)" label="≤40%" />
        <LegendSwatch color="var(--warning)" label="41–60%" />
        <LegendSwatch color="var(--success)" label=">60%" />
        <span>— not assessed · n = questions</span>
      </div>
    </div>
  );
}

function HeatRow({ row, onSelect }: { row: AssessmentResult["heatmap"][number]; onSelect?: (topicId: string) => void }) {
  return (
    <>
      {onSelect ? (
        <button type="button" onClick={() => onSelect(row.topicId)} className="truncate rounded px-1 py-2 text-left hover:bg-accent/50" title={row.topic}>
          {row.topic}
        </button>
      ) : (
        <div className="truncate px-1 py-2" title={row.topic}>
          {row.topic}
        </div>
      )}
      {DIFFICULTIES.map((d) => {
        const c = row.cells[d];
        if (!c || c.n === 0 || c.pct === null)
          return (
            <div key={d} className="flex items-center justify-center rounded border border-dashed text-muted-foreground/60" title={`${row.topic} · ${d}: not assessed`}>
              —
            </div>
          );
        // Opacity grows with the number of questions, so thinly-evidenced cells read lighter.
        const opacity = 0.18 + Math.min(1, c.n / 4) * 0.22;
        return (
          <div key={d} className="relative flex flex-col items-center justify-center overflow-hidden rounded py-1.5" title={`${row.topic} · ${d}: ${fmtPct(c.pct)} over ${c.n} question${c.n === 1 ? "" : "s"}`}>
            <span className="absolute inset-0" style={{ background: toneVar(c.pct), opacity }} />
            <span className="relative font-medium tabular">{fmtPct(c.pct)}</span>
            <span className="relative text-[10px] text-muted-foreground tabular">n={c.n}</span>
          </div>
        );
      })}
    </>
  );
}

function LegendSwatch({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="size-2.5 rounded-sm" style={{ background: color, opacity: 0.5 }} />
      {label}
    </span>
  );
}

// ---------------------------------------------------------------- ProgressLine

type Series = { key: string; label: string; points: { at: number; pct: number }[] };

const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const fmtDateLong = (t: number) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });

export function ProgressLine({ series, onSelect }: { series: Series[]; onSelect?: (key: string) => void }) {
  const nonEmpty = series.filter((s) => s.points.length);
  if (!nonEmpty.length) return <ChartEmpty>No completed results yet.</ChartEmpty>;
  const colorOf = new Map(series.map((s, i) => [s.key, SERIES_COLORS[i % SERIES_COLORS.length]]));
  const times = [...new Set(nonEmpty.flatMap((s) => s.points.map((p) => p.at)))].sort((a, b) => a - b);
  const rows = times.map((at) => {
    const row: Record<string, number> = { at };
    for (const s of nonEmpty) {
      const p = s.points.find((x) => x.at === at);
      if (p) row[s.key] = p.pct;
    }
    return row;
  });
  const single = times.length === 1;
  const domain: [number, number] = single ? [times[0] - 86_400_000, times[0] + 86_400_000] : [times[0], times[times.length - 1]];
  return (
    <div>
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={rows}
            margin={{ top: 8, right: 12, bottom: 4, left: -12 }}
            onClick={onSelect && nonEmpty.length === 1 ? () => onSelect(nonEmpty[0].key) : undefined}
            style={onSelect && nonEmpty.length === 1 ? { cursor: "pointer" } : undefined}
          >
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
            <XAxis dataKey="at" type="number" scale="time" domain={domain} tick={TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={fmtDate} minTickGap={24} />
            <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={TICK} axisLine={false} tickLine={false} tickFormatter={(v: number) => `${v}%`} />
            <Tooltip
              cursor={{ stroke: "var(--border)" }}
              content={({ active, payload, label }: TooltipContentProps) => {
                if (!active || !payload?.length) return null;
                return (
                  <TooltipBox title={typeof label === "number" ? fmtDateLong(label) : undefined}>
                    {payload.map((p) => {
                      const s = nonEmpty.find((x) => x.key === p.dataKey);
                      return (
                        <div key={String(p.dataKey)} className="flex items-center gap-1.5">
                          <span className="size-2 rounded-sm" style={{ background: colorOf.get(String(p.dataKey)) }} />
                          <span className="text-foreground">{s?.label ?? String(p.dataKey)}</span>
                          <span className="ml-auto pl-3 tabular">{fmtPct(typeof p.value === "number" ? p.value : null)}</span>
                        </div>
                      );
                    })}
                  </TooltipBox>
                );
              }}
            />
            {nonEmpty.map((s) => (
              <Line
                key={s.key}
                dataKey={s.key}
                name={s.label}
                type="monotone"
                stroke={colorOf.get(s.key)}
                strokeWidth={1.75}
                dot={{ r: 2.5, fill: colorOf.get(s.key), strokeWidth: 0 }}
                activeDot={{ r: 4, strokeWidth: 0 }}
                connectNulls
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      {series.length >= 2 && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {series.map((s) => {
            const swatch = <span className="size-2 shrink-0 rounded-sm" style={{ background: colorOf.get(s.key) }} />;
            return onSelect ? (
              <button key={s.key} type="button" onClick={() => onSelect(s.key)} className="inline-flex items-center gap-1.5 rounded px-1 text-muted-foreground hover:bg-accent hover:text-foreground">
                {swatch}
                {s.label}
              </button>
            ) : (
              <span key={s.key} className="inline-flex items-center gap-1.5 px-1 text-muted-foreground">
                {swatch}
                {s.label}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- CalibrationMatrix

export function CalibrationMatrix({ report }: { report: CalibrationReport }) {
  const m = report.matrix;
  const rated = m.highCorrect + m.highIncorrect + m.lowCorrect + m.lowIncorrect;
  const cell = (n: number, label: string, tone: Tone, help: string) => (
    <div className="rounded-md border p-3">
      <div className={cn("text-xl font-semibold tabular", n > 0 ? TONE_TEXT[tone] : "text-muted-foreground")}>{n}</div>
      <div className="mt-0.5 text-xs font-medium">{label}</div>
      <div className="mt-0.5 text-[11px] text-muted-foreground">{help}</div>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <div className="grid min-w-[360px] grid-cols-[88px_1fr_1fr] gap-2 text-xs">
          <div />
          <div className="text-center text-[11px] text-muted-foreground">Correct (≥60%)</div>
          <div className="text-center text-[11px] text-muted-foreground">Incorrect (&lt;60%)</div>
          <div className="flex items-center text-[11px] text-muted-foreground">High confidence</div>
          {cell(m.highCorrect, "Demonstrated knowledge", "green", "Confident and right")}
          {cell(m.highIncorrect, "Misconception / overconfidence", "red", "Confident but wrong")}
          <div className="flex items-center text-[11px] text-muted-foreground">Low confidence</div>
          {cell(m.lowCorrect, "Underconfident", "amber", "Unsure but right")}
          {cell(m.lowIncorrect, "Knowledge gap", "neutral", "Unsure and wrong")}
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Answered “don&apos;t know”</dt>
          <dd className="tabular font-medium">{report.dontKnow}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Answered without a confidence rating</dt>
          <dd className="tabular font-medium">{report.noConfidence}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Rated answers</dt>
          <dd className="tabular font-medium">{rated}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-muted-foreground">Brier score</dt>
          <dd className="tabular font-medium">{report.brier === null ? "—" : report.brier.toFixed(3)}</dd>
        </div>
      </dl>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        High confidence = “Confident” or “Very confident”. The Brier score is the mean squared difference between the probability implied by your confidence rating and the score you
        actually earned: 0 is perfectly calibrated, 0.25 is what constant 50% guessing gives, higher means confidence and results disagree.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------- SubjectMasteryBars

type SubjectRow = { id: string; name: string; overall: number | null; provisional: number | null; coveragePct: number };

const HATCH = "repeating-linear-gradient(135deg, color-mix(in oklch, var(--muted-foreground) 35%, transparent) 0 3px, transparent 3px 6px)";

export function SubjectMasteryBars({ data, onSelect }: { data: SubjectRow[]; onSelect?: (id: string) => void }) {
  if (!data.length) return <ChartEmpty>No subjects assessed yet.</ChartEmpty>;
  return (
    <ul className="space-y-3">
      {data.map((s) => {
        const reliable = s.overall !== null;
        const value = reliable ? s.overall : s.provisional;
        const inner = (
          <>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="truncate font-medium">{s.name}</span>
              <span className="shrink-0 tabular text-muted-foreground">
                {reliable ? (
                  <span className={cn("font-medium", TONE_TEXT[toneForPct(s.overall)])}>{fmtPct(s.overall)}</span>
                ) : (
                  <span>{value !== null ? `Provisional ${fmtPct(value)} · ` : ""}insufficient coverage</span>
                )}
                <span> · {Math.round(s.coveragePct)}% covered</span>
              </span>
            </div>
            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-muted">
              {value !== null && (
                <div
                  className="h-full rounded-r"
                  style={reliable ? { width: `${clampPct(value)}%`, background: toneVar(value) } : { width: `${clampPct(value)}%`, backgroundImage: HATCH }}
                />
              )}
            </div>
          </>
        );
        return (
          <li key={s.id}>
            {onSelect ? (
              <button type="button" onClick={() => onSelect(s.id)} className="-mx-1 block w-[calc(100%+0.5rem)] rounded px-1 py-0.5 text-left hover:bg-accent/40">
                {inner}
              </button>
            ) : (
              inner
            )}
          </li>
        );
      })}
    </ul>
  );
}

const clampPct = (n: number) => Math.max(0, Math.min(100, n));
