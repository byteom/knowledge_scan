"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

export type HistorySeries = { id: string; name: string; points: { at: number; pct: number }[]; /** Stable palette slot (defaults to position). */ colorIndex?: number };

const COLORS = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)", "var(--chart-4)", "var(--chart-5)"];
const fmtDate = (t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });

type TooltipEntry = { dataKey?: string | number; value?: number | string; color?: string; name?: string | number };

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: readonly TooltipEntry[]; label?: number | string }) {
  if (!active || !payload?.length) return null;
  const rows = payload.filter((p) => typeof p.value === "number");
  if (!rows.length) return null;
  return (
    <div className="rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-sm">
      <div className="mb-1 text-muted-foreground">{typeof label === "number" ? new Date(label).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : label}</div>
      {rows.map((p) => (
        <div key={String(p.dataKey)} className="flex items-center gap-2">
          <span className="inline-block size-2 rounded-full" style={{ background: p.color }} />
          <span className="truncate">{p.name}</span>
          <span className="ml-auto pl-3 font-medium tabular-nums">{Math.round(p.value as number)}%</span>
        </div>
      ))}
    </div>
  );
}

/** Overall score of completed formal assessments over time, one line per subject. */
export function HistoryChart({ series, height = 240 }: { series: HistorySeries[]; height?: number }) {
  // One row per result; other subjects are null on that row and lines connect across the gaps.
  const rows = series
    .flatMap((s) => s.points.map((p) => ({ at: p.at, [s.id]: p.pct }) as Record<string, number>))
    .sort((a, b) => a.at - b.at);

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="at"
            type="number"
            scale="time"
            domain={["dataMin", "dataMax"]}
            tickFormatter={fmtDate}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={24}
            padding={{ left: 12, right: 12 }}
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(v: number) => `${v}%`}
            tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
          />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: "var(--border)" }} />
          {series.length >= 2 && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: "var(--muted-foreground)" }} />}
          {series.map((s, i) => {
            const color = COLORS[(s.colorIndex ?? i) % COLORS.length];
            return (
            <Line
              key={s.id}
              dataKey={s.id}
              name={s.name}
              type="linear"
              stroke={color}
              strokeWidth={2}
              dot={{ r: 4, strokeWidth: 0, fill: color }}
              activeDot={{ r: 5, strokeWidth: 0 }}
              connectNulls
              isAnimationActive={false}
            />
            );
          })}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
