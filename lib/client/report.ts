// Downloadable report builders (HTML / Markdown / JSON) + full local data backup/restore.
import { db } from "@/lib/db";
import { orderedQuestions } from "./generation";
import { ASSESSMENT_MODE_LABEL, CONFIDENCE_LEVELS, QUESTION_TYPE_LABEL } from "@/lib/domain/constants";
import type { Answer, Assessment, AssessmentResult, Evaluation, KnowledgeGap, LearningPlan, Question, ScoreBucket } from "@/lib/domain/types";

type Bundle = {
  assessment: Assessment;
  result: AssessmentResult;
  subjectName: string;
  questions: Question[];
  answers: Map<string, Answer>;
  evals: Map<string, Evaluation>;
  gaps: KnowledgeGap[];
  plan?: LearningPlan;
};

async function load(assessmentId: string): Promise<Bundle> {
  const assessment = await db.assessments.get(assessmentId);
  const result = await db.results.get(assessmentId);
  if (!assessment || !result) throw new Error("Report is not available until evaluation completes.");
  const subject = await db.subjects.get(assessment.subjectId!);
  const questions = await orderedQuestions(assessmentId);
  const answers = new Map((await db.answers.where("assessmentId").equals(assessmentId).toArray()).map((a) => [a.questionId, a]));
  const evals = new Map((await db.evaluations.where("[assessmentId+current]").equals([assessmentId, 1]).toArray()).map((e) => [e.questionId, e]));
  const gaps = await db.gaps.where("subjectId").equals(assessment.subjectId!).filter((g) => g.sourceAssessmentId === assessmentId).toArray();
  const plan = await db.plans.get(assessmentId);
  return { assessment, result, subjectName: subject?.name ?? assessment.title, questions, answers, evals, gaps, plan };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const date = (t?: number) => (t ? new Date(t).toLocaleString() : "—");
const tone = (p: number | null) => (p === null ? "#9ca3af" : p >= 70 ? "#16a34a" : p >= 45 ? "#d97706" : "#dc2626");

function bars(items: ScoreBucket[]) {
  return `<table class="bars">${items
    .map(
      (b) =>
        `<tr><td>${esc(b.label)}</td><td class="track"><div style="width:${b.pct ?? 0}%;background:${tone(b.pct)}"></div></td><td class="num">${b.pct === null ? "—" : `${b.pct}%`}</td><td class="muted">${b.total} q</td></tr>`,
    )
    .join("")}</table>`;
}

export function buildHtml(b: Bundle): string {
  const r = b.result;
  const m = r.calibration.matrix;
  const qs = b.questions
    .map((q, i) => {
      const e = b.evals.get(q.id);
      const a = b.answers.get(q.id);
      const ans = a?.dontKnow
        ? "<em>I don't know</em>"
        : q.options
          ? esc(a?.selectedOptionIds.map((id) => `${id.toUpperCase()}. ${q.options?.find((o) => o.id === id)?.text ?? ""}`).join(" | ") || "—")
          : `${a?.text ? `<pre>${esc(a.text)}</pre>` : ""}${a?.code ? `<pre>${esc(a.code)}</pre>` : ""}` || "—";
      const list = (title: string, xs?: string[]) => (xs?.length ? `<p><b>${title}:</b></p><ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
      return `<section class="q"><h3>Q${i + 1}. <span class="muted">${QUESTION_TYPE_LABEL[q.type]} · ${q.difficulty}</span> <span class="pill" style="color:${tone(e ? e.ratio * 100 : null)}">${e ? `${e.outcome.replace("_", " ")} · ${e.score}/${e.maxScore}` : "—"}</span></h3>
<p>${esc(q.prompt)}</p>${q.code ? `<pre>${esc(q.code)}</pre>` : ""}${q.options ? `<ol type="a">${q.options.map((o) => `<li>${esc(o.text)}</li>`).join("")}</ol>` : ""}
<p><b>Your answer</b> (confidence: ${a?.confidence !== null && a?.confidence !== undefined ? CONFIDENCE_LEVELS[a.confidence].label : "—"}):</p>${ans}
${e ? `${list("Correct", e.correctPoints)}${list("Incorrect", e.incorrectPoints)}${list("Missing concepts", e.missingConcepts)}${list("Misconceptions", e.misconceptions)}${list("Missed edge cases", e.missedEdgeCases)}${e.justification ? `<p><b>Justification:</b> ${esc(e.justification)}</p>` : ""}${list("Improvements", e.improvements)}<details><summary>Ideal answer</summary><pre>${esc(e.idealAnswer)}</pre></details>` : ""}</section>`;
    })
    .join("\n");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(b.subjectName)} — Assessment report</title>
<style>
body{font:14px/1.55 Inter,system-ui,sans-serif;color:#111827;max-width:960px;margin:32px auto;padding:0 16px;background:#fff}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px;border-bottom:1px solid #e5e7eb;padding-bottom:6px}h3{font-size:14px;margin:0 0 6px}
.muted{color:#6b7280;font-weight:400}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}
.stat{border:1px solid #e5e7eb;border-radius:6px;padding:10px}.stat b{display:block;font-size:20px}
.bars{width:100%;border-collapse:collapse}.bars td{padding:3px 6px;vertical-align:middle}.track{width:50%}.track div{height:8px;border-radius:2px}.bars tr td:first-child{width:30%}.num{text-align:right;width:60px}
pre{background:#f6f7f9;border:1px solid #e5e7eb;border-radius:4px;padding:8px;white-space:pre-wrap;font:12px/1.5 ui-monospace,monospace}
.q{border:1px solid #e5e7eb;border-radius:6px;padding:12px;margin:10px 0;break-inside:avoid}.pill{font-size:12px;float:right}
table.m{border-collapse:collapse}table.m td,table.m th{border:1px solid #e5e7eb;padding:6px 10px;text-align:center}
@media print{body{margin:0}.q{page-break-inside:avoid}}
</style></head><body>
<h1>${esc(b.subjectName)}</h1>
<div class="muted">${ASSESSMENT_MODE_LABEL[b.assessment.config.mode]} · ${b.assessment.config.difficulty} · ${r.totalQuestions} questions · submitted ${date(b.assessment.submittedAt)}</div>
<h2>Summary</h2>
<div class="grid">
<div class="stat"><span class="muted">Assessment score</span><b>${r.overallPct}%</b><span class="muted">${r.totalScore}/${r.maxScore} pts</span></div>
<div class="stat"><span class="muted">Outcomes</span><b>${r.counts.correct}/${r.counts.partial}/${r.counts.incorrect}</b><span class="muted">correct/partial/incorrect · ${r.counts.skipped} skipped · ${r.counts.dont_know} don't know</span></div>
<div class="stat"><span class="muted">Topic coverage</span><b>${r.coveragePct}%</b><span class="muted">${r.coveredSubtopics}/${r.totalSubtopics} subtopics</span></div>
<div class="stat"><span class="muted">Evidence sufficiency</span><b>${r.evidence.level}</b></div>
</div>
<ul>${r.evidence.notes.map((n) => `<li class="muted">${esc(n)}</li>`).join("")}</ul>
${r.analysis ? `<p>${esc(r.analysis.summary)}</p><p><b>Strengths</b></p><ul>${r.analysis.strengths.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p><b>Weaknesses</b></p><ul>${r.analysis.weaknesses.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><p><b>Calibration:</b> ${esc(r.analysis.calibrationNotes)}</p><p><b>Coverage limits:</b> ${esc(r.analysis.coverageNotes)}</p>` : ""}
<h2>Topic performance</h2>${bars(r.byTopic)}
<h2>Skills</h2>${bars(r.skills)}
<h2>Difficulty</h2>${bars(r.byDifficulty)}
<h2>Question types</h2>${bars(r.byType)}
<h2>Confidence vs correctness</h2>
<table class="m"><tr><th></th><th>Correct</th><th>Incorrect</th></tr><tr><th>High confidence</th><td>${m.highCorrect}</td><td style="color:#dc2626">${m.highIncorrect}</td></tr><tr><th>Low confidence</th><td style="color:#d97706">${m.lowCorrect}</td><td>${m.lowIncorrect}</td></tr></table>
<p class="muted">Brier score ${r.calibration.brier ?? "n/a"} (0 = perfectly calibrated). "I don't know": ${r.calibration.dontKnow}.</p>
${b.gaps.length ? `<h2>Knowledge gaps</h2>${b.gaps.map((g) => `<div class="q"><h3>${esc(g.concept)} <span class="muted">${esc(g.topic)} · ${g.scorePct}% · ${g.categories.join(", ")}</span></h3>${g.whyItMatters ? `<p>${esc(g.whyItMatters)}</p>` : ""}${g.whatToLearn.length ? `<ul>${g.whatToLearn.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}${g.exercise ? `<p><b>Exercise:</b> ${esc(g.exercise)}</p>` : ""}<ul>${g.evidence.map((x) => `<li class="muted">${esc(x)}</li>`).join("")}</ul></div>`).join("")}` : ""}
${b.plan ? `<h2>Learning plan</h2><ol>${b.plan.steps.map((s) => `<li><b>${esc(s.title)}</b> — ${esc(s.detail)}</li>`).join("")}</ol>` : ""}
<h2>Questions & evaluations</h2>${qs}
<p class="muted">Generated ${new Date().toLocaleString()}. Scores are diagnostic heuristics. Code answers were reviewed statically by AI, not executed.</p>
</body></html>`;
}

export function buildMarkdown(b: Bundle): string {
  const r = b.result;
  const line = (x: ScoreBucket) => `| ${x.label} | ${x.pct ?? "—"}% | ${x.total} |`;
  return [
    `# ${b.subjectName} — assessment report`,
    `${ASSESSMENT_MODE_LABEL[b.assessment.config.mode]} · ${r.totalQuestions} questions · ${date(b.assessment.submittedAt)}`,
    ``,
    `- **Score:** ${r.overallPct}% (${r.totalScore}/${r.maxScore})`,
    `- **Outcomes:** ${r.counts.correct} correct, ${r.counts.partial} partial, ${r.counts.incorrect} incorrect, ${r.counts.skipped} skipped, ${r.counts.dont_know} don't know`,
    `- **Coverage:** ${r.coveragePct}% (${r.coveredSubtopics}/${r.totalSubtopics} subtopics) · evidence: ${r.evidence.level}`,
    ...r.evidence.notes.map((n) => `  - ${n}`),
    r.analysis ? `\n${r.analysis.summary}\n` : "",
    `## Topics\n| Topic | Score | Questions |\n|---|---:|---:|\n${r.byTopic.map(line).join("\n")}`,
    `\n## Skills\n| Skill | Score | Evidence |\n|---|---:|---:|\n${r.skills.map(line).join("\n")}`,
    b.gaps.length ? `\n## Gaps\n${b.gaps.map((g) => `- **${g.concept}** (${g.scorePct}%, ${g.categories.join(", ")})${g.whatToLearn.length ? `: ${g.whatToLearn.join("; ")}` : ""}`).join("\n")}` : "",
    b.plan ? `\n## Learning plan\n${b.plan.steps.map((s, i) => `${i + 1}. **${s.title}** — ${s.detail}`).join("\n")}` : "",
    `\n## Questions`,
    ...b.questions.map((q, i) => {
      const e = b.evals.get(q.id);
      return `\n### Q${i + 1} (${QUESTION_TYPE_LABEL[q.type]}, ${q.difficulty}) — ${e ? `${e.outcome} ${e.score}/${e.maxScore}` : "—"}\n${q.prompt}\n${q.code ? `\n\`\`\`${q.codeLanguage ?? ""}\n${q.code}\n\`\`\`\n` : ""}${e?.justification ? `\n> ${e.justification.replace(/\n/g, "\n> ")}\n` : ""}`;
    }),
  ].join("\n");
}

export function saveFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function downloadReport(assessmentId: string, format: "html" | "md" | "json") {
  const b = await load(assessmentId);
  const base = `${b.subjectName.replace(/[^\w-]+/g, "-").toLowerCase()}-report-${new Date(b.assessment.submittedAt ?? Date.now()).toISOString().slice(0, 10)}`;
  if (format === "html") saveFile(`${base}.html`, buildHtml(b), "text/html");
  else if (format === "md") saveFile(`${base}.md`, buildMarkdown(b), "text/markdown");
  else
    saveFile(
      `${base}.json`,
      JSON.stringify({ ...b, answers: [...b.answers.values()], evals: [...b.evals.values()] }, null, 2),
      "application/json",
    );
}

// ---------------------------------------------------------------- backup

const TABLES = ["subjects", "topics", "assessments", "questions", "answers", "evaluations", "results", "evidence", "gaps", "plans", "revisions", "aiUsage", "settings"] as const;

export async function exportBackup() {
  const data: Record<string, unknown[]> = {};
  for (const t of TABLES) data[t] = await db.table(t).toArray();
  // API keys never leave the browser in a backup file.
  data.settings = (data.settings as { providerKeys?: unknown }[]).map((s) => ({ ...s, providerKeys: {} }));
  saveFile(`knowledge-scan-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: "knowledge-scan", version: 1, exportedAt: Date.now(), data }), "application/json");
}

/** Merge a backup into local data (upsert; never deletes existing records). */
export async function importBackup(file: File) {
  const parsed = JSON.parse(await file.text()) as { app?: string; data?: Record<string, unknown[]> };
  if (parsed.app !== "knowledge-scan" || !parsed.data) throw new Error("Not a Knowledge Scan backup file.");
  let count = 0;
  await db.transaction("rw", TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) {
      let rows = parsed.data![t];
      if (t === "settings" && Array.isArray(rows)) {
        // keep the keys already stored in this browser
        const current = await db.settings.get("app");
        rows = rows.map((r) => ({ ...(r as object), providerKeys: current?.providerKeys ?? {} }));
      }
      if (Array.isArray(rows) && rows.length) {
        await db.table(t).bulkPut(rows);
        count += rows.length;
      }
    }
  });
  return count;
}
