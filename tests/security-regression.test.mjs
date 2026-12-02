import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const verifyRoute = readFileSync("app/api/verify-documents/route.ts", "utf8");
const applicationsRoute = readFileSync("app/api/applications/route.ts", "utf8");
const documentsRoute = readFileSync("app/api/applications/documents/route.ts", "utf8");
const trustedPersistence = readFileSync("lib/trusted-persistence.ts", "utf8");
const adminClient = readFileSync("lib/supabase/admin.ts", "utf8");
const storageMigration = readFileSync("supabase/migrations/20261201140000_private_application_documents.sql", "utf8");
const trustedMigration = readFileSync("supabase/migrations/20261201160000_trusted_evidence_persistence.sql", "utf8");
const trustedRoleMigration = readFileSync("supabase/migrations/20261201170000_grant_trusted_persistence_role.sql", "utf8");
const storageLockMigration = readFileSync("supabase/migrations/20261201180000_lock_verified_storage_objects.sql", "utf8");
const liveRunner = readFileSync("tests/live-supabase-integration.mjs", "utf8");

test("static: privileged persistence is server-only and requires an authenticated officer", () => {
  assert.match(adminClient, /import "server-only"/);
  assert.match(adminClient, /SUPABASE_SECRET_KEY/);
  assert.match(verifyRoute, /getAuthenticatedUser/);
  assert.match(verifyRoute, /ownedDocuments\(user\.id/);
  assert.match(trustedPersistence, /ownedPendingApplication/);
  assert.match(trustedPersistence, /officer_id !== officerId/);
  assert.match(trustedRoleMigration, /grant select, insert, update on public\.applications to service_role/);
  assert.match(trustedRoleMigration, /grant select, insert, update, delete on public\.documents to service_role/);
});

test("static: clients cannot directly create fabricated evidence or classifications", () => {
  assert.match(trustedMigration, /revoke all on public\.applications from authenticated/);
  assert.match(trustedMigration, /revoke all on public\.documents from authenticated/);
  assert.match(trustedMigration, /grant insert \(officer_id\) on public\.applications to authenticated/);
  assert.match(trustedMigration, /grant update \(archived\) on public\.applications to authenticated/);
  assert.match(verifyRoute, /persistVerifiedAnalysis/);
  assert.match(trustedPersistence, /extractionSchema\.parse\(extraction\)/);
  assert.match(trustedPersistence, /category: document\.category/);
});

test("static: document metadata and upload completion are authorized server-side", () => {
  assert.match(documentsRoute, /getAuthenticatedUser/);
  assert.match(documentsRoute, /reserveDocuments\(user\.id/);
  assert.match(documentsRoute, /completeDocuments\(user\.id/);
  assert.match(trustedPersistence, /signature\(bytes\)/);
  assert.match(trustedPersistence, /bytes\.byteLength !== Number\(document\.size_bytes\)/);
  assert.match(trustedPersistence, /storage_state: "uploaded"/);
});

test("static: client approval payloads cannot alter evidence or approval readiness", () => {
  assert.match(trustedMigration, /revoke all on function public\.record_application_decision/);
  assert.match(trustedMigration, /record_trusted_application_decision/);
  assert.match(trustedMigration, /grant execute.*to service_role/);
  assert.match(trustedMigration, /evidence := saved_application\.extracted_evidence/);
  assert.match(trustedMigration, /required_categories <> 4/);
  assert.match(applicationsRoute, /p_officer_id: user\.id/);
  assert.doesNotMatch(applicationsRoute, /p_extracted_evidence/);
  assert.doesNotMatch(applicationsRoute, /p_verification_findings/);
});

test("static: corrections remain separate from trusted AI evidence", () => {
  assert.match(applicationsRoute, /documents: original\.documents/);
  assert.match(applicationsRoute, /documentReferences: original\.documentReferences/);
  assert.match(applicationsRoute, /officer_corrections/);
  assert.match(applicationsRoute, /event_type: "corrections"/);
});

test("static: completed records remain immutable and decisions remain atomic", () => {
  assert.match(storageMigration, /documents_guard_finalized_application/);
  assert.match(trustedMigration, /status = 'pending' and decision_recorded_at is null/);
  assert.match(trustedMigration, /for update/);
  assert.match(trustedMigration, /event_type, details\)\s*values \(p_application_id, p_officer_id, 'decision'/s);
});

test("static: private storage remains officer/application/document scoped", () => {
  assert.match(storageMigration, /public = false/);
  assert.match(storageMigration, /d\.id::text = \(storage\.foldername\(name\)\)\[3\]/);
  assert.match(storageMigration, /a\.status = 'pending'/);
  assert.match(storageLockMigration, /d\.storage_state in \('pending', 'failed'\)/);
  assert.match(storageLockMigration, /a\.extracted_evidence is null/);
});

test("static: live runner uses sequential hidden password prompts and reports officer-specific failures", () => {
  assert.match(liveRunner, /const authOnly = process\.argv\.includes\("--auth-only"\)/);
  assert.match(liveRunner, /rl\._writeToOutput = \(\) => \{\}/);
  assert.doesNotMatch(liveRunner, /setRawMode/);
  assert.match(liveRunner, /\$\{label\} authentication failed/);
  assert.match(liveRunner, /authenticateOfficer\("Original officer"/);
  assert.match(liveRunner, /authenticateOfficer\("Security-test officer"/);
  assert.match(liveRunner, /email, password/);
  assert.match(liveRunner, /return \(await rl\.question\(label\)\)\.trim\(\)/);
});
