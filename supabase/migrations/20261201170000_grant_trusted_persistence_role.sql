-- The server-only Supabase Secret Key uses the service_role database role.
-- Grant only the table operations required by authenticated, ownership-checked
-- Next.js route handlers. Browser roles receive none of these grants.

grant select, insert, update on public.applications to service_role;
grant select, insert, update, delete on public.documents to service_role;
grant select, insert on public.activity_logs to service_role;
