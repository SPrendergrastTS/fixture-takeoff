import { ensureOpenAiApiKeyAvailable } from "@/lib/env";

export async function GET() {
  try {
    await ensureOpenAiApiKeyAvailable();
    return Response.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Azure Key Vault OpenAI key is unavailable.";
    return Response.json({ ok: false, error: message }, { status: 503 });
  }
}
