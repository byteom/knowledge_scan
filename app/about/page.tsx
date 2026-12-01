import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  CircleHelp,
  ClipboardCheck,
  Gauge,
  Layers,
  Map,
  RefreshCcw,
  Route,
  ShieldCheck,
  SkipForward,
  Target,
} from "lucide-react";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "About",
  description: "Knowledge Scan shows what you really know, what to study next, and what you can safely skip.",
};

const PROBLEMS = [
  {
    icon: BookOpen,
    title: "You've studied a lot",
    text: "Courses, docs, videos, books, notes. Over the years it adds up — but it's scattered and partly forgotten.",
  },
  {
    icon: CircleHelp,
    title: "But you can't tell what stuck",
    text: "Recognising a term is not the same as understanding it. Familiarity feels like knowledge until a real problem shows up.",
  },
  {
    icon: SkipForward,
    title: "So you re-learn everything",
    text: "Without knowing your gaps, you either repeat what you already know or skip what you actually need.",
  },
];

const STEPS = [
  {
    icon: Map,
    title: "Map the subject",
    text: "Name any subject — PostgreSQL, Contract Law, Financial Accounting, System Design. AI breaks it into topics and concrete subtopics.",
  },
  {
    icon: ClipboardCheck,
    title: "Take a real assessment",
    text: "At least 20 varied questions: scenarios, explanations, find-the-error, edge cases and more — with your confidence recorded for each answer.",
  },
  {
    icon: Gauge,
    title: "See what you actually know",
    text: "Every answer is graded against a rubric written before you answered. Scores, coverage and mastery are calculated, not guessed.",
  },
  {
    icon: Route,
    title: "Study only your gaps",
    text: "Get a focused plan for the exact concepts you're missing, then retest them with new questions until the evidence shows mastery.",
  },
];

const OUTCOMES = [
  { icon: Target, title: "What to study", text: "Specific weak concepts, ranked by importance — never \"learn the whole subject again\"." },
  { icon: SkipForward, title: "What to skip", text: "Concepts you've demonstrated across several questions and difficulty levels, so you can move on with confidence." },
  { icon: CircleHelp, title: "Where you're overconfident", text: "Answers you were sure about but got wrong — the misconceptions most worth fixing." },
  { icon: Layers, title: "How much you really know", text: "Mastery per subtopic, with an honest note when there isn't enough evidence yet. Untested is never shown as 0%." },
  { icon: RefreshCcw, title: "When to revise", text: "Spaced revision brings weak concepts back after 1, 3, 7, 14 and 30 days so they stick." },
  { icon: ShieldCheck, title: "Your data, your device", text: "No accounts. Everything stays in your browser, with export and import for backups." },
];

const FIELDS = ["Software engineering", "Databases", "System design", "Law", "Commerce & accounting", "Medicine", "Management", "Science", "Any custom topic"];

export default function AboutPage() {
  return (
    <div className="mx-auto max-w-5xl">
      {/* Hero */}
      <section className="border-b pb-12 pt-6 sm:pb-16 sm:pt-10">
        <p className="text-sm font-medium text-primary">Knowledge Scan</p>
        <h1 className="mt-3 max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">
          You&apos;ve studied a lot. Find out what you actually know.
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
          Most people read and watch far more than they retain — and never really know how much they understand, what they still need to study, or what they
          can safely skip. Knowledge Scan assesses your real understanding of any subject and turns the result into a focused plan, so you stop
          re-learning what you know and start fixing what you don&apos;t.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button asChild size="lg">
            <Link href="/assessments/new">
              Start an assessment <ArrowRight />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="#how-it-works">How it works</Link>
          </Button>
        </div>
      </section>

      {/* Problem */}
      <section className="border-b py-12">
        <h2 className="text-lg font-semibold tracking-tight">The problem</h2>
        <p className="mt-1 text-sm text-muted-foreground">Learning isn&apos;t the hard part. Knowing where you stand is.</p>
        <div className="mt-6 grid gap-4 sm:grid-cols-3">
          {PROBLEMS.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-lg border bg-card p-4">
              <Icon className="size-5 text-muted-foreground" />
              <h3 className="mt-3 text-sm font-medium">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="scroll-mt-16 border-b py-12">
        <h2 className="text-lg font-semibold tracking-tight">How it works</h2>
        <p className="mt-1 text-sm text-muted-foreground">An examiner, not a quiz. Four steps from &ldquo;I think I know this&rdquo; to evidence.</p>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="flex gap-4 rounded-lg border bg-card p-4">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-md border text-sm font-medium tabular">{i + 1}</div>
              <div>
                <h3 className="flex items-center gap-2 text-sm font-medium">
                  <Icon className="size-4 text-primary" /> {title}
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Outcomes */}
      <section className="border-b py-12">
        <h2 className="text-lg font-semibold tracking-tight">What you get</h2>
        <p className="mt-1 text-sm text-muted-foreground">A clear picture of your knowledge — and what to do about it.</p>
        <div className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
          {OUTCOMES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="flex gap-3">
              <Icon className="mt-0.5 size-4 shrink-0 text-primary" />
              <div>
                <h3 className="text-sm font-medium">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Fields */}
      <section className="border-b py-12">
        <h2 className="text-lg font-semibold tracking-tight">For any field</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Built for experienced learners with fragmented knowledge — developers, lawyers, accountants, students and professionals. Questions adapt to the
          subject: code for technical topics, case facts, clauses and statements for everything else. Available in English, Hindi and Hinglish.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          {FIELDS.map((f) => (
            <span key={f} className="rounded-md border px-2.5 py-1 text-sm text-muted-foreground">
              {f}
            </span>
          ))}
        </div>
      </section>

      {/* CTA */}
      <section className="py-12">
        <div className="flex flex-col gap-4 rounded-lg border bg-card p-6 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold tracking-tight">Stop guessing what you know.</h2>
            <p className="mt-1 text-sm text-muted-foreground">Pick a subject and get your first honest picture in one sitting.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/assessments/new">
                Start an assessment <ArrowRight />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/">Go to dashboard</Link>
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
