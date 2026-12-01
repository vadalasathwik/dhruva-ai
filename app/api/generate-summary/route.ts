import { extractionSchema, summarySchema } from "@/lib/document-verification";
import { createGeminiClient, geminiFailure, getVerifiedModel, GeminiServiceError, withTransientGeminiRetry } from "@/lib/gemini";
import { getAuthenticatedUser } from "@/lib/supabase/server";

export async function POST(request: Request) {
  try {
    if (!await getAuthenticatedUser()) return Response.json({ error: "Authentication required." }, { status: 401 });
    if (!process.env.GEMINI_API_KEY) return Response.json({ error: "Gemini is not configured." }, { status: 503 });
    const payload = await request.json(); const extraction = extractionSchema.parse(payload.extraction);
    const ai = createGeminiClient(); const model = await getVerifiedModel(ai);
    const result = await withTransientGeminiRetry("final_summary", () => ai.models.generateContent({ model, contents: `Summarize the following officer-confirmed preliminary document findings. Do not state that any match proves ownership/authenticity. Include matches, mismatches, missing information, supporting document references, and a suggested correction reason only if applicable. Return JSON with concise English and Telugu summaries plus nullable suggestedCorrectionReason. Findings: ${JSON.stringify(extraction)}`, config: { responseMimeType: "application/json", responseJsonSchema: { type: "object", additionalProperties: false, properties: { english: { type: "string" }, telugu: { type: "string" }, suggestedCorrectionReason: { type: ["string", "null"] } }, required: ["english", "telugu", "suggestedCorrectionReason"] }, temperature: 0, maxOutputTokens: 800, httpOptions: { timeout: 25000 } } }));
    const parsed = summarySchema.safeParse(JSON.parse(result.text ?? ""));
    if (!parsed.success) return Response.json({ error: "Gemini returned an invalid summary. Retry to generate it." }, { status: 502 });
    return Response.json(parsed.data);
  } catch (error) {
    const failure = error instanceof GeminiServiceError ? error : geminiFailure(error, "final_summary");
    return Response.json({ error: failure.message, code: failure.code }, { status: failure.status });
  }
}
