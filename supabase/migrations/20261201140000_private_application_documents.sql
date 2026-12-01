-- Private, officer-scoped object storage for Dhruva AI document evidence.
-- Files are addressed only by officer_id/application_id/document_id/filename.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'application-documents',
  'application-documents',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png']::text[]
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png']::text[];

alter table public.documents
  add column if not exists storage_path text,
  add column if not exists storage_state text not null default 'pending'
    check (storage_state in ('pending', 'uploaded', 'failed'));

create unique index if not exists documents_storage_path_unique_idx
  on public.documents (storage_path) where storage_path is not null;

create or replace function public.guard_finalized_document()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1 from public.applications a
    where a.id = old.application_id
      and a.decision_recorded_at is not null
  ) then
    raise exception 'Completed application documents cannot be changed.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger documents_guard_finalized_application
before update on public.documents
for each row execute function public.guard_finalized_document();

-- Existing metadata-only records remain readable. New private uploads use this
-- exact path before Storage accepts an object.
create policy "officers read own private document objects" on storage.objects
for select to authenticated using (
  bucket_id = 'application-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
  and exists (
    select 1 from public.documents d
    join public.applications a on a.id = d.application_id
    where d.officer_id = auth.uid()
      and a.officer_id = auth.uid()
      and d.storage_path = name
  )
);

create policy "officers upload own pending document objects" on storage.objects
for insert to authenticated with check (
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
      and d.storage_path = name
      and d.storage_state in ('pending', 'failed')
  )
);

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
      and d.storage_path = name
  )
) with check (
  bucket_id = 'application-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
);

create policy "officers delete own pending document objects" on storage.objects
for delete to authenticated using (
  bucket_id = 'application-documents'
  and (storage.foldername(name))[1] = auth.uid()::text
  and exists (
    select 1 from public.documents d
    join public.applications a on a.id = d.application_id
    where d.officer_id = auth.uid()
      and a.officer_id = auth.uid()
      and a.status = 'pending'
      and d.storage_path = name
  )
);

create policy "officers delete own pending document metadata" on public.documents
for delete to authenticated using (
  officer_id = auth.uid()
  and exists (
    select 1 from public.applications a
    where a.id = application_id
      and a.officer_id = auth.uid()
      and a.status = 'pending'
  )
);

grant delete on public.documents to authenticated;
