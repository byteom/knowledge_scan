"use client";

// Resumes interrupted background work (generation, evaluation, analysis) whenever the app is open.
// Jobs are checkpointed in IndexedDB and guarded by cross-tab locks, so this is safe to run anywhere.
import { useEffect } from "react";
import { db, requestPersistence } from "@/lib/db";
import { runGeneration } from "@/lib/client/generation";
import { runAnalysis, runEvaluation } from "@/lib/client/evaluation";

async function resumeAll() {
  const all = await db.assessments.toArray();
  for (const a of all) {
    if (a.generation.state === "mapping" || a.generation.state === "generating") void runGeneration(a.id);
    if (a.status === "evaluating" && !a.evaluation.lastError) void runEvaluation(a.id);
    if (a.status === "completed" && a.analysisStatus === "pending") void runAnalysis(a.id);
  }
}

export function JobRunner() {
  useEffect(() => {
    void requestPersistence().then((granted) => db.settings.update("app", { persistenceGranted: granted }).catch(() => undefined));
    void resumeAll();
    const onOnline = () => void resumeAll();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);
  return null;
}
