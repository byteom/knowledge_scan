import * as z from "zod";
import { AI_TASKS, aiOptions, type AiTask } from "@/lib/ai/schemas";
import { runTask } from "@/lib/ai/tasks";
import { AiError } from "@/lib/ai/sarvam";

export const maxDuration = 300;

const envelope = z.object({ input: z.unknown(), options: aiOptions.default({}) });

export async function POST(request: Request, ctx: RouteContext<"/api/ai/[task]">) {
  const { task } = await ctx.params;
  if (!AI_TASKS.includes(task as AiTask)) return Response.json({ error: { message: "Unknown task", code: "not_found" } }, { status: 404 });

  let body: z.infer<typeof envelope>;
  try {
    body = envelope.parse(await request.json());
  } catch (e) {
    return Response.json({ error: { message: `Invalid request: ${(e as Error).message}`, code: "invalid_request" } }, { status: 400 });
  }

  try {
    // Optional user-supplied keys (stored only in the user's browser). Never logged or persisted here.
    const key = (name: string) => request.headers.get(name)?.trim().slice(0, 512) || undefined;
    const result = await runTask(task as AiTask, body.input, {
      opts: body.options,
      apiKey: key("x-ai-key"),
      validationApiKey: key("x-ai-validation-key"),
      signal: request.signal,
    });
    return Response.json(result);
  } catch (e) {
    if (e instanceof z.ZodError) {
      return Response.json({ error: { message: z.prettifyError(e), code: "invalid_input" } }, { status: 400 });
    }
    if (e instanceof AiError) {
      return Response.json(
        { error: { message: e.message, code: e.code, retryable: e.retryable }, usage: e.usage ? [e.usage] : [] },
        { status: e.status === 499 ? 499 : e.status >= 400 ? e.status : 502 },
      );
    }
    console.error(e);
    return Response.json({ error: { message: "Unexpected server error", code: "internal" } }, { status: 500 });
  }
}
