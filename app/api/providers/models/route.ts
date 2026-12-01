import * as z from "zod";
import { AiError, listModels } from "@/lib/ai/llm";
import { PROVIDER_IDS } from "@/lib/ai/providers";

// Validates a key by listing the models it can access. The key comes in a header and is not stored.
const body = z.object({ provider: z.enum(PROVIDER_IDS) });

export async function POST(request: Request) {
  let provider: (typeof PROVIDER_IDS)[number];
  try {
    provider = body.parse(await request.json()).provider;
  } catch {
    return Response.json({ error: { message: "Unknown provider" } }, { status: 400 });
  }
  try {
    const models = await listModels(provider, request.headers.get("x-ai-key")?.trim() || undefined);
    return Response.json({ ok: true, models: models.slice(0, 500), count: models.length });
  } catch (e) {
    const status = e instanceof AiError ? e.status : 502;
    const message = e instanceof Error && e.name !== "TimeoutError" ? e.message : "Provider did not respond in time";
    return Response.json({ ok: false, error: { message } }, { status: status >= 400 && status < 600 ? status : 502 });
  }
}
