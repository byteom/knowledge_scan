// A deterministic stand-in for Sarvam's /v2/chat/completions used by the e2e pipeline test.
// It recognises each task from the system prompt and returns schema-valid JSON.
// It also injects one 429 and one invalid-JSON reply to exercise retry/repair paths.
import http from "node:http";

type Msg = { role: string; content: string };
export type MockStats = { calls: Record<string, number>; rateLimited: number; invalidJson: number; rejectedOnce: Set<string>; generateDelayMs: number; aborted: number };

const MCQ = ["mcq_single", "mcq_multi", "misconception"];

function mapOutput() {
  const topic = (name: string, subs: string[]) => ({
    name,
    description: `${name} concepts`,
    importance: 3,
    subtopics: subs.map((s, i) => ({ name: s, importance: (i % 3) + 1, prerequisites: [], productionCritical: i === 0 })),
  });
  return {
    subject: "Mock Subject",
    codeRelevance: 0.8,
    primaryCodeLanguage: "javascript",
    topics: [
      topic("Indexing", ["B-tree indexes", "Composite indexes", "Partial indexes"]),
      topic("Transactions", ["Isolation levels", "MVCC", "Deadlocks"]),
      topic("Operations", ["Replication", "Backups", "Connection pooling"]),
    ],
  };
}

function question(slot: { slotId: string; type: string; subtopic: string; difficulty: string }) {
  const base = {
    slotId: slot.slotId,
    summary: `${slot.type} about ${slot.subtopic} case ${slot.slotId} ${Math.random().toString(36).slice(2, 8)} variant ${slot.slotId.repeat(2)}`,
    prompt: `[${slot.slotId}] In a realistic ${slot.difficulty} situation, explain an important aspect of ${slot.subtopic} (${slot.type}). Unique context ${slot.slotId}-${Math.random().toString(36).slice(2, 10)}.`,
    explanation: "Because of the documented mechanism.",
    rubric: {
      keyPoints: MCQ.includes(slot.type) ? [] : [{ point: "Explains mechanism", weight: 0.6 }, { point: "Mentions trade-off", weight: 0.4 }],
      dimensions: MCQ.includes(slot.type)
        ? []
        : [
            { key: "technical_correctness", weight: 0.5, criteria: "accurate" },
            { key: "reasoning_quality", weight: 0.5, criteria: "sound reasoning" },
          ],
      idealAnswer: "The mechanism works like this, with this trade-off.",
      acceptableAlternatives: [],
      commonMisconceptions: ["A common wrong belief"],
      edgeCases: [],
    },
  };
  if (slot.type === "mcq_multi")
    return { ...base, prompt: base.prompt + " (Select all that apply.)", code: null, codeLanguage: null, options: "abcde".split("").map((id) => ({ id, text: `Option ${id} for ${slot.slotId}` })), correctOptionIds: ["a", "c"] };
  if (MCQ.includes(slot.type))
    return { ...base, code: null, codeLanguage: null, options: "abcd".split("").map((id) => ({ id, text: `Choice ${id} for ${slot.slotId}` })), correctOptionIds: ["b"] };
  const needsCode = ["code_debug", "code_output", "incident"].includes(slot.type);
  return { ...base, code: needsCode ? "const x = [1, 2, 3];\nconsole.log(x.map(n => n * 2));" : null, codeLanguage: needsCode ? "javascript" : null, options: null, correctOptionIds: null };
}

function evalResult(itemId: string, answer: string) {
  const good = /mechanism/i.test(answer);
  const partial = /partial/i.test(answer);
  const s = good ? 0.95 : partial ? 0.55 : 0.1;
  const dims = ["technical_correctness", "conceptual_understanding", "practical_application", "reasoning_quality", "edge_case_awareness", "best_practices"];
  return {
    itemId,
    dimensions: dims.map((key) => ({ key, applicable: true, score: s, note: "mock" })),
    correctPoints: good ? ["Explains mechanism"] : [],
    incorrectPoints: good ? [] : ["Wrong claim"],
    missingConcepts: good ? [] : ["Mechanism"],
    misconceptions: good ? [] : ["Believes the opposite"],
    missedEdgeCases: [],
    justification: "Mock grading.",
    improvements: good ? [] : ["Study the mechanism"],
    idealAnswer: "Ideal.",
    relevantSubtopics: [],
    uncertainty: partial ? 0.6 : 0.1, // partial answers trigger the second pass
    flags: [],
  };
}

export function startMockSarvam(port: number): Promise<{ close: () => Promise<void>; stats: MockStats }> {
  const stats: MockStats = { calls: {}, rateLimited: 0, invalidJson: 0, rejectedOnce: new Set(), generateDelayMs: 0, aborted: 0 };
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw) as { messages: Msg[]; model: string };
    const system = body.messages[0].content;
    const user = body.messages[1].content;
    const last = body.messages[body.messages.length - 1].content;
    const task = system.includes("knowledge map")
      ? "map"
      : system.includes("You write diagnostic questions")
        ? "generate"
        : system.includes("quality-check")
          ? "validate"
          : system.includes("grade answers")
            ? "evaluate"
            : system.includes("narrative section")
              ? "analyze"
              : system.includes("targeted study plan")
                ? "plan"
                : "unknown";
    stats.calls[task] = (stats.calls[task] ?? 0) + 1;

    if (req.headers["api-subscription-key"] !== "test-key") {
      res.writeHead(403, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { message: "bad key", code: "invalid_api_key_error" } }));
    }
    if (task === "generate" && stats.rateLimited === 0) {
      stats.rateLimited++;
      res.writeHead(429, { "content-type": "application/json", "retry-after": "1" });
      return res.end(JSON.stringify({ error: { message: "slow down", code: "rate_limit_exceeded_error" } }));
    }

    if (task === "generate" && stats.generateDelayMs) {
      // simulate a slow model; count requests the client cancels mid-flight
      const closed = await new Promise<boolean>((r) => {
        const t = setTimeout(() => r(false), stats.generateDelayMs);
        res.on("close", () => {
          clearTimeout(t);
          r(!res.writableEnded);
        });
      });
      if (closed) {
        stats.aborted++;
        return;
      }
    }

    let data: unknown;
    if (task === "map") data = mapOutput();
    else if (task === "generate") {
      const { slots } = JSON.parse(user) as { slots: { slotId: string; type: string; subtopic: string; difficulty: string }[] };
      data = { questions: slots.map(question) };
    } else if (task === "validate") {
      const { questions } = JSON.parse(user) as { questions: { slotId: string }[] };
      data = {
        results: questions.map((q) => {
          // reject the first time we see slot s003 to exercise regeneration
          if (q.slotId === "s003" && !stats.rejectedOnce.has(q.slotId)) {
            stats.rejectedOnce.add(q.slotId);
            return { slotId: q.slotId, verdict: "reject", issues: ["answer key debatable"] };
          }
          return { slotId: q.slotId, verdict: "accept", issues: [] };
        }),
      };
    } else if (task === "evaluate") {
      if (stats.invalidJson === 0 && !last.includes("did not match")) {
        stats.invalidJson++;
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: "Sure! Here is the grade: {not json" } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }));
      }
      const items = [...user.matchAll(/### itemId: (\S+)[\s\S]*?<user_answer>\n([\s\S]*?)\n<\/user_answer>/g)].map((m) => ({ id: m[1], answer: m[2] }));
      data = { results: items.map((i) => evalResult(i.id, i.answer)) };
    } else if (task === "analyze") data = { summary: "Mock summary.", strengths: ["Indexing"], weaknesses: ["MVCC"], calibrationNotes: "ok", coverageNotes: "partial" };
    else if (task === "plan") {
      const { gaps } = JSON.parse(user) as { gaps: { subtopicId: string; subtopic: string }[] };
      data = {
        gaps: gaps.map((g) => ({ subtopicId: g.subtopicId, whyItMatters: "It matters.", prerequisites: [], whatToLearn: [`Learn ${g.subtopic}`], approach: "Read then practice", exercise: "Do the exercise" })),
        steps: [
          ...gaps.slice(0, 3).map((g) => ({ title: `Study ${g.subtopic}`, detail: "Study it.", subtopicId: g.subtopicId, kind: "study" })),
          { title: "Retest", detail: "Retake", subtopicId: null, kind: "retest" },
        ],
      };
    } else data = {};

    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "mock",
        object: "chat.completion",
        model: body.model,
        choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(data) } }],
        usage: { prompt_tokens: 1000, completion_tokens: 500, total_tokens: 1500, completion_tokens_details: { reasoning_tokens: 100 }, prompt_tokens_details: { cached_tokens: 0 } },
      }),
    );
  });
  return new Promise((resolve) =>
    server.listen(port, () => resolve({ stats, close: () => new Promise<void>((r) => server.close(() => r())) })),
  );
}
