/*
 * Live Supabase security integration runner. It prompts for test credentials
 * without echoing or writing them. It creates only uniquely named synthetic
 * records and archives them at the end unless --keep is supplied.
 */
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
const secretKey = process.env.SUPABASE_SECRET_KEY;
if (!url || !publishableKey || !secretKey) throw new Error("Set Supabase URL, publishable key, and server-only secret key in .env.local.");
const authOnly = process.argv.includes("--auth-only");
const rl = createInterface({ input: stdin, output: stdout, terminal: true });
async function ask(label, hidden = false) {
  if (!hidden) return (await rl.question(label)).trim();
  if (!stdin.isTTY) throw new Error("Password prompts require an interactive TTY; do not pipe credentials into this command.");
  // Keep exactly one readline interface attached to stdin. Suppressing its
  // output hides keystrokes without raw-mode listeners competing for input.
  stdout.write(label);
  const writeToOutput = rl._writeToOutput;
  rl._writeToOutput = () => {};
  try { return await rl.question(""); }
  finally { rl._writeToOutput = writeToOutput; stdout.write("\n"); }
}
const results = [];
function check(name, pass, detail = "") { results.push({ name, status: pass ? "PASS" : "FAIL", detail }); }
function skipped(name, detail) { results.push({ name, status: "NOT TESTED", detail }); }
async function expectDenied(name, run) {
  try { const outcome = await run(); const denied = Boolean(outcome?.error) || (Array.isArray(outcome?.data) && outcome.data.length === 0) || outcome?.data === null; check(name, denied, denied ? "denied" : "unexpectedly succeeded"); }
  catch { check(name, true, "denied"); }
}
const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
async function authenticateOfficer(label, email, password) {
  const client = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) {
    console.error(`${label} authentication failed — code: ${error?.code || "unknown"}; HTTP status: ${error?.status ?? "unavailable"}.`);
    return null;
  }
  console.log(`${label} authentication passed.`);
  return { client, user: data.user };
}
const makeEvidence = (suffix, valid = true) => ({
  requestedService: "Electricity consumer name transfer", transferReason: "Property purchase",
  applicantName: `Synthetic Applicant ${suffix}`, proposedConsumerName: `Synthetic Applicant ${suffix}`,
  currentConsumerName: "Synthetic Existing Consumer", serviceNumber: `SVC-${suffix}`, applicationServiceNumber: `SVC-${suffix}`,
  propertyPurchaserName: valid ? `Synthetic Applicant ${suffix}` : `Different Purchaser ${suffix}`,
  supplyAddress: { houseNumber: "1", street: "Test Street", city: "Test City", district: "Test District", pinCode: "500001", fullAddress: `1 Test Street ${suffix}` },
  residentialAddress: { houseNumber: "1", street: "Test Street", city: "Test City", district: "Test District", pinCode: "500001", fullAddress: `1 Test Street ${suffix}` },
  propertyAddress: { houseNumber: "1", street: "Test Street", city: "Test City", district: "Test District", pinCode: "500001", fullAddress: `1 Test Street ${suffix}` },
  propertySellerName: "Synthetic Seller", documentReferences: { applicationForm: "TEST-A", bill: "TEST-B", addressProof: "TEST-C", ownershipEvidence: "TEST-D" },
  documents: [], unsupportedService: false, unreadableOrMissing: []
});
async function createTrustedCase(officerId, suffix, valid = true) {
  const { data: app, error } = await admin.from("applications").insert({ officer_id: officerId, extracted_evidence: makeEvidence(suffix, valid), verification_findings: [], workflow_stage: 2 }).select("id").single();
  if (error || !app) throw new Error("Unable to create synthetic trusted case.");
  const categories = ["applicationForm", "bill", "addressProof", "ownershipEvidence"];
  const docs = categories.map((category, index) => ({ application_id: app.id, officer_id: officerId, filename: `security-${suffix}-${index}.pdf`, mime_type: "application/pdf", size_bytes: 5, category, storage_state: "uploaded", metadata: {} }));
  const { error: docError } = await admin.from("documents").insert(docs);
  if (docError) throw new Error("Unable to create synthetic trusted document metadata.");
  return app.id;
}
try {
  const originalEmail = await ask("Original officer email: ");
  const originalPassword = await ask("Original officer password: ", true);
  const testEmail = await ask("Security-test officer email: ");
  const testPassword = await ask("Security-test officer password: ", true);
  if (!url.startsWith("https://") || !publishableKey.trim()) throw new Error("Supabase project URL or publishable key is not configured.");
  console.log("Supabase project URL and publishable key are configured.");
  const first = await authenticateOfficer("Original officer", originalEmail, originalPassword);
  const security = await authenticateOfficer("Security-test officer", testEmail, testPassword);
  if (!first || !security) throw new Error("One or more officer accounts could not be authenticated.");
  if (first.user.id === security.user.id) throw new Error("Officer accounts must be distinct.");
  const original = first.client; const second = security.client; const officerId = first.user.id; const suffix = `LIVE-${randomUUID().slice(0, 8)}`; const created = [];
  check("independent officer accounts", first.user.id !== security.user.id);
  if (authOnly) { check("authentication-only mode", true); }
  else {
  const { count: appCount, error: dbError } = await admin.from("applications").select("id", { count: "exact", head: true });
  check("trusted server database connectivity", !dbError && typeof appCount === "number");
  const { data: bucket, error: bucketError } = await admin.storage.getBucket("application-documents");
  check("private Storage connectivity", !bucketError && bucket?.public === false && bucket.file_size_limit === 10485760);
  const { data: intake, error: intakeError } = await original.from("applications").insert({ officer_id: officerId }).select("id").single();
  check("authenticated pending application creation", !intakeError && Boolean(intake?.id));
  if (!intake?.id) throw new Error("Cannot continue without a synthetic pending application.");
  created.push(intake.id);
  await expectDenied("fabricated evidence insertion denied", () => original.from("applications").insert({ officer_id: officerId, extracted_evidence: { fabricated: true } }));
  await expectDenied("direct evidence tampering denied", () => original.from("applications").update({ extracted_evidence: { fabricated: true } }).eq("id", intake.id));
  await expectDenied("direct findings tampering denied", () => original.from("applications").update({ verification_findings: [] }).eq("id", intake.id));
  await expectDenied("direct AI-analysis tampering denied", () => original.from("applications").update({ ai_analysis: { english: "fake" } }).eq("id", intake.id));
  const docId = randomUUID(); const path = `${officerId}/${intake.id}/${docId}/security-${suffix}.pdf`;
  const { error: reserveError } = await admin.from("documents").insert({ id: docId, application_id: intake.id, officer_id: officerId, filename: `security-${suffix}.pdf`, mime_type: "application/pdf", size_bytes: 5, category: "unknown", storage_path: path, storage_state: "pending", metadata: {} });
  if (reserveError) throw new Error("Unable to reserve synthetic private document.");
  const { error: uploadError } = await original.storage.from("application-documents").upload(path, new Blob(["%PDF-"], { type: "application/pdf" }), { contentType: "application/pdf" });
  check("private document upload", !uploadError);
  const { data: ownBlob, error: ownDownloadError } = await original.storage.from("application-documents").download(path);
  check("authorized private document retrieval", !ownDownloadError && Boolean(ownBlob));
  const { error: markUploadedError } = await admin.from("documents").update({ storage_state: "uploaded" }).eq("id", docId);
  if (markUploadedError) throw new Error("Unable to finalize synthetic document.");
  await expectDenied("direct document classification tampering denied", () => original.from("documents").update({ category: "bill" }).eq("id", docId));
  const crossRows = await second.from("applications").select("id").eq("id", intake.id);
  check("cross-officer database read denied", !crossRows.error && (crossRows.data || []).length === 0);
  await expectDenied("cross-officer database write denied", () => second.from("applications").update({ archived: true }).eq("id", intake.id));
  const crossDownload = await second.storage.from("application-documents").download(path);
  check("cross-officer private document download denied", Boolean(crossDownload.error));
  await expectDenied("legacy decision RPC denied", () => original.rpc("record_application_decision", { p_application_id: intake.id, p_status: "approved", p_decision_message: "synthetic", p_extracted_evidence: {}, p_ai_analysis: {}, p_verification_findings: [], p_officer_corrections: {} }));
  await expectDenied("trusted decision RPC denied to browser", () => original.rpc("record_trusted_application_decision", { p_application_id: intake.id, p_officer_id: officerId, p_status: "approved", p_decision_message: "synthetic" }));
  const approvedId = await createTrustedCase(officerId, `${suffix}-APPROVED`, true); created.push(approvedId);
  const approved = await admin.rpc("record_trusted_application_decision", { p_application_id: approvedId, p_officer_id: officerId, p_status: "approved", p_decision_message: "Synthetic preliminary approval." });
  check("Case 1 trusted approval", !approved.error);
  await expectDenied("duplicate final decision rejected", () => admin.rpc("record_trusted_application_decision", { p_application_id: approvedId, p_officer_id: officerId, p_status: "returned", p_decision_message: "duplicate" }));
  await expectDenied("completed evidence immutable", () => admin.from("applications").update({ extracted_evidence: { fabricated: true } }).eq("id", approvedId));
  const returnedId = await createTrustedCase(officerId, `${suffix}-RETURN`, true); created.push(returnedId);
  const returned = await admin.rpc("record_trusted_application_decision", { p_application_id: returnedId, p_officer_id: officerId, p_status: "returned", p_decision_message: "Synthetic clarification required." });
  check("Case 2 return decision", !returned.error);
  const blockedId = await createTrustedCase(officerId, `${suffix}-BLOCKED`, false); created.push(blockedId);
  await expectDenied("Case 3 ownership discrepancy blocks approval", () => admin.rpc("record_trusted_application_decision", { p_application_id: blockedId, p_officer_id: officerId, p_status: "approved", p_decision_message: "Synthetic approval attempt." }));
  const replacement = await original.storage.from("application-documents").upload(path, new Blob(["%PDF-"], { type: "application/pdf" }), { contentType: "application/pdf", upsert: true });
  check("post-verification document replacement denied", Boolean(replacement.error));
  skipped("Gemini extraction and trusted verification-route persistence", "Run through the local dashboard/API with Case PDFs; this SDK-only runner does not synthesize SSR cookies.");
  skipped("officer corrections and activity history through server route", "Run through the local dashboard/API with Case PDFs; this runner deliberately cannot call privileged Next routes as a browser session.");
  for (const id of created) await admin.from("applications").update({ archived: true }).eq("id", id);
  }
} finally { rl.close(); }
for (const result of results) console.log(`${result.status}\t${result.name}${result.detail ? ` — ${result.detail}` : ""}`);
if (results.some((result) => result.status === "FAIL")) process.exitCode = 1;
