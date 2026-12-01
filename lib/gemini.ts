import { GoogleGenAI } from "@google/genai";

export class GeminiServiceError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}
type ProviderError = { error?: { code?: number; status?: string; message?: string } };
type ErrorWithProviderDetails = Error & {
  status?: number;
  code?: number | string;
  error?: ProviderError["error"];
  response?: { status?: number; data?: ProviderError };
};

let verifiedModel: { name: string; expiresAt: number } | undefined;

export function createGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new GeminiServiceError("Gemini is not configured on this server.", 503, "CONFIGURATION_MISSING");
  return new GoogleGenAI({ apiKey });
}

export async function getVerifiedModel(ai: GoogleGenAI) {
  if (verifiedModel && verifiedModel.expiresAt > Date.now()) return verifiedModel.name;
  const configured = process.env.GEMINI_MODEL;
  if (!configured) throw new GeminiServiceError("GEMINI_MODEL is not configured on this server.", 503, "MODEL_MISSING");
  const models = await ai.models.list({ config: { pageSize: 100 } });
  const model = models.page.find((candidate) => candidate.name === configured || candidate.name === `models/${configured}`);
  if (!model?.name || !model.supportedActions?.includes("generateContent")) throw new GeminiServiceError(`Configured model ${configured} is unavailable or does not support document analysis.`, 503, "MODEL_UNAVAILABLE");
  const name = model.name.replace(/^models\//, "");
  // Model discovery is authenticated and comparatively expensive. Cache the verified
  // result briefly; content requests remain live and are never cached.
  verifiedModel = { name, expiresAt: Date.now() + 5 * 60 * 1000 };
  return name;
}

function providerDetails(error: unknown) {
  const raw = error instanceof Error ? error.message : "Unknown Gemini SDK error";
  let provider: ProviderError = {};
  try { provider = JSON.parse(raw) as ProviderError; } catch { /* SDK messages are not always JSON. */ }
  const detail = error as ErrorWithProviderDetails;
  const responseError = detail.response?.data?.error;
  const providerStatus = provider.error?.status ?? detail.error?.status ?? responseError?.status;
  const providerCode = provider.error?.code ?? detail.error?.code ?? responseError?.code ?? detail.status ?? detail.response?.status ?? detail.code;
  const matchedStatus = raw.match(/\b(429|500|502|503|504)\b/)?.[1];
  const status = typeof providerCode === "number" ? providerCode : typeof detail.status === "number" ? detail.status : matchedStatus ? Number(matchedStatus) : error instanceof GeminiServiceError ? error.status : 502;
  const code = providerStatus ?? (typeof providerCode === "string" ? providerCode : error instanceof GeminiServiceError ? error.code : undefined);
  return { raw, providerMessage: provider.error?.message ?? detail.error?.message ?? responseError?.message, status, code };
}

export function geminiFailure(error: unknown, operation: string, log = true) {
  const { raw, providerMessage, status, code } = providerDetails(error);
  // No keys, request bodies, names, or document bytes are ever logged.
  if (log) console.error(JSON.stringify({ event: "gemini_request_failed", operation, status, code, message: (providerMessage ?? raw).slice(0, 300) }));
  if (status === 401 || status === 403) return new GeminiServiceError("Gemini access was denied. Check the server API key and its permissions.", 503, code);
  if (status === 404) return new GeminiServiceError("The configured Gemini model is no longer available. Update GEMINI_MODEL and retry.", 503, code);
  if (status === 429) return new GeminiServiceError("Gemini request quota is currently exhausted. Wait and retry.", 429, code);
  if (status === 503) return new GeminiServiceError("Gemini is temporarily busy. Please retry shortly.", 503, code);
  if (raw.toLowerCase().includes("timeout")) return new GeminiServiceError("Gemini analysis timed out. Please retry.", 504, code);
  return new GeminiServiceError("Gemini could not process these documents. Please verify they are readable and retry.", 502, code);
}

export async function withTransientGeminiRetry<T>(operation: string, request: () => Promise<T>) {
  try {
    return await request();
  } catch (firstError) {
    const failure = geminiFailure(firstError, operation, false);
    // Only retry a single time for a provider-side temporary failure. Do not retry
    // authentication, model, validation, quota, or malformed-request failures.
    if (failure.status !== 500 && failure.status !== 502 && failure.status !== 503 && failure.status !== 504) throw failure;
    await new Promise((resolve) => setTimeout(resolve, 350));
    try {
      return await request();
    } catch (secondError) {
      throw geminiFailure(secondError, operation);
    }
  }
}
