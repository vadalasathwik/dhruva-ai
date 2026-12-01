"use client";

import { evidenceFindings, Extraction, summarySchema } from "@/lib/document-verification";
import { createClient } from "@/lib/supabase/browser";
import type { z } from "zod";

export type Status = "pending" | "approved" | "returned" | "rejected";
export type HistoryEvent = "intake" | "analysis" | "corrections" | "decision" | "archived";
export type HistoryItem = { at: string; event: HistoryEvent; decision?: Status; detail?: string };
export type ApplicationRecord = { id: string; status: Status; workflowStage: number; data?: Extraction; analysis?: z.infer<typeof summarySchema>; message?: string; history: HistoryItem[]; createdAt: string; updatedAt: string; archived?: boolean };
type Analysis = z.infer<typeof summarySchema>;

async function officerId() {
  const { data: { user }, error } = await createClient().auth.getUser();
  if (error || !user) throw new Error("Your officer session has expired. Please sign in again.");
  return user.id;
}

function activityFromRow(row: any): HistoryItem {
  const details = row.details && typeof row.details === "object" ? row.details : {};
  return { at: row.created_at, event: row.event_type as HistoryEvent, decision: details.status as Status | undefined, detail: typeof details.detail === "string" ? details.detail : undefined };
}

export async function loadApplications(): Promise<ApplicationRecord[]> {
  const supabase = createClient();
  const { data: applications, error } = await supabase.from("applications").select("*").order("updated_at", { ascending: false });
  if (error) throw new Error("Unable to load saved applications.");
  const ids = (applications || []).map((application: any) => application.id);
  const { data: logs, error: logsError } = ids.length ? await supabase.from("activity_logs").select("*").in("application_id", ids).order("created_at", { ascending: true }) : { data: [], error: null };
  if (logsError) throw new Error("Unable to load application history.");
  return (applications || []).map((application: any) => ({
    id: application.id,
    status: application.status as Status,
    workflowStage: application.workflow_stage,
    data: (application.extracted_evidence || undefined) as Extraction | undefined,
    analysis: (application.ai_analysis || undefined) as Analysis | undefined,
    message: application.decision_message || undefined,
    history: (logs || []).filter((log: any) => log.application_id === application.id).map(activityFromRow),
    createdAt: application.created_at,
    updatedAt: application.updated_at,
    archived: application.archived,
  }));
}

export async function createPendingApplication() {
  const officer_id = await officerId();
  const supabase = createClient();
  const { data, error } = await supabase.from("applications").insert({ officer_id, status: "pending", workflow_stage: 1 }).select().single();
  if (error || !data) throw new Error("Unable to create the pending application.");
  const { error: activityError } = await supabase.from("activity_logs").insert({ application_id: data.id, officer_id, event_type: "intake", details: {} });
  if (activityError) throw new Error("Pending application was created, but its activity history could not be recorded.");
  return data.id as string;
}

export async function saveAnalysis(applicationId: string, extraction: Extraction, files: File[]) {
  const officer_id = await officerId();
  const supabase = createClient();
  const findings = evidenceFindings(extraction);
  const { error } = await supabase.from("applications").update({ workflow_stage: 2, applicant_name: extraction.applicantName, service_number: extraction.serviceNumber, extracted_evidence: extraction, verification_findings: findings }).eq("id", applicationId);
  if (error) throw new Error("Unable to save extracted evidence.");
  const metadata = extraction.documents.map((document) => {
    const file = files.find((candidate) => candidate.name === document.filename);
    return { application_id: applicationId, officer_id, filename: document.filename, mime_type: file?.type || "application/pdf", size_bytes: file?.size || 1, category: document.category, reference: document.reference, metadata: { documentId: document.id } };
  });
  if (metadata.length) {
    const { error: documentsError } = await supabase.from("documents").upsert(metadata, { onConflict: "application_id,filename" });
    if (documentsError) throw new Error("Evidence was extracted, but document metadata could not be saved.");
  }
  const { error: activityError } = await supabase.from("activity_logs").insert({ application_id: applicationId, officer_id, event_type: "analysis", details: { documentCount: metadata.length } });
  if (activityError) throw new Error("Evidence was extracted, but analysis history could not be saved.");
}

export async function saveAnalysisSummary(applicationId: string, analysis: Analysis) {
  const { error } = await createClient().from("applications").update({ ai_analysis: analysis }).eq("id", applicationId);
  if (error) throw new Error("Unable to save the AI explanation.");
}

export async function saveCorrections(applicationId: string, extraction: Extraction) {
  const officer_id = await officerId();
  const { error } = await createClient().from("applications").update({ workflow_stage: 2, applicant_name: extraction.applicantName, service_number: extraction.serviceNumber, extracted_evidence: extraction, verification_findings: evidenceFindings(extraction), officer_corrections: { confirmedAt: new Date().toISOString(), values: extraction } }).eq("id", applicationId);
  if (error) throw new Error("Unable to save officer corrections.");
  const { error: activityError } = await createClient().from("activity_logs").insert({ application_id: applicationId, officer_id, event_type: "corrections", details: {} });
  if (activityError) throw new Error("Corrections were saved, but history could not be recorded.");
}

export async function archiveApplication(applicationId: string) {
  const officer_id = await officerId();
  const supabase = createClient();
  const { error } = await supabase.from("applications").update({ archived: true }).eq("id", applicationId);
  if (error) throw new Error("Unable to archive the application.");
  const { error: activityError } = await supabase.from("activity_logs").insert({ application_id: applicationId, officer_id, event_type: "archived", details: {} });
  if (activityError) throw new Error("Application was archived, but history could not be recorded.");
}

export async function recordFinalDecision(applicationId: string, status: Exclude<Status, "pending">, message: string, extraction: Extraction, analysis: Analysis | null) {
  const { data, error } = await createClient().rpc("record_application_decision", {
    p_application_id: applicationId,
    p_status: status,
    p_decision_message: message,
    p_extracted_evidence: extraction,
    p_ai_analysis: analysis,
    p_verification_findings: evidenceFindings(extraction),
    p_officer_corrections: { finalValues: extraction },
  });
  if (error || !data) throw new Error(error?.message || "Unable to record the final decision.");
}
