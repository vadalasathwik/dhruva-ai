import { extractionSchema } from "@/lib/document-verification";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/supabase/server";
import { ownedPendingApplication } from "@/lib/trusted-persistence";

export async function POST() {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.from("applications").insert({ officer_id: user.id }).select("id").single();
    if (error || !data) throw new Error("Unable to create the pending application.");
    const { error: logError } = await admin.from("activity_logs").insert({ application_id: data.id, officer_id: user.id, event_type: "intake", details: {} });
    if (logError) throw new Error("Pending application was created, but history could not be recorded.");
    return Response.json({ id: data.id });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to create the pending application." }, { status: 500 }); }
}

export async function PATCH(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body: unknown = await request.json(); const action = typeof (body as any)?.action === "string" ? (body as any).action : "";
    const applicationId = typeof (body as any)?.applicationId === "string" ? (body as any).applicationId : "";
    if (!applicationId) return Response.json({ error: "A saved application is required." }, { status: 400 });
    if (action === "archive") {
      const admin = createAdminClient();
      const { data: application } = await admin.from("applications").select("id, officer_id, archived").eq("id", applicationId).maybeSingle();
      if (!application || application.officer_id !== user.id) return Response.json({ error: "This application is unavailable." }, { status: 403 });
      if (!application.archived) {
        const { error } = await admin.from("applications").update({ archived: true }).eq("id", applicationId).eq("officer_id", user.id);
        if (error) throw new Error("Unable to archive the application.");
        await admin.from("activity_logs").insert({ application_id: applicationId, officer_id: user.id, event_type: "archived", details: {} });
      }
      return Response.json({ ok: true });
    }
    if (action === "corrections") {
      const proposed = extractionSchema.parse((body as any).corrections);
      const { admin, application } = await ownedPendingApplication(user.id, applicationId);
      const original = extractionSchema.parse(application.extracted_evidence);
      // Corrections are officer annotations only. They retain server-classified
      // document sources and can never influence the trusted approval evidence.
      const corrections = { ...proposed, documents: original.documents, documentReferences: original.documentReferences };
      const { error } = await admin.from("applications").update({ officer_corrections: { confirmedAt: new Date().toISOString(), values: corrections } }).eq("id", applicationId).eq("officer_id", user.id).eq("status", "pending");
      if (error) throw new Error("Unable to save officer corrections.");
      const { error: logError } = await admin.from("activity_logs").insert({ application_id: applicationId, officer_id: user.id, event_type: "corrections", details: {} });
      if (logError) throw new Error("Corrections were saved, but history could not be recorded.");
      return Response.json({ corrections });
    }
    if (action === "decision") {
      const status = (body as any).status; const message = typeof (body as any).message === "string" ? (body as any).message : "";
      if (!["approved", "returned", "rejected"].includes(status) || !message.trim()) return Response.json({ error: "A decision and message are required." }, { status: 400 });
      await ownedPendingApplication(user.id, applicationId);
      const admin = createAdminClient();
      const { error } = await admin.rpc("record_trusted_application_decision", { p_application_id: applicationId, p_officer_id: user.id, p_status: status, p_decision_message: message.trim() });
      if (error) return Response.json({ error: error.message }, { status: error.code === "23514" ? 422 : 409 });
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Unsupported application operation." }, { status: 400 });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to update this application." }, { status: 400 }); }
}
