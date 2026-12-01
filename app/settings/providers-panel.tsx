"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, KeyRound, Loader2, Trash2 } from "lucide-react";
import { db, getSettings } from "@/lib/db";
import { maskKey, PROVIDER_IDS, type ProviderId } from "@/lib/ai/providers";
import type { AppSettings } from "@/lib/domain/types";
import { Panel } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

export type ProviderStatus = {
  id: ProviderId;
  label: string;
  serverKey: boolean;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  anyModel: boolean;
  keyHint: string;
  keyEnv: string;
};

const SERVER_DEFAULT = "__server_default__";

/** Writes key/provider changes immediately (they are not part of the preferences draft). */
async function saveProviderSettings(patch: Partial<Pick<AppSettings, "providerKeys" | "defaultProvider">>) {
  const cur = await getSettings();
  await db.settings.put({ ...cur, ...patch, updatedAt: Date.now() });
}

export function ProvidersPanel({
  settings,
  providers,
  serverDefault,
  onModels,
}: {
  settings: AppSettings;
  providers: ProviderStatus[];
  serverDefault?: ProviderId;
  onModels: (provider: ProviderId, models: string[]) => void;
}) {
  const keys = settings.providerKeys ?? {};
  const effective = settings.defaultProvider || serverDefault;
  return (
    <Panel
      title="AI providers"
      description="Use your own API key for Sarvam, Groq or OpenRouter. Keys are stored only in this browser, sent only to this app's server with each request, and never included in backups."
    >
      <div className="space-y-4">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="text-sm font-medium">Default provider</div>
            <p className="text-xs text-muted-foreground">Used by every task unless a task below picks another provider.</p>
          </div>
          <Select
            value={settings.defaultProvider || SERVER_DEFAULT}
            onValueChange={(v) => void saveProviderSettings({ defaultProvider: v === SERVER_DEFAULT ? "" : (v as ProviderId) }).then(() => toast.success("Default provider saved"))}
          >
            <SelectTrigger size="sm" className="w-56" aria-label="Default provider">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={SERVER_DEFAULT}>Server default{serverDefault ? ` (${providers.find((p) => p.id === serverDefault)?.label ?? serverDefault})` : ""}</SelectItem>
              {PROVIDER_IDS.map((id) => (
                <SelectItem key={id} value={id}>
                  {providers.find((p) => p.id === id)?.label ?? id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="divide-y rounded-md border">
          {providers.map((p) => (
            <ProviderRow key={p.id} p={p} userKey={keys[p.id]} active={effective === p.id} onModels={onModels} />
          ))}
        </div>
      </div>
    </Panel>
  );
}

function ProviderRow({ p, userKey, active, onModels }: { p: ProviderStatus; userKey?: string; active: boolean; onModels: (provider: ProviderId, models: string[]) => void }) {
  const [value, setValue] = useState("");
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function save() {
    const k = value.trim();
    if (k.length < 8) {
      toast.error("That doesn't look like a complete API key.");
      return;
    }
    const cur = await getSettings();
    await saveProviderSettings({ providerKeys: { ...(cur.providerKeys ?? {}), [p.id]: k } });
    setValue("");
    setResult(null);
    toast.success(`${p.label} key saved in this browser`);
  }
  async function remove() {
    const cur = await getSettings();
    const next = { ...(cur.providerKeys ?? {}) };
    delete next[p.id];
    await saveProviderSettings({ providerKeys: next });
    setResult(null);
    toast.success(`${p.label} key removed from this browser`);
  }
  async function test() {
    setTesting(true);
    setResult(null);
    try {
      const k = value.trim() || userKey;
      const res = await fetch("/api/providers/models", {
        method: "POST",
        headers: { "content-type": "application/json", ...(k ? { "x-ai-key": k } : {}) },
        body: JSON.stringify({ provider: p.id }),
      });
      const body = (await res.json()) as { ok?: boolean; models?: string[]; count?: number; error?: { message?: string } };
      if (body.ok && body.models) {
        onModels(p.id, body.models);
        setResult({ ok: true, text: `Key works · ${body.count ?? body.models.length} models available (added to the model suggestions below)` });
      } else setResult({ ok: false, text: body.error?.message ?? `Request failed (${res.status})` });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setTesting(false);
    }
  }

  const source = userKey ? `Your key ${maskKey(userKey)}` : p.serverKey ? `Server key (${p.keyEnv})` : "No key";
  return (
    <div className="space-y-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium">{p.label}</span>
          {active && <span className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground">default</span>}
        </div>
        <span className={cn("flex items-center gap-1.5 text-xs", userKey || p.serverKey ? "text-success" : "text-muted-foreground")}>
          <KeyRound className="size-3.5" /> {source}
        </span>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={userKey ? "Paste a new key to replace it" : p.keyHint}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="h-8 font-mono text-xs"
          aria-label={`${p.label} API key`}
        />
        <div className="flex shrink-0 gap-2">
          <Button size="sm" onClick={() => void save()} disabled={!value.trim()}>
            Save key
          </Button>
          <Button size="sm" variant="outline" onClick={() => void test()} disabled={testing || (!value.trim() && !userKey && !p.serverKey)}>
            {testing ? <Loader2 className="animate-spin" /> : <Check />} Test
          </Button>
          {userKey && (
            <Button size="sm" variant="ghost" onClick={() => void remove()} aria-label={`Remove ${p.label} key`}>
              <Trash2 />
            </Button>
          )}
        </div>
      </div>
      {result && <p className={cn("text-xs", result.ok ? "text-success" : "text-danger")}>{result.text}</p>}
      <p className="text-xs text-muted-foreground">
        Default model: <span className="font-mono">{p.defaultModel}</span>
        {p.anyModel ? " · any model id your account can use" : " · fixed model list"}
      </p>
    </div>
  );
}
