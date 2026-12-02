-- A verified upload must never be replaceable from the browser.  Only a
-- reserved pending/failed document may receive or replace its object.
drop policy if exists "officers update own pending document objects" on storage.objects;
create policy "officers update own pending document objects" on storage.objects
for update to authenticated using (
  bucket_id = 'application-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
  and exists (
    select 1 from public.documents d
    join public.applications a on a.id = d.application_id
    where d.id::text = (storage.foldername(name))[3]
      and d.application_id::text = (storage.foldername(name))[2]
      and d.officer_id = auth.uid()
      and a.officer_id = auth.uid()
      and a.status = 'pending'
      and a.extracted_evidence is null
      and d.storage_path = name
      and d.storage_state in ('pending', 'failed')
  )
) with check (
  bucket_id = 'application-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
);
