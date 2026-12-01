"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Bookmark, CircleHelp, Grid3x3, Loader2, Pause, Play, Send, SkipForward, Timer } from "lucide-react";
import { db } from "@/lib/db";
import { orderedQuestions } from "@/lib/client/generation";
import { submitAssessment } from "@/lib/client/evaluation";
import { isAnswered } from "@/lib/domain/scoring";
import { CONFIDENCE_LEVELS, QUESTION_TYPE_LABEL, TECHNICAL_THRESHOLD, isObjective, type ConfidenceValue } from "@/lib/domain/constants";
import type { Answer, Assessment, Question } from "@/lib/domain/types";
import { formatDuration } from "@/components/common";
import { StopGenerationButton } from "@/components/stop-generation";
import { CodeEditor } from "@/components/code-editor";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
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
import { cn } from "@/lib/utils";

const blankAnswer = (q: Question): Answer => ({
  id: q.id,
  assessmentId: q.assessmentId,
  questionId: q.id,
  text: "",
  code: "",
  selectedOptionIds: [],
  confidence: null,
  dontKnow: false,
  markedForReview: false,
  visited: true,
  timeSpentSeconds: 0,
  updatedAt: Date.now(),
});

export function Exam({ assessment: a }: { assessment: Assessment }) {
  const total = a.blueprint.length;
  const questions = useLiveQuery(() => orderedQuestions(a.id), [a.id, a.generation.generated]);
  const answerRows = useLiveQuery(() => db.answers.where("assessmentId").equals(a.id).toArray(), [a.id]);
  const subject = useLiveQuery(() => (a.subjectId ? db.subjects.get(a.subjectId) : undefined), [a.subjectId]);
  const topicNames = useLiveQuery(async () => new Map((a.subjectId ? await db.topics.where("subjectId").equals(a.subjectId).toArray() : []).map((t) => [t.id, t.name])), [a.subjectId]);

  const byOrder = useMemo(() => new Map((questions ?? []).map((q) => [q.order, q])), [questions]);
  const answers = useMemo(() => new Map((answerRows ?? []).map((x) => [x.questionId, x])), [answerRows]);
  const [rawIndex, setIndex] = useState(() => Math.min(a.currentIndex, Math.max(0, total - 1)));
  const index = Math.min(rawIndex, Math.max(0, total - 1)); // the assessment can shrink when generation is stopped
  const q = byOrder.get(index);
  const technical = (subject?.codeRelevance ?? 0) >= TECHNICAL_THRESHOLD;
  const paused = a.status === "paused";

  // ---- draft + autosave
  const [draft, setDraft] = useState<Answer | null>(null);
  const [saveState, setSaveState] = useState<"saved" | "saving" | "idle">("idle");
  const dirty = useRef(false);
  const draftRef = useRef<Answer | null>(null);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const flush = useCallback(async () => {
    const d = draftRef.current;
    if (!d || !dirty.current) return;
    dirty.current = false;
    setSaveState("saving");
    await db.answers.put({ ...d, updatedAt: Date.now() });
    setSaveState("saved");
  }, []);

  // load the draft when the question changes (and once its row/question is available)
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!q || answerRows === undefined || loadedFor.current === q.id) return;
    loadedFor.current = q.id;
    const existing = answers.get(q.id);
    const d = existing ? { ...existing, visited: true } : blankAnswer(q);
    setDraft(d);
    if (!existing?.visited) {
      dirty.current = true;
      void flush();
    }
  }, [q, answers, answerRows, flush]);

  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => void flush(), 500);
    return () => clearTimeout(t);
  }, [draft, flush]);

  useEffect(() => {
    const onHide = () => void flush();
    window.addEventListener("beforeunload", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("beforeunload", onHide);
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [flush]);

  const update = (patch: Partial<Answer>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    dirty.current = true;
    setSaveState("idle");
  };

  // ---- navigation
  const go = async (i: number) => {
    if (i < 0 || i >= total) return;
    await flush();
    setIndex(i);
    await db.assessments.update(a.id, { currentIndex: i, updatedAt: Date.now() });
    window.scrollTo({ top: 0 });
  };

  // ---- timer & time-on-question
  const elapsed = useRef(a.elapsedSeconds);
  const [elapsedView, setElapsedView] = useState(a.elapsedSeconds);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const limit = a.config.durationMinutes ? a.config.durationMinutes * 60 : null;
  const doSubmit = useCallback(async () => {
    setSubmitting(true);
    try {
      await flush();
      await db.assessments.update(a.id, { elapsedSeconds: elapsed.current });
      await submitAssessment(a.id);
    } catch (e) {
      toast.error((e as Error).message);
      setSubmitting(false);
    }
  }, [a.id, flush]);

  const autoSubmitted = useRef(false);
  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      elapsed.current += 1;
      setElapsedView(elapsed.current);
      setDraft((d) => (d ? { ...d, timeSpentSeconds: d.timeSpentSeconds + 1 } : d));
      if (elapsed.current % 5 === 0) {
        dirty.current = true;
        void db.assessments.update(a.id, { elapsedSeconds: elapsed.current });
      }
      if (limit && elapsed.current >= limit && !autoSubmitted.current) {
        autoSubmitted.current = true;
        if (a.generation.state === "done") {
          toast.message("Time is up — submitting your answers.");
          void doSubmit();
        } else toast.warning("Time is up. Submit once the remaining questions finish generating.");
      }
    }, 1000);
    return () => clearInterval(t);
  }, [paused, a.id, limit, a.generation.state, doSubmit]);

  const setPaused = async (p: boolean) => {
    await flush();
    await db.assessments.update(a.id, { status: p ? "paused" : "in_progress", elapsedSeconds: elapsed.current, updatedAt: Date.now() });
  };

  // ---- derived status
  const answeredCount = (questions ?? []).filter((x) => isAnswered(x.id === draft?.questionId ? draft : answers.get(x.id), x)).length;
  const summary = useMemo(() => {
    const qs = questions ?? [];
    const get = (x: Question) => (x.id === draft?.questionId ? draft : answers.get(x.id));
    return {
      unanswered: qs.filter((x) => !isAnswered(get(x) ?? undefined, x) && !get(x)?.dontKnow).length + (total - qs.length),
      dontKnow: qs.filter((x) => get(x)?.dontKnow).length,
      review: qs.filter((x) => get(x)?.markedForReview).length,
      noConfidence: qs.filter((x) => isAnswered(get(x) ?? undefined, x) && get(x)?.confidence === null).length,
    };
  }, [questions, answers, draft, total]);

  if (!questions || answerRows === undefined) return <Skeleton className="h-[600px] w-full" />;

  const nav = (
    <QuestionNav
      total={total}
      index={index}
      byOrder={byOrder}
      answers={answers}
      draft={draft}
      onSelect={(i) => void go(i)}
    />
  );
  const generationDone = a.generation.state === "done";

  return (
    <div className="space-y-4">
      {/* top bar */}
      <div className="sticky top-12 z-20 -mx-4 border-b bg-background/95 px-4 py-2.5 backdrop-blur sm:-mx-6 sm:px-6 lg:top-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{a.title}</div>
            <div className="mt-1 flex items-center gap-2">
              <Progress value={total ? (answeredCount / total) * 100 : 0} className="h-1.5 max-w-xs" />
              <span className="text-xs text-muted-foreground tabular">{answeredCount}/{total} answered</span>
            </div>
          </div>
          <div className={cn("flex items-center gap-1.5 text-sm tabular", limit && limit - elapsedView < 300 ? "text-danger" : "text-muted-foreground")}>
            <Timer className="size-4" />
            {limit ? formatDuration(Math.max(0, limit - elapsedView)) : formatDuration(elapsedView)}
          </div>
          <span className="hidden text-xs text-muted-foreground sm:inline">{saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : ""}</span>
          <Button variant="outline" size="sm" onClick={() => void setPaused(!paused)}>
            {paused ? <Play /> : <Pause />} {paused ? "Resume" : "Pause"}
          </Button>
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline" size="sm" className="lg:hidden"><Grid3x3 /> Questions</Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-80 p-4">
              <SheetTitle className="mb-3 text-sm">Questions</SheetTitle>
              {nav}
            </SheetContent>
          </Sheet>
          <Button size="sm" onClick={() => setSubmitOpen(true)} disabled={!generationDone || submitting} title={generationDone ? undefined : "Available once all questions are generated"}>
            {submitting ? <Loader2 className="animate-spin" /> : <Send />} Submit
          </Button>
        </div>
        {!generationDone && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>
              {a.generation.state === "failed"
                ? `Generation stopped: ${a.generation.lastError ?? "error"} — retry from the assessment page or History.`
                : `Generating remaining questions in the background (${a.generation.generated}/${a.generation.target}). Stop to finish with what's ready.`}
            </span>
            <StopGenerationButton a={a} size="xs" />
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0">
          {paused ? (
            <div className="flex flex-col items-center justify-center rounded-lg border py-20 text-center">
              <Pause className="mb-3 size-6 text-muted-foreground" />
              <p className="text-sm font-medium">Assessment paused</p>
              <p className="mt-1 text-sm text-muted-foreground">Your answers are saved on this device. Resume any time — even after closing the browser.</p>
              <Button className="mt-4" onClick={() => void setPaused(false)}><Play /> Resume</Button>
            </div>
          ) : !q || !draft || draft.questionId !== q.id ? (
            <div className="flex flex-col items-center justify-center rounded-lg border py-20 text-center text-sm text-muted-foreground">
              <Loader2 className="mb-3 size-5 animate-spin" />
              Question {index + 1} is still being generated.
              <div className="mt-4 flex gap-2">
                <Button variant="outline" size="sm" onClick={() => void go(index - 1)} disabled={index === 0}><ArrowLeft /> Previous</Button>
                <Button variant="outline" size="sm" onClick={() => void go(index + 1)} disabled={index >= total - 1}>Next <ArrowRight /></Button>
              </div>
            </div>
          ) : (
            <QuestionCard
              key={q.id}
              q={q}
              n={index + 1}
              total={total}
              draft={draft}
              update={update}
              technical={technical}
              subtopic={topicNames?.get(q.subtopicId)}
              onPrev={() => void go(index - 1)}
              onNext={() => void go(index + 1)}
              onSkip={() => void go(index + 1)}
              isLast={index >= total - 1}
              onFinish={() => setSubmitOpen(true)}
              canFinish={generationDone}
            />
          )}
        </div>
        <aside className="hidden lg:block">
          <div className="sticky top-24 rounded-lg border p-3">{nav}</div>
        </aside>
      </div>

      <AlertDialog open={submitOpen} onOpenChange={setSubmitOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Submit assessment?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>After submitting, answers are locked and evaluated. Feedback and correct answers appear in the report.</p>
                <ul className="space-y-0.5 text-muted-foreground">
                  <li>{total - summary.unanswered - summary.dontKnow} answered · {summary.unanswered} unanswered · {summary.dontKnow} “I don&apos;t know”</li>
                  {summary.review > 0 && <li className="text-warning">{summary.review} marked for review</li>}
                  {summary.noConfidence > 0 && <li>{summary.noConfidence} answered without a confidence rating (excluded from calibration)</li>}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep answering</AlertDialogCancel>
            <AlertDialogAction onClick={() => void doSubmit()}>Submit for evaluation</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function QuestionNav({
  total,
  index,
  byOrder,
  answers,
  draft,
  onSelect,
}: {
  total: number;
  index: number;
  byOrder: Map<number, Question>;
  answers: Map<string, Answer>;
  draft: Answer | null;
  onSelect: (i: number) => void;
}) {
  return (
    <div>
      <div className="grid max-h-[60vh] grid-cols-6 gap-1 overflow-y-auto pr-1">
        {Array.from({ length: total }, (_, i) => {
          const q = byOrder.get(i);
          const ans = q ? (draft?.questionId === q.id ? draft : answers.get(q.id)) : undefined;
          const answered = q ? isAnswered(ans ?? undefined, q) : false;
          return (
            <button
              key={i}
              type="button"
              disabled={!q}
              onClick={() => onSelect(i)}
              className={cn(
                "relative h-8 rounded-md border text-xs tabular transition-colors",
                !q && "border-dashed text-muted-foreground/50",
                q && !answered && !ans?.dontKnow && "hover:bg-accent",
                answered && "border-primary/40 bg-primary/10",
                ans?.dontKnow && "bg-muted text-muted-foreground line-through",
                i === index && "ring-2 ring-primary ring-offset-1 ring-offset-background",
              )}
              aria-label={`Question ${i + 1}${answered ? ", answered" : ""}${ans?.markedForReview ? ", marked for review" : ""}`}
            >
              {i + 1}
              {ans?.markedForReview && <span className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-warning" />}
            </button>
          );
        })}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-primary/40 bg-primary/10" /> Answered</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm border" /> Unanswered</span>
        <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-warning" /> For review</span>
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-muted" /> Don&apos;t know</span>
      </div>
    </div>
  );
}

function QuestionCard({
  q,
  n,
  total,
  draft,
  update,
  technical,
  subtopic,
  onPrev,
  onNext,
  onSkip,
  isLast,
  onFinish,
  canFinish,
}: {
  q: Question;
  n: number;
  total: number;
  draft: Answer;
  update: (p: Partial<Answer>) => void;
  technical: boolean;
  subtopic?: string;
  onPrev: () => void;
  onNext: () => void;
  onSkip: () => void;
  isLast: boolean;
  onFinish: () => void;
  canFinish: boolean;
}) {
  const objective = isObjective(q.type);
  const multi = q.type === "mcq_multi";
  const wantsEditor = technical && (q.type === "code_implement" || q.type === "code_debug");
  const [showEditor, setShowEditor] = useState(q.type === "code_implement" || Boolean(draft.code));
  const disabled = draft.dontKnow;

  const toggleOption = (id: string) => {
    if (multi) update({ selectedOptionIds: draft.selectedOptionIds.includes(id) ? draft.selectedOptionIds.filter((x) => x !== id) : [...draft.selectedOptionIds, id] });
    else update({ selectedOptionIds: [id] });
  };

  return (
    <article className="space-y-5">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Question {n} of {total}</span>
        <span>{QUESTION_TYPE_LABEL[q.type]}</span>
        <span className="capitalize">{q.difficulty}</span>
        {subtopic && <span className="truncate">{subtopic}</span>}
      </header>

      <div className="space-y-3">
        <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{q.prompt}</p>
        {q.code && (
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-3 text-[13px] leading-relaxed whitespace-pre-wrap">
            <code>{q.code}</code>
          </pre>
        )}
      </div>

      <div className={cn("space-y-3", disabled && "pointer-events-none opacity-50")} aria-disabled={disabled}>
        {objective && q.options ? (
          <div className="space-y-2" role={multi ? "group" : "radiogroup"}>
            {multi && <p className="text-xs text-muted-foreground">Select all that apply.</p>}
            {q.options.map((o) => {
              const selected = draft.selectedOptionIds.includes(o.id);
              return (
                <button
                  key={o.id}
                  type="button"
                  role={multi ? "checkbox" : "radio"}
                  aria-checked={selected}
                  onClick={() => toggleOption(o.id)}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-md border px-3 py-2.5 text-left text-sm transition-colors",
                    selected ? "border-primary bg-primary/5" : "hover:bg-accent/60",
                  )}
                >
                  <span className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center border text-[11px] font-medium uppercase", multi ? "rounded" : "rounded-full", selected && "border-primary bg-primary text-primary-foreground")}>
                    {o.id}
                  </span>
                  <span className="whitespace-pre-wrap">{o.text}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <>
            <Textarea
              rows={q.type === "code_implement" && technical ? 4 : 9}
              placeholder={q.type === "code_implement" && technical ? "Notes on your approach (optional)" : "Write your answer. Explain your reasoning — length is not rewarded, accuracy is."}
              value={draft.text}
              onChange={(e) => update({ text: e.target.value })}
              className="text-sm leading-relaxed"
            />
            {wantsEditor && (
              showEditor ? (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{q.type === "code_debug" ? "Corrected code (optional)" : "Your code"} · reviewed statically, not executed</span>
                    {q.type !== "code_implement" && <button type="button" className="underline" onClick={() => setShowEditor(false)}>Hide editor</button>}
                  </div>
                  <CodeEditor value={draft.code} onChange={(v) => update({ code: v })} language={q.codeLanguage} height={q.type === "code_implement" ? 340 : 260} />
                </div>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setShowEditor(true)}>Add corrected code</Button>
              )
            )}
          </>
        )}
      </div>

      <div className="space-y-2 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium">How confident are you?</span>
          <button
            type="button"
            onClick={() => update({ dontKnow: !draft.dontKnow, confidence: null })}
            className={cn("flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors", draft.dontKnow ? "border-foreground/40 bg-muted font-medium" : "text-muted-foreground hover:bg-accent")}
          >
            <CircleHelp className="size-3.5" /> I don&apos;t know
          </button>
        </div>
        <div className={cn("grid grid-cols-2 gap-1.5 sm:grid-cols-4", draft.dontKnow && "pointer-events-none opacity-40")}>
          {CONFIDENCE_LEVELS.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => update({ confidence: c.value as ConfidenceValue })}
              className={cn("rounded-md border px-2 py-1.5 text-xs transition-colors", draft.confidence === c.value ? "border-primary bg-primary/10 font-medium" : "text-muted-foreground hover:bg-accent")}
            >
              {c.label}
            </button>
          ))}
        </div>
        {draft.dontKnow && <p className="text-xs text-muted-foreground">Recorded as a knowledge gap without extra penalty. This is a diagnostic, not a competition.</p>}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={draft.markedForReview} onCheckedChange={(c) => update({ markedForReview: c === true })} />
          <Bookmark className="size-3.5" /> Mark for review
        </label>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onPrev} disabled={n === 1}><ArrowLeft /> Previous</Button>
          {!isLast && <Button variant="ghost" size="sm" onClick={onSkip}><SkipForward /> Skip</Button>}
          {isLast ? (
            <Button size="sm" onClick={onFinish} disabled={!canFinish}>Finish</Button>
          ) : (
            <Button size="sm" onClick={onNext}>Next <ArrowRight /></Button>
          )}
        </div>
      </footer>
    </article>
  );
}
