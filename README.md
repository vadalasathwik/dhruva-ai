# ధృవ AI (Dhruva AI)

Dhruva AI is a Telugu-first, AI-assisted officer workflow for **preliminary scrutiny** of electricity consumer name-transfer applications following property purchase (విద్యుత్ వినియోగదారు పేరు మార్పు). It demonstrates how a field-level officer can organize document evidence, identify discrepancies, and record a human decision without treating an AI output as an official determination.

> This is a demonstration of preliminary document scrutiny, not an official government service. It does not establish ownership, document authenticity, eligibility, or a statutory title transfer outcome.

## Problem and target users

Property-purchase name-transfer requests often arrive as a set of documents whose facts must be compared carefully: an application, electricity bill, address proof, and property evidence. The target user is a government or utility field-level officer who needs a simple, bilingual workspace to review that evidence consistently while retaining responsibility for every final decision.

## Officer workflow

1. **Application intake** — the officer uploads one or more PDF, JPG, JPEG, or PNG files through a single control. Files are saved to private officer-scoped Storage and a pending application is created.
2. **Evidence verification** — Gemini classifies the documents and extracts structured facts. Deterministic rules compare service numbers, names, addresses, required-document completeness, and transfer reason. Officers can correct extracted values and confirm findings.
3. **Final decision** — an AI assessment and editable applicant-facing message assist the officer. The officer, not AI, chooses preliminary approval, return for correction, or rejection. Approval is blocked when critical deterministic rules do not match.

The dashboard presents real application totals and prioritizes pending records that contain unresolved critical evidence with a **Needs attention / శ్రద్ధ అవసరం** marker.

## AI assistance and human authority

- Gemini performs document-content classification, structured extraction, a bilingual evidence explanation, and a concise final assessment.
- Gemini inputs are untrusted. Extraction and summaries are Zod-validated before use.
- Deterministic rules, not a model claim, control approval readiness.
- Officers can correct values, review findings, edit decision messages, and make the final decision.
- Address matches never prove ownership or document authenticity.

## Architecture

- **Next.js App Router** provides the officer dashboard, login page, protected route handlers, and Next 16 `proxy.ts` session refresh/protection.
- **Supabase Auth** provides officer email/password authentication with official SSR cookie clients. Public registration is not implemented.
- **Supabase PostgreSQL** persists applications, document metadata, AI evidence, verification findings, corrections, decisions, and append-only activity history.
- **Row Level Security** scopes all database rows to the authenticated officer.
- **Supabase Storage** uses the private `application-documents` bucket. Objects are stored at `officer_id/application_id/document_id/filename`; no public URLs are created.
- **Google Gemini** is called only from server-side route handlers. The API key never enters browser code.
- **Private Storage verification** authorizes application/document IDs, downloads objects server-side, verifies file signature/type/size, then sends their contents to Gemini.

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Copy `.env.example` to `.env.local` and populate values from your Gemini and Supabase projects:

   ```bash
   cp .env.example .env.local
   ```

3. Apply the SQL migrations in order through the Supabase Dashboard **SQL Editor**:

   1. [20261201130000_application_persistence.sql](supabase/migrations/20261201130000_application_persistence.sql)
   2. [20261201140000_private_application_documents.sql](supabase/migrations/20261201140000_private_application_documents.sql)
   3. [20261201150000_harden_final_decision.sql](supabase/migrations/20261201150000_harden_final_decision.sql)
   4. [20261201160000_trusted_evidence_persistence.sql](supabase/migrations/20261201160000_trusted_evidence_persistence.sql)
   5. [20261201170000_grant_trusted_persistence_role.sql](supabase/migrations/20261201170000_grant_trusted_persistence_role.sql)
   6. [20261201180000_lock_verified_storage_objects.sql](supabase/migrations/20261201180000_lock_verified_storage_objects.sql)

4. Create an officer email/password account in Supabase Auth; do not enable public registration for this MVP.
5. Run `npm run dev`, open `http://localhost:3000`, sign in, and use only the synthetic fixtures in `test-documents`.

Required environment variable names:

```bash
GEMINI_API_KEY=
GEMINI_MODEL=
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=
```

Never commit real credentials. `SUPABASE_SECRET_KEY` must be a Supabase Secret Key
(`sb_secret_…`) or legacy service-role key obtained from **Supabase Dashboard →
Project Settings → API**. Keep it server-only: do not prefix it with
`NEXT_PUBLIC_`, place it in `.env.local` (and the deployment provider's encrypted
environment settings), or expose it in logs. Dhruva uses it only after validating
the cookie-authenticated officer and exact application/document ownership; browser
clients continue to use only the publishable key.

## Synthetic demonstrations

- **Case 1 — consistent evidence:** all four documents classify correctly; critical rules support preliminary approval.
- **Case 2 — residential discrepancy:** the residential-address discrepancy is identified and a correction message is generated; the officer returns it for clarification.
- **Case 3 — ownership discrepancy:** purchaser/ownership evidence does not meet the deterministic approval conditions; preliminary approval is blocked.

## Verification status

The following local results were verified for the release candidate on 2 December 2026:

- Static regression suite: **8/8 passed**.
- Authenticated Supabase security integration suite: **22 passed, zero failures**.
- Browser workflow testing processed all three synthetic cases with Gemini and the officer dashboard.
- Current dashboard records: **six applications** — two approved, three returned, one rejected, and zero pending. Earlier records remain available.

Expected synthetic outcomes:

| Case | Evidence outcome | Officer outcome |
| --- | --- | --- |
| Case 1 | Consistent application, bill, address, and purchase evidence | Preliminary approval can be recorded |
| Case 2 | Residential-address discrepancy requiring clarification | Return with a correction message |
| Case 3 | Ownership/purchaser discrepancy | Approval is blocked; the officer records an evidence-based decision |

Corrections are stored separately from Gemini-extracted evidence and recorded in application history. Completed applications are read-only apart from permitted archive and authorized private-document download actions.

## Security and boundaries

- Dashboard and Gemini APIs require an authenticated Supabase officer session.
- Application rows, metadata, activity logs, and Storage objects are officer-scoped with RLS policies.
- Completed decision evidence is immutable; archive and authorized download remain available.
- Final decisions use an atomic database RPC with server-side approval-blocking checks derived from saved evidence/document classifications, not client-submitted readiness fields, plus duplicate-decision prevention.
- File count, individual size, total size, allowed MIME metadata, and actual PDF/JPEG/PNG signatures are validated.
- Sanitized error handling avoids logging credentials and uploaded content.
- `.env*`, build output, logs, private-upload paths, and ordinary documents are ignored by Git. Only synthetic fixtures under `test-documents` are tracked.

## Proposed impact measures

These are proposed evaluation metrics, not measured production results:

- Median officer review time per application before/after guided evidence extraction.
- Percentage of returned cases with a specific, evidence-based correction message.
- Rate of service-number or purchaser-evidence discrepancies detected before final officer decision.
- Officer-reported usability and Telugu-language comprehension scores.
- Rework rate after preliminary scrutiny.

## Known limitations

- This MVP has no government-system integration, production authorization model, audit export, document retention policy, or statutory workflow validation.
- Gemini results can be incomplete or incorrect; officers must review all evidence.
- Files are private but are not encrypted by this application beyond Supabase platform controls.
- No service is deployed yet, and no performance or impact metrics have been measured in live operations.

## Deployment instructions

Deployment is intentionally manual. Before creating a Vercel project, confirm that all six SQL migrations above have been applied to the target Supabase project and run the local checks:

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

In Vercel, import this private GitHub repository and configure the same variable **names** shown above in the Production environment. Do not copy `.env.local` into the repository or expose `GEMINI_API_KEY` or `SUPABASE_SECRET_KEY` to the browser. Set the Supabase Auth Site URL and allowed redirect URLs to the final Vercel HTTPS URL, then deploy manually from the Vercel dashboard. After deployment, repeat the Case 1–3 synthetic workflow and the two-officer isolation checks before accepting real use.
