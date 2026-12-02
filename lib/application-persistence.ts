"use client";

import type { Extraction } from "@/lib/document-verification";
import { summarySchema } from "@/lib/document-verification";
import { createClient } from "@/lib/supabase/browser";
import type { z } from "zod";

export type Status = "pending" | "approved" | "returned" | "rejected";
export type HistoryEvent = "intake" | "analysis" | "corrections" | "decision" | "archived";
export type HistoryItem = { at: string; event: HistoryEvent; decision?: Status; detail?: string };
export type StoredDocument = { id: string; filename: string; mimeType: string; sizeBytes: number; category: Extraction["documents"][number]["category"]; reference: string | null; storagePath: string | null; storageState: "pending" | "uploaded" | "failed" };
export type ApplicationRecord = { id: string; status: Status; workflowStage: number; data?: Extraction; analysis?: z.infer<typeof summarySchema>; message?: string; history: HistoryItem[]; documents: StoredDocument[]; createdAt: string; updatedAt: string; archived?: boolean };
const bucket = "application-documents";
const acceptedTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);

async function requestJson(url: string, init: RequestInit) { const response = await fetch(url, init); const body = await response.json().catch(() => ({})); if (!response.ok) throw new Error(body.error || "Unable to save this application."); return body; }
function activityFromRow(row: any): HistoryItem { const details = row.details && typeof row.details === "object" ? row.details : {}; return { at: row.created_at, event: row.event_type as HistoryEvent, decision: details.status as Status | undefined, detail: typeof details.detail === "string" ? details.detail : undefined }; }
function documentFromRow(row: any): StoredDocument { return { id: row.id, filename: row.filename, mimeType: row.mime_type, sizeBytes: Number(row.size_bytes), category: row.category, reference: row.reference, storagePath: row.storage_path, storageState: row.storage_state || "pending" }; }

export async function loadApplications(): Promise<ApplicationRecord[]> {
  const supabase = createClient(); const { data: applications, error } = await supabase.from("applications").select("*").order("updated_at", { ascending: false });
  if (error) throw new Error("Unable to load saved applications.");
  const ids = (applications || []).map((application: any) => application.id);
  const [{ data: logs, error: logsError }, { data: documents, error: documentsError }] = ids.length ? await Promise.all([supabase.from("activity_logs").select("*").in("application_id", ids).order("created_at", { ascending: true }), supabase.from("documents").select("*").in("application_id", ids).order("created_at", { ascending: true })]) : [{ data: [], error: null }, { data: [], error: null }];
  if (logsError || documentsError) throw new Error("Unable to load saved application history or documents.");
  return (applications || []).map((application: any) => ({ id: application.id, status: application.status as Status, workflowStage: application.workflow_stage, data: (application.officer_corrections?.values || application.extracted_evidence || undefined) as Extraction | undefined, analysis: (application.ai_analysis || undefined) as z.infer<typeof summarySchema> | undefined, message: application.decision_message || undefined, history: (logs || []).filter((log: any) => log.application_id === application.id).map(activityFromRow), documents: (documents || []).filter((document: any) => document.application_id === application.id).map(documentFromRow), createdAt: application.created_at, updatedAt: application.updated_at, archived: application.archived }));
}

export async function createPendingApplication() { return (await requestJson("/api/applications", { method: "POST" })).id as string; }
export async function uploadDocuments(applicationId: string, files: File[]) {
  if (!files.length || files.length > 8 || files.some((file) => !acceptedTypes.has(file.type) || !file.size || file.size > 10 * 1024 * 1024) || files.reduce((total, file) => total + file.size, 0) > 30 * 1024 * 1024) throw new Error("One or more documents are not accepted.");
  const reserved = await requestJson("/api/applications/documents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId, files: files.map((file) => ({ filename: file.name, mimeType: file.type, sizeBytes: file.size })) }) });
  const documents = reserved.documents as StoredDocument[]; const byFilename = new Map(documents.map((document) => [document.filename, document])); const supabase = createClient();
  for (const file of files) { const document = byFilename.get(file.name); if (!document) throw new Error(`Unable to reserve ${file.name}.`); if (document.storageState !== "uploaded") { const { error } = await supabase.storage.from(bucket).upload(document.storagePath!, file, { contentType: file.type, upsert: false }); if (error && !error.message.toLowerCase().includes("already exists")) throw new Error(`Unable to upload ${file.name}. Previously uploaded documents were preserved; retry to continue.`); } }
  return (await requestJson("/api/applications/documents", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId, documentIds: documents.map((document) => document.id) }) })).documents as StoredDocument[];
}
export async function removePendingDocument(applicationId: string, document: StoredDocument) { await requestJson("/api/applications/documents", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ applicationId, documentId: document.id }) }); }
export async function downloadDocument(document: StoredDocument) { if (!document.storagePath || document.storageState !== "uploaded") throw new Error("This document is not available for download."); const { data, error } = await createClient().storage.from(bucket).download(document.storagePath); if (error || !data) throw new Error("Unable to download the private document."); const objectUrl = URL.createObjectURL(data); const anchor = window.document.createElement("a"); anchor.href = objectUrl; anchor.download = document.filename; anchor.click(); URL.revokeObjectURL(objectUrl); }
export async function saveCorrections(applicationId: string, extraction: Extraction) { return requestJson("/api/applications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "corrections", applicationId, corrections: extraction }) }); }
export async function archiveApplication(applicationId: string) { await requestJson("/api/applications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "archive", applicationId }) }); }
export async function recordFinalDecision(applicationId: string, status: Exclude<Status, "pending">, message: string) { await requestJson("/api/applications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "decision", applicationId, status, message }) }); }
