import "server-only";

import { createClient } from "@supabase/supabase-js";

/**
 * This client is deliberately server-only.  Its secret key bypasses RLS, so
 * every caller must authenticate the request and verify ownership before use.
 */
export function createAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secretKey) throw new Error("Trusted Supabase persistence is not configured.");
  return createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
}
