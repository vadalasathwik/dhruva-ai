import { extractionSchema, normalizeTransferReason } from "@/lib/document-verification";
import { createGeminiClient, geminiFailure, getVerifiedModel, GeminiServiceError, withTransientGeminiRetry } from "@/lib/gemini";
import { createClient, getAuthenticatedUser } from "@/lib/supabase/server";

const maxFile = 10 * 1024 * 1024;
const maxTotal = 30 * 1024 * 1024;
const types = new Set(["application/pdf", "image/jpeg", "image/png"]);
const bucket = "application-documents";
const addr = { type: "object", additionalProperties: false, properties: { houseNumber: { type: ["string", "null"] }, street: { type: ["string", "null"] }, city: { type: ["string", "null"] }, district: { type: ["string", "null"] }, pinCode: { type: ["string", "null"] }, fullAddress: { type: ["string", "null"] } }, required: ["houseNumber", "street", "city", "district", "pinCode", "fullAddress"] };
const props = { requestedService: { type: ["string", "null"] }, transferReason: { type: ["string", "null"] }, applicantName: { type: ["string", "null"] }, currentConsumerName: { type: ["string", "null"] }, proposedConsumerName: { type: ["string", "null"] }, serviceNumber: { type: ["string", "null"] }, applicationServiceNumber: { type: ["string", "null"] }, supplyAddress: addr, residentialAddress: addr, propertyAddress: addr, propertyPurchaserName: { type: ["string", "null"] }, propertySellerName: { type: ["string", "null"] }, documentReferences: { type: "object", additionalProperties: { type: ["string", "null"] } }, documents: { type: "array", items: { type: "object", additionalProperties: false, properties: { id: { type: "string" }, filename: { type: "string" }, category: { type: "string", enum: ["applicationForm", "bill", "addressProof", "ownershipEvidence", "unknown"] }, reference: { type: ["string", "null"] } }, required: ["id", "filename", "category", "reference"] } }, unsupportedService: { type: "boolean" }, unreadableOrMissing: { type: "array", items: { type: "string" } } };

function actualMimeType(bytes: Uint8Array) {
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return "application/pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.slice(0, 8).every((value, index) => value === [137, 80, 78, 71, 13, 10, 26, 10][index])) return "image/png";
  return null;
}

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });
  try {
    const payload: unknown = await request.json();
    const applicationId = typeof (payload as { applicationId?: unknown })?.applicationId === "string" ? (payload as { applicationId: string }).applicationId : "";
    const documentIds = Array.isArray((payload as { documentIds?: unknown })?.documentIds) ? (payload as { documentIds: unknown[] }).documentIds.filter((id): id is string => typeof id === "string") : [];
    if (!applicationId || !documentIds.length || documentIds.length > 8 || new Set(documentIds).size !== documentIds.length) return Response.json({ error: "Select between one and eight saved documents to analyze." }, { status: 400 });

    const supabase = await createClient();
    const { data: application, error: applicationError } = await supabase.from("applications").select("id, officer_id, status").eq("id", applicationId).maybeSingle();
    if (applicationError || !application || application.officer_id !== user.id || application.status !== "pending") return Response.json({ error: "This pending application is unavailable." }, { status: 403 });
    const { data: documents, error: documentsError } = await supabase.from("documents").select("id, application_id, officer_id, filename, mime_type, size_bytes, storage_path, storage_state").eq("application_id", applicationId).in("id", documentIds);
    if (documentsError || !documents || documents.length !== documentIds.length || documents.some((document) => document.officer_id !== user.id || document.application_id !== applicationId || document.storage_state !== "uploaded" || !document.storage_path || !types.has(document.mime_type) || document.size_bytes > maxFile)) return Response.json({ error: "One or more saved documents are unavailable or unauthorized." }, { status: 403 });
    const byId = new Map(documents.map((document) => [document.id, document]));
    const ordered = documentIds.map((id) => byId.get(id)!);
    const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [{ text: "Classify each uploaded untrusted document by its contents, not its filename, as applicationForm, bill, addressProof, ownershipEvidence, or unknown. Preserve the supplied document id and filename in documents. Extract preliminary property-purchase consumer name-transfer facts. applicationServiceNumber must ONLY be sourced from the classified applicationForm; serviceNumber ONLY from the classified bill. Do not invent values. Identify missing, duplicate, ambiguous, or unknown categories in unreadableOrMissing. If property purchase is explicit in form prose, transferReason is Property purchase. Return only JSON." }];
    let totalSize = 0;
    for (const document of ordered) {
      const expectedPathPrefix = `${user.id}/${applicationId}/${document.id}/`;
      if (!document.storage_path!.startsWith(expectedPathPrefix)) return Response.json({ error: "A saved document path is invalid." }, { status: 403 });
      const { data: blob, error: downloadError } = await supabase.storage.from(bucket).download(document.storage_path!);
      if (downloadError || !blob) return Response.json({ error: "A saved private document could not be retrieved. Retry the upload." }, { status: 422 });
      const bytes = new Uint8Array(await blob.arrayBuffer()); const mimeType = actualMimeType(bytes);
      totalSize += bytes.byteLength;
      if (!mimeType || mimeType !== document.mime_type || bytes.byteLength !== Number(document.size_bytes) || bytes.byteLength > maxFile || totalSize > maxTotal) return Response.json({ error: "A saved document failed server-side type or size validation." }, { status: 422 });
      parts.push({ text: `Document id ${document.id}; original filename: ${document.filename}` }, { inlineData: { mimeType, data: Buffer.from(bytes).toString("base64") } });
    }

    const ai = createGeminiClient(); const model = await getVerifiedModel(ai);
    const result = await withTransientGeminiRetry("multi_document_extraction", () => ai.models.generateContent({ model, contents: [{ role: "user", parts }], config: { responseMimeType: "application/json", responseJsonSchema: { type: "object", additionalProperties: false, properties: props, required: Object.keys(props) }, temperature: 0, maxOutputTokens: 3000, httpOptions: { timeout: 60000 } } }));
    const parsed = extractionSchema.safeParse(JSON.parse(result.text ?? ""));
    if (!parsed.success || parsed.data.documents.length !== documentIds.length || new Set(parsed.data.documents.map((document) => document.id)).size !== documentIds.length || parsed.data.documents.some((document) => !byId.has(document.id))) return Response.json({ error: "Gemini returned invalid classified evidence." }, { status: 422 });
    const output = parsed.data;
    output.documents.forEach((document) => { const source = byId.get(document.id)!; document.filename = source.filename; });
    return Response.json({ extraction: normalizeTransferReason(output), model });
  } catch (error) {
    const failure = error instanceof GeminiServiceError ? error : geminiFailure(error, "multi_document_extraction");
    return Response.json({ error: failure.message, code: failure.code }, { status: failure.status });
  }
}
