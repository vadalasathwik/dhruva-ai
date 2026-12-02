import "server-only";

import { evidenceFindings, extractionSchema, type Extraction, summarySchema } from "@/lib/document-verification";
import { createAdminClient } from "@/lib/supabase/admin";

const acceptedTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);
const maxFile = 10 * 1024 * 1024;
const maxTotal = 30 * 1024 * 1024;
const bucket = "application-documents";

type SavedDocument = { id: string; application_id: string; officer_id: string; filename: string; mime_type: string; size_bytes: number; storage_path: string | null; storage_state: string; updated_at: string };
const safeFilename = (filename: string) => filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 160) || "document";

function signature(bytes: Uint8Array) {
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return "application/pdf";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes.slice(0, 8).every((value, index) => value === [137, 80, 78, 71, 13, 10, 26, 10][index])) return "image/png";
  return null;
}

export async function ownedPendingApplication(officerId: string, applicationId: string) {
  const admin = createAdminClient();
  const { data, error } = await admin.from("applications").select("id, officer_id, status, updated_at, extracted_evidence").eq("id", applicationId).maybeSingle();
  if (error || !data || data.officer_id !== officerId || data.status !== "pending") throw new Error("This pending application is unavailable.");
  return { admin, application: data };
}

export async function ownedDocuments(officerId: string, applicationId: string, documentIds: string[]) {
  const { admin } = await ownedPendingApplication(officerId, applicationId);
  const { data, error } = await admin.from("documents").select("id, application_id, officer_id, filename, mime_type, size_bytes, storage_path, storage_state, updated_at").eq("application_id", applicationId).in("id", documentIds);
  const documents = (data || []) as SavedDocument[];
  if (error || documents.length !== documentIds.length || documents.some((document) => document.officer_id !== officerId || document.application_id !== applicationId)) throw new Error("One or more saved documents are unavailable or unauthorized.");
  return { admin, documents };
}

export async function persistVerifiedAnalysis(officerId: string, applicationId: string, documents: SavedDocument[], extraction: Extraction) {
  const { admin, application } = await ownedPendingApplication(officerId, applicationId);
  const { data: current, error: currentError } = await admin.from("documents").select("id, updated_at, storage_state, storage_path").eq("application_id", applicationId).in("id", documents.map((document) => document.id));
  if (currentError || !current || current.length !== documents.length || current.some((document) => {
    const original = documents.find((item) => item.id === document.id);
    return !original || document.updated_at !== original.updated_at || document.storage_state !== "uploaded" || document.storage_path !== original.storage_path;
  })) throw new Error("Documents changed while analysis was running. Retry the analysis.");
  const normalized = extractionSchema.parse(extraction);
  const update = await admin.from("applications").update({ workflow_stage: 2, applicant_name: normalized.applicantName, service_number: normalized.serviceNumber, extracted_evidence: normalized, verification_findings: evidenceFindings(normalized) }).eq("id", applicationId).eq("officer_id", officerId).eq("status", "pending").eq("updated_at", application.updated_at);
  if (update.error) throw new Error("Application changed while analysis was running. Retry the analysis.");
  for (const document of normalized.documents) {
    const write = await admin.from("documents").update({ category: document.category, reference: document.reference, metadata: { documentId: document.id } }).eq("id", document.id).eq("application_id", applicationId).eq("officer_id", officerId).eq("storage_state", "uploaded");
    if (write.error) throw new Error("Verified classifications could not be saved.");
  }
  const log = await admin.from("activity_logs").insert({ application_id: applicationId, officer_id: officerId, event_type: "analysis", details: { documentCount: normalized.documents.length } });
  if (log.error) throw new Error("Verified analysis history could not be saved.");
}

export async function persistSummary(officerId: string, applicationId: string, summary: unknown) {
  const parsed = summarySchema.parse(summary);
  const { admin, application } = await ownedPendingApplication(officerId, applicationId);
  if (!application.extracted_evidence) throw new Error("Analyze the saved documents before requesting a summary.");
  const { error } = await admin.from("applications").update({ ai_analysis: parsed }).eq("id", applicationId).eq("officer_id", officerId).eq("status", "pending").eq("updated_at", application.updated_at);
  if (error) throw new Error("Application changed while the summary was generated. Retry the summary.");
}

export async function reserveDocuments(officerId: string, applicationId: string, files: Array<{ filename: string; mimeType: string; sizeBytes: number }>) {
  if (!files.length || files.length > 8 || files.some((file) => !file.filename || !acceptedTypes.has(file.mimeType) || !Number.isInteger(file.sizeBytes) || file.sizeBytes < 1 || file.sizeBytes > maxFile) || files.reduce((sum, file) => sum + file.sizeBytes, 0) > maxTotal) throw new Error("Invalid document metadata.");
  const { admin } = await ownedPendingApplication(officerId, applicationId);
  const { data: existing, error: existingError } = await admin.from("documents").select("id, filename, mime_type, size_bytes, storage_path, storage_state").eq("application_id", applicationId).eq("officer_id", officerId);
  if (existingError || (existing || []).length + files.filter((file) => !(existing || []).some((document) => document.filename === file.filename)).length > 8) throw new Error("This application cannot contain more than eight documents.");
  const rows: SavedDocument[] = [];
  for (const file of files) {
    let row = (existing || []).find((document) => document.filename === file.filename) as SavedDocument | undefined;
    if (row?.storage_state === "uploaded") { rows.push(row); continue; }
    if (!row) {
      const { data, error } = await admin.from("documents").insert({ application_id: applicationId, officer_id: officerId, filename: file.filename, mime_type: file.mimeType, size_bytes: file.sizeBytes, category: "unknown", metadata: {} }).select("*").single();
      if (error || !data) throw new Error(`Unable to reserve ${file.filename}.`);
      row = data as SavedDocument;
    }
    const storagePath = `${officerId}/${applicationId}/${row.id}/${safeFilename(file.filename)}`;
    const { data, error } = await admin.from("documents").update({ mime_type: file.mimeType, size_bytes: file.sizeBytes, storage_path: storagePath, storage_state: "pending" }).eq("id", row.id).eq("officer_id", officerId).select("*").single();
    if (error || !data) throw new Error(`Unable to reserve private storage for ${file.filename}.`);
    rows.push(data as SavedDocument);
  }
  return rows;
}

export async function completeDocuments(officerId: string, applicationId: string, documentIds: string[]) {
  if (!documentIds.length || documentIds.length > 8 || new Set(documentIds).size !== documentIds.length) throw new Error("Invalid document completion request.");
  const { admin, documents } = await ownedDocuments(officerId, applicationId, documentIds);
  let total = 0;
  for (const document of documents) {
    if (!document.storage_path || !document.storage_path.startsWith(`${officerId}/${applicationId}/${document.id}/`)) throw new Error("A reserved document path is invalid.");
    const { data: blob, error } = await admin.storage.from(bucket).download(document.storage_path);
    if (error || !blob) throw new Error(`Private upload for ${document.filename} was not found.`);
    const bytes = new Uint8Array(await blob.arrayBuffer()); const type = signature(bytes); total += bytes.byteLength;
    if (!type || type !== document.mime_type || bytes.byteLength !== Number(document.size_bytes) || bytes.byteLength > maxFile || total > maxTotal) throw new Error(`Private upload for ${document.filename} failed server-side validation.`);
  }
  const { error } = await admin.from("documents").update({ storage_state: "uploaded" }).in("id", documentIds).eq("application_id", applicationId).eq("officer_id", officerId);
  if (error) throw new Error("Uploaded document metadata could not be finalized.");
  return documents.map((document) => ({ ...document, storage_state: "uploaded" }));
}
