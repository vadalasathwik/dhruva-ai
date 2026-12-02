import { getAuthenticatedUser } from "@/lib/supabase/server";
import { completeDocuments, ownedDocuments, reserveDocuments } from "@/lib/trusted-persistence";
import { createAdminClient } from "@/lib/supabase/admin";

const serialize = (document: any) => ({ id: document.id, filename: document.filename, mimeType: document.mime_type, sizeBytes: Number(document.size_bytes), category: document.category || "unknown", reference: document.reference || null, storagePath: document.storage_path || null, storageState: document.storage_state });

export async function POST(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body = await request.json(); const applicationId = typeof body?.applicationId === "string" ? body.applicationId : "";
    const files = Array.isArray(body?.files) ? body.files.filter((file: unknown): file is { filename: string; mimeType: string; sizeBytes: number } => Boolean(file) && typeof (file as any).filename === "string" && typeof (file as any).mimeType === "string" && typeof (file as any).sizeBytes === "number") : [];
    const documents = await reserveDocuments(user.id, applicationId, files);
    return Response.json({ documents: documents.map(serialize) });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to reserve documents." }, { status: 400 }); }
}

export async function PATCH(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body = await request.json(); const applicationId = typeof body?.applicationId === "string" ? body.applicationId : "";
    const documentIds = Array.isArray(body?.documentIds) ? body.documentIds.filter((id: unknown): id is string => typeof id === "string") : [];
    const documents = await completeDocuments(user.id, applicationId, documentIds);
    return Response.json({ documents: documents.map(serialize) });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to finalize uploads." }, { status: 422 }); }
}

export async function DELETE(request: Request) {
  const user = await getAuthenticatedUser();
  if (!user) return Response.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body = await request.json(); const applicationId = typeof body?.applicationId === "string" ? body.applicationId : "";
    const documentId = typeof body?.documentId === "string" ? body.documentId : "";
    const { documents } = await ownedDocuments(user.id, applicationId, [documentId]); const document = documents[0];
    if (document.storage_path) {
      const { error } = await createAdminClient().storage.from("application-documents").remove([document.storage_path]);
      if (error) throw new Error("Unable to remove the private document.");
    }
    const { error } = await createAdminClient().from("documents").delete().eq("id", documentId).eq("application_id", applicationId).eq("officer_id", user.id);
    if (error) throw new Error("Unable to remove document metadata.");
    return Response.json({ ok: true });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Unable to remove the document." }, { status: 400 }); }
}
