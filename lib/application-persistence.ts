"use client";

import { evidenceFindings, Extraction, summarySchema } from "@/lib/document-verification";
import { createClient } from "@/lib/supabase/browser";
import type { z } from "zod";

export type Status = "pending" | "approved" | "returned" | "rejected";
export type HistoryEvent = "intake" | "analysis" | "corrections" | "decision" | "archived";
export type HistoryItem = { at: string; event: HistoryEvent; decision?: Status; detail?: string };
export type StoredDocument = { id: string; filename: string; mimeType: string; sizeBytes: number; category: Extraction["documents"][number]["category"]; reference: string | null; storagePath: string | null; storageState: "pending" | "uploaded" | "failed" };
export type ApplicationRecord = { id: string; status: Status; workflowStage: number; data?: Extraction; analysis?: z.infer<typeof summarySchema>; message?: string; history: HistoryItem[]; documents: StoredDocument[]; createdAt: string; updatedAt: string; archived?: boolean };
type Analysis = z.infer<typeof summarySchema>;
const bucket = "application-documents";
const acceptedTypes = new Set(["application/pdf", "image/jpeg", "image/png"]);

async function officerId() { const { data: { user }, error } = await createClient().auth.getUser(); if (error || !user) throw new Error("Your officer session has expired. Please sign in again."); return user.id; }
function safeFilename(filename: string) { return filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 160) || "document"; }
function activityFromRow(row: any): HistoryItem { const details = row.details && typeof row.details === "object" ? row.details : {}; return { at: row.created_at, event: row.event_type as HistoryEvent, decision: details.status as Status | undefined, detail: typeof details.detail === "string" ? details.detail : undefined }; }
function documentFromRow(row: any): StoredDocument { return { id: row.id, filename: row.filename, mimeType: row.mime_type, sizeBytes: Number(row.size_bytes), category: row.category, reference: row.reference, storagePath: row.storage_path, storageState: row.storage_state || "pending" }; }

export async function loadApplications(): Promise<ApplicationRecord[]> {
  const supabase = createClient(); const { data: applications, error } = await supabase.from("applications").select("*").order("updated_at", { ascending: false });
  if (error) throw new Error("Unable to load saved applications.");
  const ids = (applications || []).map((application: any) => application.id);
  const [{ data: logs, error: logsError }, { data: documents, error: documentsError }] = ids.length ? await Promise.all([supabase.from("activity_logs").select("*").in("application_id", ids).order("created_at", { ascending: true }), supabase.from("documents").select("*").in("application_id", ids).order("created_at", { ascending: true })]) : [{ data: [], error: null }, { data: [], error: null }];
  if (logsError || documentsError) throw new Error("Unable to load saved application history or documents.");
  return (applications || []).map((application: any) => ({ id: application.id, status: application.status as Status, workflowStage: application.workflow_stage, data: (application.extracted_evidence || undefined) as Extraction | undefined, analysis: (application.ai_analysis || undefined) as Analysis | undefined, message: application.decision_message || undefined, history: (logs || []).filter((log: any) => log.application_id === application.id).map(activityFromRow), documents: (documents || []).filter((document: any) => document.application_id === application.id).map(documentFromRow), createdAt: application.created_at, updatedAt: application.updated_at, archived: application.archived }));
}

export async function createPendingApplication() { const officer_id = await officerId(); const supabase = createClient(); const { data, error } = await supabase.from("applications").insert({ officer_id, status: "pending", workflow_stage: 1 }).select().single(); if (error || !data) throw new Error("Unable to create the pending application."); const { error: activityError } = await supabase.from("activity_logs").insert({ application_id: data.id, officer_id, event_type: "intake", details: {} }); if (activityError) throw new Error("Pending application was created, but its activity history could not be recorded."); return data.id as string; }

async function createOrReuseDocument(applicationId: string, file: File, officer: string): Promise<StoredDocument> {
  if (!acceptedTypes.has(file.type) || !file.size || file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is not an accepted document.`);
  const supabase = createClient(); const { data: existing, error: lookupError } = await supabase.from("documents").select("*").eq("application_id", applicationId).eq("filename", file.name).maybeSingle();
  if (lookupError) throw new Error("Unable to inspect saved document metadata.");
  if (existing?.storage_state === "uploaded" && existing.storage_path) return documentFromRow(existing);
  let row = existing;
  if (!row) { const { data, error } = await supabase.from("documents").insert({ application_id: applicationId, officer_id: officer, filename: file.name, mime_type: file.type, size_bytes: file.size, category: "unknown", metadata: {} }).select().single(); if (error || !data) throw new Error(`Unable to create metadata for ${file.name}.`); row = data; }
  const storagePath = row.storage_path || `${officer}/${applicationId}/${row.id}/${safeFilename(file.name)}`;
  const { data: saved, error: pathError } = await supabase.from("documents").update({ storage_path: storagePath, storage_state: "pending", mime_type: file.type, size_bytes: file.size }).eq("id", row.id).select().single();
  if (pathError || !saved) throw new Error(`Unable to reserve storage for ${file.name}.`); return documentFromRow(saved);
}

export async function uploadDocuments(applicationId: string, files: File[]) {
  if (!files.length || files.length > 8) throw new Error("Select between one and eight documents."); if (files.reduce((total, file) => total + file.size, 0) > 30 * 1024 * 1024) throw new Error("Total document size must not exceed 30 MB.");
  const officer = await officerId(); const supabase = createClient(); const completed: StoredDocument[] = [];
  for (const file of files) {
    const document = await createOrReuseDocument(applicationId, file, officer);
    if (document.storageState !== "uploaded") {
      const { error: uploadError } = await supabase.storage.from(bucket).upload(document.storagePath!, file, { contentType: file.type, upsert: false });
      if (uploadError && !uploadError.message.toLowerCase().includes("already exists")) { await supabase.from("documents").update({ storage_state: "failed" }).eq("id", document.id); throw new Error(`Unable to upload ${file.name}. Previously uploaded documents were preserved; retry to continue.`); }
      const { data: uploaded, error: stateError } = await supabase.from("documents").update({ storage_state: "uploaded" }).eq("id", document.id).select().single();
      if (stateError || !uploaded) throw new Error(`${file.name} uploaded, but its metadata could not be finalized. Retry to continue.`); completed.push(documentFromRow(uploaded));
    } else completed.push(document);
  }
  return completed;
}

export async function removePendingDocument(document: StoredDocument) { if (document.storagePath) { const { error } = await createClient().storage.from(bucket).remove([document.storagePath]); if (error) throw new Error("Unable to remove the private document."); } const { error } = await createClient().from("documents").delete().eq("id", document.id); if (error) throw new Error("Unable to remove document metadata."); }
export async function downloadDocument(document: StoredDocument) { if (!document.storagePath || document.storageState !== "uploaded") throw new Error("This document is not available for download."); const { data, error } = await createClient().storage.from(bucket).download(document.storagePath); if (error || !data) throw new Error("Unable to download the private document."); const objectUrl = URL.createObjectURL(data); const anchor = window.document.createElement("a"); anchor.href = objectUrl; anchor.download = document.filename; anchor.click(); URL.revokeObjectURL(objectUrl); }

export async function saveAnalysis(applicationId: string, extraction: Extraction) { const officer_id = await officerId(); const supabase = createClient(); const findings = evidenceFindings(extraction); const { error } = await supabase.from("applications").update({ workflow_stage: 2, applicant_name: extraction.applicantName, service_number: extraction.serviceNumber, extracted_evidence: extraction, verification_findings: findings }).eq("id", applicationId); if (error) throw new Error("Unable to save extracted evidence."); for (const document of extraction.documents) { const { error: documentError } = await supabase.from("documents").update({ category: document.category, reference: document.reference, metadata: { documentId: document.id } }).eq("id", document.id).eq("application_id", applicationId); if (documentError) throw new Error("Evidence was extracted, but document classification could not be saved."); } const { error: activityError } = await supabase.from("activity_logs").insert({ application_id: applicationId, officer_id, event_type: "analysis", details: { documentCount: extraction.documents.length } }); if (activityError) throw new Error("Evidence was extracted, but analysis history could not be saved."); }
export async function saveAnalysisSummary(applicationId: string, analysis: Analysis) { const { error } = await createClient().from("applications").update({ ai_analysis: analysis }).eq("id", applicationId); if (error) throw new Error("Unable to save the AI explanation."); }
export async function saveCorrections(applicationId: string, extraction: Extraction) { const officer_id = await officerId(); const { error } = await createClient().from("applications").update({ workflow_stage: 2, applicant_name: extraction.applicantName, service_number: extraction.serviceNumber, extracted_evidence: extraction, verification_findings: evidenceFindings(extraction), officer_corrections: { confirmedAt: new Date().toISOString(), values: extraction } }).eq("id", applicationId); if (error) throw new Error("Unable to save officer corrections."); const { error: activityError } = await createClient().from("activity_logs").insert({ application_id: applicationId, officer_id, event_type: "corrections", details: {} }); if (activityError) throw new Error("Corrections were saved, but history could not be recorded."); }
export async function archiveApplication(applicationId: string) { const officer_id = await officerId(); const supabase = createClient(); const { error } = await supabase.from("applications").update({ archived: true }).eq("id", applicationId); if (error) throw new Error("Unable to archive the application."); const { error: activityError } = await supabase.from("activity_logs").insert({ application_id: applicationId, officer_id, event_type: "archived", details: {} }); if (activityError) throw new Error("Application was archived, but history could not be recorded."); }
export async function recordFinalDecision(applicationId: string, status: Exclude<Status, "pending">, message: string, extraction: Extraction, analysis: Analysis | null) { const { data, error } = await createClient().rpc("record_application_decision", { p_application_id: applicationId, p_status: status, p_decision_message: message, p_extracted_evidence: extraction, p_ai_analysis: analysis, p_verification_findings: evidenceFindings(extraction), p_officer_corrections: { finalValues: extraction } }); if (error || !data) throw new Error(error?.message || "Unable to record the final decision."); }
