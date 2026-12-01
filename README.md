# ధృవ AI (Dhruva AI)

Telugu-first AI-assisted officer workflow for preliminary scrutiny of electricity consumer name-transfer requests following a property purchase (విద్యుత్ వినియోగదారు పేరు మార్పు). It is a local MVP, not an official decision system.

## Features

- Responsive Telugu/English officer dashboard; Telugu is the default.
- A single multi-file intake control for PDF, JPG, JPEG, and PNG documents.
- Server-side Gemini classification of application forms, electricity bills, address proofs, ownership evidence, and unknown documents.
- Zod-validated fact extraction, document references, missing/duplicate recognition, and deterministic verification rules.
- AI evidence explanation and bilingual final assessment. Officers retain final approve, return, and reject decisions.
- Synthetic/demo application records, statistics, recent applications, activity history, archive, and copy-message actions stored locally. Uploaded files and real document contents are never stored in local storage.
- Supabase email/password officer authentication with server-readable SSR cookies, protected dashboard/API routes, and no public registration flow.

## Architecture

- Next.js App Router front end and route handlers.
- `app/api/verify-documents` validates uploads and submits untrusted document content to Gemini from the server only.
- `app/api/generate-summary` produces the bilingual officer-facing assessment from extraction findings.
- `lib/document-verification.ts` defines extraction Zod schemas and deterministic evidence rules.
- `lib/gemini.ts` keeps credentials server-side, verifies and caches the configured model, maps sanitized provider failures, and applies one bounded retry only to transient 5xx inference failures.
- `lib/supabase/browser.ts`, `lib/supabase/server.ts`, and `proxy.ts` implement the official Supabase SSR cookie flow. Only the browser-safe project URL and publishable key are used; no service-role key is required.

## Local setup

1. Install dependencies: `npm install`.
2. Copy `.env.example` to `.env.local`, set a server-side Gemini key, and set the Supabase project URL and publishable key.
3. Start the app: `npm run dev`.
4. Open `http://localhost:3000`, then sign in with an officer email/password account created in Supabase Auth before uploading the synthetic Case PDFs from `test-documents`.

```bash
cp .env.example .env.local
```

The configured model must be available to the supplied key and support `generateContent` with PDF input. The current local configuration uses `gemini-3.5-flash-lite`; do not commit real API credentials.

## Supabase database migration

Apply [supabase/migrations/20261201130000_application_persistence.sql](supabase/migrations/20261201130000_application_persistence.sql) once in the Supabase Dashboard **SQL Editor** for the Tokyo project. The current application uses only the publishable key, so it intentionally cannot run DDL from the browser. The migration creates the RLS-protected `applications`, `documents`, and append-only `activity_logs` tables plus the atomic final-decision RPC. No uploaded document bytes are persisted.

Apply [supabase/migrations/20261201140000_private_application_documents.sql](supabase/migrations/20261201140000_private_application_documents.sql) next in the same SQL Editor. It creates the private `application-documents` bucket, restricts file type and size, adds exact officer/application/document-path Storage policies, and extends document metadata with private storage paths and upload state. The app never creates public object URLs; it uploads/downloads only through authenticated Storage requests.

## Testing status

Completed locally on 1 December 2026:

- Real configured-model discovery and minimal Gemini text generation.
- Live Case 1 four-PDF upload in randomized order: HTTP 200, all four document categories identified, extraction returned.
- Live summary request: HTTP 200 with English and Telugu explanation fields.
- `npm run lint` and `npm run build` pass.

## Security and decision boundaries

`.env*`, dependencies, build output, logs, private uploads, and ordinary image/PDF documents are ignored by Git. The synthetic fixtures in `test-documents` are explicitly retained for local testing. Do not add real personal documents, secrets, or production credentials to the repository.

Matching addresses do not prove ownership or document authenticity. Approval represents preliminary document scrutiny only; the officer always makes the final decision.
