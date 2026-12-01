import { connection } from "next/server";
import { defaultProvider, resolveModel } from "@/lib/ai/llm";
import { PROVIDERS } from "@/lib/ai/providers";

// Reports which providers have a server-side key and their default models — never the keys themselves.
export async function GET() {
  await connection();
  const provider = defaultProvider();
  return Response.json({
    defaultProvider: provider,
    configured: Object.values(PROVIDERS).some((p) => Boolean(process.env[p.keyEnv])),
    generationModel: resolveModel("generate", undefined, provider),
    evaluationModel: resolveModel("evaluate", undefined, provider),
    providers: Object.values(PROVIDERS).map((p) => ({
      id: p.id,
      label: p.label,
      serverKey: Boolean(process.env[p.keyEnv]),
      baseUrl: process.env[p.baseUrlEnv] || p.defaultBaseUrl,
      defaultModel: resolveModel("generate", undefined, p.id),
      suggestedModels: p.suggestedModels,
      anyModel: p.anyModel,
      keyHint: p.keyHint,
      keyEnv: p.keyEnv,
    })),
  });
}
