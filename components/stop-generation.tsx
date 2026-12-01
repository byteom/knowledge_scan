"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Square } from "lucide-react";
import { stopGeneration } from "@/lib/client/generation";
import { MIN_FORMAL_QUESTIONS } from "@/lib/domain/constants";
import type { Assessment } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/** Stops question generation and keeps the questions generated so far. */
export function StopGenerationButton({ a, size = "sm" }: { a: Assessment; size?: "sm" | "xs" }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const g = a.generation;
  if (g.state !== "mapping" && g.state !== "generating") return null;
  const n = g.generated;
  const becomesInformal = a.formal && n < MIN_FORMAL_QUESTIONS;

  async function stop() {
    setBusy(true);
    try {
      const r = await stopGeneration(a.id);
      if (r.kept === 0) toast.message("Generation stopped. No questions were ready yet — you can retry later.");
      else toast.success(`Stopped. The assessment now has ${r.kept} question${r.kept === 1 ? "" : "s"}${r.formal ? "" : " (informal practice)"}.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" /> : <Square />} Stop generation
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop generating questions?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                {n > 0 ? (
                  <p>
                    The assessment will keep the <span className="font-medium text-foreground">{n}</span> question{n === 1 ? "" : "s"} already generated
                    (of {g.target} planned). Requests in progress are cancelled and the remaining questions are not generated.
                  </p>
                ) : (
                  <p>No questions are ready yet. Generation will stop and you can resume it later with Retry.</p>
                )}
                {n > 0 && becomesInformal && (
                  <p className="text-warning">
                    With fewer than {MIN_FORMAL_QUESTIONS} questions this run becomes informal practice: it updates revision scheduling but not mastery estimates.
                  </p>
                )}
                {n > 0 && <p>Coverage will be lower than planned; the report will say so.</p>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep generating</AlertDialogCancel>
            <AlertDialogAction onClick={(e) => { e.preventDefault(); void stop(); }} disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              {n > 0 ? `Stop and keep ${n}` : "Stop"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
