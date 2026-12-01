"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { PageHeader, Panel } from "@/components/common";
import { exportBackup, importBackup } from "@/lib/client/report";
import { db, getSettings, requestPersistence } from "@/lib/db";
import { DEFAULT_MASTERY_THRESHOLDS, EXPERIENCE_LEVELS, LANGUAGES, type MasteryThreshold, type QuestionLanguage } from "@/lib/domain/constants";
import type { AppSettings, TaskModelSetting } from "@/lib/domain/types";
import { cn } from "@/lib/utils";
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from "@/lib/ai/providers";
import { ProvidersPanel, type ProviderStatus } from "./providers-panel";

type TaskKey = keyof AppSettings["models"];
const SERVER_DEFAULT = "__server_default__";
const TASKS: { key: TaskKey; label: string }[] = [
  { key: "map", label: "Knowledge mapping" },
  { key: "generate", label: "Question generation" },
  { key: "validate", label: "Question validation" },
  { key: "evaluate", label: "Answer evaluation" },
  { key: "analyze", label: "Assessment analysis" },
  { key: "plan", label: "Learning plans" },
];
const TASK_LABEL: Record<string, string> = Object.fromEntries(TASKS.map((t) => [t.key, t.label]));
const EFFORTS = ["low", "medium", "high"] as const;
const CONCURRENCY = [1, 2, 3, 4, 5, 6];
const TONES: MasteryThreshold["tone"][] = ["red", "amber", "green"];
const TONE_NAME: Record<MasteryThreshold["tone"], string> = { red: "Weak (red)", amber: "Partial (amber)", green: "Strong (green)" };

type Status = { defaultProvider: ProviderId; configured: boolean; generationModel: string; evaluationModel: string; providers: ProviderStatus[] };
type LiveModels = Partial<Record<ProviderId, string[]>>;

function useServerStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/status")
      .then((r) => (r.ok ? (r.json() as Promise<Status>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((s) => !cancelled && setStatus(s))
      .catch((e: unknown) => !cancelled && setError(e instanceof Error ? e.message : "Request failed"));
    return () => {
      cancelled = true;
    };
  }, []);
  return { status, error };
}

export function SettingsView() {
  const stored = useLiveQuery(() => getSettings(), []);
  const { status, error } = useServerStatus();
  const [liveModels, setLiveModels] = useState<LiveModels>({});

  return (
    <div>
      <PageHeader title="Settings" description="Preferences are stored in this browser together with your assessment data." />
      <div className="space-y-6">
        {stored !== undefined && status && (
          <ProvidersPanel settings={stored} providers={status.providers} serverDefault={status.defaultProvider} onModels={(p, m) => setLiveModels((x) => ({ ...x, [p]: m }))} />
        )}
        {stored === undefined ? (
          <Skeleton className="h-96 w-full rounded-lg" />
        ) : (
          <SettingsForm key={stored.updatedAt} initial={stored} providers={status?.providers ?? []} serverDefault={status?.defaultProvider} liveModels={liveModels} />
        )}
        <div className="grid gap-6 lg:grid-cols-2">
          <ServerPanel status={status} error={error} />
          <StoragePanel />
        </div>
        <BackupPanel />
        <UsagePanel />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- preferences form

function validateThresholds(ts: MasteryThreshold[]): string | null {
  if (!ts.length) return "Add at least one classification band.";
  if (ts.some((t) => !t.label.trim())) return "Every band needs a label.";
  if (ts.some((t) => !Number.isFinite(t.max) || t.max <= 0 || t.max > 100)) return "Upper bounds must be between 1 and 100.";
  for (let i = 1; i < ts.length; i++) if (ts[i].max <= ts[i - 1].max) return "Upper bounds must be strictly ascending.";
  if (ts[ts.length - 1].max !== 100) return "The last band must end at 100.";
  return null;
}

function SettingsForm({
  initial,
  providers,
  serverDefault,
  liveModels,
}: {
  initial: AppSettings;
  providers: ProviderStatus[];
  serverDefault?: ProviderId;
  liveModels: LiveModels;
}) {
  const [draft, setDraft] = useState<AppSettings>(initial);
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(initial), [draft, initial]);
  const thresholdError = validateThresholds(draft.masteryThresholds);
  const tokenError = Object.values(draft.models).some((m) => m.maxTokens !== null && (!Number.isInteger(m.maxTokens) || m.maxTokens < 1))
    ? "Max tokens must be a positive whole number, or empty for the default."
    : null;
  const passError = !(draft.secondPassThreshold >= 0.1 && draft.secondPassThreshold <= 0.9) ? "Second-pass threshold must be between 0.1 and 0.9." : null;
  const error = thresholdError ?? tokenError ?? passError;

  const set = <K extends keyof AppSettings>(k: K, v: AppSettings[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const setModel = (task: TaskKey, patch: Partial<TaskModelSetting>) => setDraft((d) => ({ ...d, models: { ...d.models, [task]: { ...d.models[task], ...patch } } }));
  const setBand = (i: number, patch: Partial<MasteryThreshold>) =>
    setDraft((d) => ({ ...d, masteryThresholds: d.masteryThresholds.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));

  const save = async () => {
    if (error) return;
    setSaving(true);
    try {
      // Keys and the default provider are saved by the providers panel; never overwrite them from this draft.
      const latest = await getSettings();
      await db.settings.put({ ...draft, providerKeys: latest.providerKeys, defaultProvider: latest.defaultProvider, masteryThresholds: draft.masteryThresholds.map((t) => ({ ...t, label: t.label.trim() })), updatedAt: Date.now() });
      toast.success("Settings saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save settings");
      setSaving(false);
    }
  };

  return (
    <>
      <Panel title="AI models per task" description="Leave provider and model on Default to use the default provider and its default model. Faster, smaller models make generation much quicker.">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="text-left">
                <th className="pb-2 font-normal">Task</th>
                <th className="pb-2 font-normal">Provider</th>
                <th className="pb-2 font-normal">Model</th>
                <th className="pb-2 font-normal">Reasoning effort</th>
                <th className="pb-2 font-normal">Max tokens</th>
              </tr>
            </thead>
            <tbody>
              {TASKS.map(({ key, label }) => {
                const m = draft.models[key];
                const eff = (m.provider || draft.defaultProvider || serverDefault || "sarvam") as ProviderId;
                const info = providers.find((p) => p.id === eff);
                const suggestions = [...new Set([...(info?.suggestedModels ?? PROVIDERS[eff].suggestedModels), ...(liveModels[eff] ?? [])])];
                const listId = `models-${key}`;
                return (
                  <tr key={key}>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{label}</td>
                    <td className="py-1.5 pr-3">
                      <Select
                        value={m.provider || SERVER_DEFAULT}
                        onValueChange={(v) => setModel(key, { provider: v === SERVER_DEFAULT ? "" : (v as ProviderId), model: "" })}
                      >
                        <SelectTrigger size="sm" className="w-36" aria-label={`${label} provider`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={SERVER_DEFAULT}>Default</SelectItem>
                          {PROVIDER_IDS.map((id) => (
                            <SelectItem key={id} value={id}>
                              {PROVIDERS[id].label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="py-1.5 pr-3">
                      <Input
                        list={listId}
                        value={m.model}
                        onChange={(e) => setModel(key, { model: e.target.value.trim() })}
                        placeholder={`Default (${info?.defaultModel ?? PROVIDERS[eff].defaultModel})`}
                        className="h-7 w-56 font-mono text-xs"
                        aria-label={`${label} model`}
                        spellCheck={false}
                      />
                      <datalist id={listId}>
                        {suggestions.map((id) => (
                          <option key={id} value={id} />
                        ))}
                      </datalist>
                    </td>
                    <td className="py-1.5 pr-3">
                      <Select value={m.reasoningEffort} onValueChange={(v) => setModel(key, { reasoningEffort: v as TaskModelSetting["reasoningEffort"] })}>
                        <SelectTrigger size="sm" className="w-28 capitalize" aria-label={`${label} reasoning effort`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {EFFORTS.map((e) => (
                            <SelectItem key={e} value={e} className="capitalize">
                              {e}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </td>
                    <td className="py-1.5">
                      <Input
                        type="number"
                        min={1}
                        step={1}
                        inputMode="numeric"
                        placeholder="Default"
                        value={m.maxTokens ?? ""}
                        onChange={(e) => setModel(key, { maxTokens: e.target.value === "" ? null : Number(e.target.value) })}
                        className="h-7 w-28"
                        aria-label={`${label} max tokens`}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Processing" description="How many AI requests run in parallel and how answers are checked.">
        <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <Row label="Generation concurrency" hint="Parallel question-generation batches.">
            <NumberSelect value={draft.generationConcurrency} onChange={(v) => set("generationConcurrency", v)} label="Generation concurrency" />
          </Row>
          <Row label="Evaluation concurrency" hint="Parallel answer evaluations.">
            <NumberSelect value={draft.evaluationConcurrency} onChange={(v) => set("evaluationConcurrency", v)} label="Evaluation concurrency" />
          </Row>
          <Row label="Validate generated questions" hint="Run a separate check on every generated question before it is accepted.">
            <Switch checked={draft.validateQuestions} onCheckedChange={(v) => set("validateQuestions", v)} aria-label="Validate generated questions" />
          </Row>
          <Row label="Second-pass uncertainty threshold" hint="Evaluations more uncertain than this get a second independent pass (0.1–0.9).">
            <Input
              type="number"
              min={0.1}
              max={0.9}
              step={0.05}
              value={draft.secondPassThreshold}
              onChange={(e) => set("secondPassThreshold", Number(e.target.value))}
              className="h-7 w-24"
              aria-label="Second-pass uncertainty threshold"
              aria-invalid={!!passError}
            />
          </Row>
        </div>
      </Panel>

      <Panel
        title="Mastery classification"
        description="Bands that turn an estimate into a label. These are application heuristics, not validated measurements."
        actions={
          <Button size="sm" variant="ghost" onClick={() => set("masteryThresholds", DEFAULT_MASTERY_THRESHOLDS.map((t) => ({ ...t })))}>
            Reset to defaults
          </Button>
        }
      >
        <div className="space-y-2">
          <div className="hidden grid-cols-[minmax(0,1fr)_96px_160px_32px] gap-2 text-xs text-muted-foreground sm:grid">
            <span>Label</span>
            <span>Up to (%)</span>
            <span>Tone</span>
            <span />
          </div>
          {draft.masteryThresholds.map((t, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_80px_32px] gap-2 sm:grid-cols-[minmax(0,1fr)_96px_160px_32px]">
              <Input value={t.label} onChange={(e) => setBand(i, { label: e.target.value })} className="h-8" aria-label={`Band ${i + 1} label`} />
              <Input type="number" min={1} max={100} value={t.max} onChange={(e) => setBand(i, { max: Number(e.target.value) })} className="h-8" aria-label={`Band ${i + 1} upper bound`} />
              <Select value={t.tone} onValueChange={(v) => setBand(i, { tone: v as MasteryThreshold["tone"] })}>
                <SelectTrigger size="sm" className="col-span-2 row-start-2 w-full sm:col-span-1 sm:row-start-auto" aria-label={`Band ${i + 1} tone`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {TONES.map((tone) => (
                    <SelectItem key={tone} value={tone}>
                      {TONE_NAME[tone]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove band ${i + 1}`}
                disabled={draft.masteryThresholds.length <= 2}
                onClick={() => set("masteryThresholds", draft.masteryThresholds.filter((_, j) => j !== i))}
                className="text-muted-foreground"
              >
                ×
              </Button>
            </div>
          ))}
          <Button
            size="sm"
            variant="outline"
            onClick={() => set("masteryThresholds", [...draft.masteryThresholds, { label: "", max: 100, tone: "green" }])}
            disabled={draft.masteryThresholds.length >= 10}
          >
            Add band
          </Button>
          {thresholdError && <p className="text-xs text-danger">{thresholdError}</p>}
          <p className="text-xs text-muted-foreground">The top band is only awarded with evidence from at least two assessments and a correct hard practical question.</p>
        </div>
      </Panel>

      <Panel title="Defaults">
        <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <Row label="Question language">
            <Select value={draft.defaultLanguage} onValueChange={(v) => set("defaultLanguage", v as QuestionLanguage)}>
              <SelectTrigger size="sm" className="w-40" aria-label="Question language">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LANGUAGES.map((l) => (
                  <SelectItem key={l} value={l}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label="Experience level">
            <Select value={draft.defaultExperience} onValueChange={(v) => set("defaultExperience", v)}>
              <SelectTrigger size="sm" className="w-40" aria-label="Experience level">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(EXPERIENCE_LEVELS as readonly string[]).includes(draft.defaultExperience) ? null : <SelectItem value={draft.defaultExperience}>{draft.defaultExperience}</SelectItem>}
                {EXPERIENCE_LEVELS.map((l) => (
                  <SelectItem key={l} value={l}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label="Download report automatically" hint="Save an HTML report when an assessment finishes evaluating.">
            <Switch checked={draft.autoDownloadReport} onCheckedChange={(v) => set("autoDownloadReport", v)} aria-label="Download report automatically" />
          </Row>
        </div>
      </Panel>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-3 border-t bg-background/95 px-4 py-3 sm:mx-0 sm:rounded-lg sm:border">
        {error ? <span className="mr-auto text-xs text-danger">{error}</span> : dirty ? <span className="mr-auto text-xs text-muted-foreground">Unsaved changes</span> : null}
        <Button size="sm" variant="ghost" disabled={!dirty || saving} onClick={() => setDraft(initial)}>
          Discard
        </Button>
        <Button size="sm" disabled={!dirty || !!error || saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <Label className="text-sm font-normal">{label}</Label>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function NumberSelect({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger size="sm" className="w-20" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {CONCURRENCY.map((n) => (
          <SelectItem key={n} value={String(n)}>
            {n}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// ---------------------------------------------------------------- server & storage

function KV({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  );
}

function ServerPanel({ status, error }: { status: Status | null; error: string | null }) {
  return (
    <Panel title="Server status" description="Server-side keys (env vars) stay on the server and are never sent to the browser. Your own keys, if saved above, take precedence.">
      {error ? (
        <p className="text-sm text-danger">Could not reach the server: {error}</p>
      ) : !status ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <dl className="divide-y">
          {status.providers.map((p) => (
            <KV key={p.id} k={`${p.label} server key`}>
              <span className={p.serverKey ? "text-success" : "text-muted-foreground"}>{p.serverKey ? "Configured" : "Not set"}</span>
            </KV>
          ))}
          <KV k="Server default provider">
            <span className="text-xs">{PROVIDERS[status.defaultProvider]?.label ?? status.defaultProvider}</span>
          </KV>
          <KV k="Default generation model">
            <span className="font-mono text-xs">{status.generationModel}</span>
          </KV>
          <KV k="Default evaluation model">
            <span className="font-mono text-xs">{status.evaluationModel}</span>
          </KV>
        </dl>
      )}
    </Panel>
  );
}

const fmtBytes = (b: number | undefined) => {
  if (b === undefined) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = b;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 1 : 0)} ${units[i]}`;
};

function StoragePanel() {
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [estimate, setEstimate] = useState<StorageEstimate | null>(null);
  const [supported, setSupported] = useState(true);
  const [requesting, setRequesting] = useState(false);

  const refresh = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.storage) {
      setSupported(false);
      return;
    }
    navigator.storage
      .persisted?.()
      .then(setPersisted)
      .catch(() => setPersisted(null));
    navigator.storage
      .estimate?.()
      .then(setEstimate)
      .catch(() => setEstimate(null));
  }, []);

  useEffect(() => {
    // Defer to a microtask so state updates happen outside the effect body.
    void Promise.resolve().then(refresh);
  }, [refresh]);

  const request = async () => {
    setRequesting(true);
    try {
      const granted = await requestPersistence();
      toast[granted ? "success" : "info"](granted ? "Persistent storage granted" : "The browser declined persistent storage for now");
    } finally {
      setRequesting(false);
      refresh();
    }
  };

  return (
    <Panel title="Storage" description="All data stays in this browser's IndexedDB and is never deleted by the app.">
      {!supported ? (
        <p className="text-sm text-muted-foreground">This browser does not expose the Storage API.</p>
      ) : (
        <>
          <dl className="divide-y">
            <KV k="Persistent storage">
              {persisted === null ? "—" : <span className={persisted ? "text-success" : "text-warning"}>{persisted ? "Granted" : "Not granted"}</span>}
            </KV>
            <KV k="Used">{fmtBytes(estimate?.usage)}</KV>
            <KV k="Available quota">{fmtBytes(estimate?.quota)}</KV>
          </dl>
          {persisted === false && (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button size="sm" variant="outline" onClick={() => void request()} disabled={requesting}>
                Request persistent storage
              </Button>
              <span className="text-xs text-muted-foreground">Without it the browser may evict data under storage pressure.</span>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- backup

function BackupPanel() {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"export" | "import" | null>(null);

  const onExport = async () => {
    setBusy("export");
    try {
      await exportBackup();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Export failed");
    } finally {
      setBusy(null);
    }
  };

  const onImport = async (file: File | undefined) => {
    if (!file) return;
    setBusy("import");
    try {
      const n = await importBackup(file);
      toast.success(`Imported ${n.toLocaleString()} records`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <Panel title="Backup" description="Export everything to a JSON file, or merge a backup into this browser. Importing never deletes existing records.">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => void onExport()} disabled={busy !== null}>
          {busy === "export" ? "Exporting…" : "Export all data"}
        </Button>
        <Button size="sm" variant="outline" onClick={() => input.current?.click()} disabled={busy !== null}>
          {busy === "import" ? "Importing…" : "Import backup"}
        </Button>
        <input ref={input} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void onImport(e.target.files?.[0])} />
      </div>
    </Panel>
  );
}

// ---------------------------------------------------------------- usage

type UsageRow = { task: string; provider: string; model: string; calls: number; prompt: number; completion: number; reasoning: number; inr: number; usd: number; failures: number };

const fmtInr = (v: number) => `₹${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;
const fmtUsd = (v: number) => `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: v < 1 ? 4 : 2 })}`;
const fmtInt = (v: number) => v.toLocaleString();
/** Sarvam cost is computed in ₹ from its price list; OpenRouter reports $; Groq reports no cost. */
const fmtCost = (r: { inr: number; usd: number; provider?: string }) =>
  [r.inr ? fmtInr(r.inr) : "", r.usd ? fmtUsd(r.usd) : ""].filter(Boolean).join(" + ") || (r.provider === "groq" ? "not reported" : fmtInr(0));

function UsagePanel() {
  const rows = useLiveQuery(async () => {
    const logs = await db.aiUsage.toArray();
    const map = new Map<string, UsageRow>();
    for (const l of logs) {
      const provider = l.provider ?? "sarvam"; // rows logged before multi-provider support were Sarvam
      const key = `${l.task}|${provider}|${l.model}`;
      const r = map.get(key) ?? { task: l.task, provider, model: l.model, calls: 0, prompt: 0, completion: 0, reasoning: 0, inr: 0, usd: 0, failures: 0 };
      r.calls += l.calls || 1;
      r.prompt += l.promptTokens || 0;
      r.completion += l.completionTokens || 0;
      r.reasoning += l.reasoningTokens || 0;
      r.inr += l.costInr || 0;
      r.usd += l.costUsd || 0;
      if (!l.ok) r.failures += 1;
      map.set(key, r);
    }
    const order = TASKS.map((t) => t.key as string);
    return [...map.values()].sort((a, b) => {
      const ia = order.indexOf(a.task);
      const ib = order.indexOf(b.task);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.model.localeCompare(b.model);
    });
  }, []);

  const total = rows?.reduce(
    (t, r) => ({ ...t, calls: t.calls + r.calls, prompt: t.prompt + r.prompt, completion: t.completion + r.completion, reasoning: t.reasoning + r.reasoning, inr: t.inr + r.inr, usd: t.usd + r.usd, failures: t.failures + r.failures }),
    { task: "", provider: "", model: "", calls: 0, prompt: 0, completion: 0, reasoning: 0, inr: 0, usd: 0, failures: 0 },
  );

  return (
    <Panel title="AI usage & cost" description="Recorded locally for every AI request made from this browser.">
      {rows === undefined ? (
        <Skeleton className="h-32 w-full" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No AI requests recorded yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 text-left font-normal">Task</th>
                <th className="py-2 pr-3 text-left font-normal">Provider</th>
                <th className="py-2 pr-3 text-left font-normal">Model</th>
                <th className="py-2 pr-3 text-right font-normal">Calls</th>
                <th className="py-2 pr-3 text-right font-normal">Prompt tokens</th>
                <th className="py-2 pr-3 text-right font-normal">Completion tokens</th>
                <th className="py-2 pr-3 text-right font-normal">Reasoning tokens</th>
                <th className="py-2 pr-3 text-right font-normal">Cost</th>
                <th className="py-2 text-right font-normal">Failures</th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {rows.map((r) => (
                <tr key={`${r.task}|${r.provider}|${r.model}`}>
                  <td className="py-2 pr-3">{TASK_LABEL[r.task] ?? r.task}</td>
                  <td className="py-2 pr-3">{PROVIDERS[r.provider as ProviderId]?.label ?? r.provider}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{r.model}</td>
                  <td className="py-2 pr-3 text-right">{fmtInt(r.calls)}</td>
                  <td className="py-2 pr-3 text-right">{fmtInt(r.prompt)}</td>
                  <td className="py-2 pr-3 text-right">{fmtInt(r.completion)}</td>
                  <td className="py-2 pr-3 text-right">{fmtInt(r.reasoning)}</td>
                  <td className="py-2 pr-3 text-right">{fmtCost(r)}</td>
                  <td className={cn("py-2 text-right", r.failures ? "text-danger" : "text-muted-foreground")}>{fmtInt(r.failures)}</td>
                </tr>
              ))}
            </tbody>
            {total && (
              <tfoot className="border-t font-medium tabular-nums">
                <tr>
                  <td className="py-2 pr-3" colSpan={3}>
                    Total
                  </td>
                  <td className="py-2 pr-3 text-right">{fmtInt(total.calls)}</td>
                  <td className="py-2 pr-3 text-right">{fmtInt(total.prompt)}</td>
                  <td className="py-2 pr-3 text-right">{fmtInt(total.completion)}</td>
                  <td className="py-2 pr-3 text-right">{fmtInt(total.reasoning)}</td>
                  <td className="py-2 pr-3 text-right">{fmtCost(total)}</td>
                  <td className={cn("py-2 text-right", total.failures ? "text-danger" : "")}>{fmtInt(total.failures)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </Panel>
  );
}
