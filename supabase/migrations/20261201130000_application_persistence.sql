-- Dhruva AI application persistence. This stores metadata and extracted findings,
-- never uploaded document bytes. All access is scoped to auth.uid().

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  officer_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'returned', 'rejected')),
  workflow_stage smallint not null default 1 check (workflow_stage between 1 and 3),
  applicant_name text,
  service_number text,
  extracted_evidence jsonb,
  ai_analysis jsonb,
  verification_findings jsonb,
  officer_corrections jsonb,
  decision_message text,
  decision_recorded_at timestamptz,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index applications_officer_updated_idx on public.applications (officer_id, updated_at desc);
create index applications_officer_status_idx on public.applications (officer_id, status) where archived = false;

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  officer_id uuid not null references auth.users(id) on delete cascade,
  filename text not null,
  mime_type text not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  category text not null check (category in ('applicationForm', 'bill', 'addressProof', 'ownershipEvidence', 'unknown')),
  reference text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (application_id, filename)
);

create index documents_application_idx on public.documents (application_id);
create index documents_officer_idx on public.documents (officer_id);

create table public.activity_logs (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  officer_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('intake', 'analysis', 'corrections', 'decision', 'archived')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index activity_logs_application_created_idx on public.activity_logs (application_id, created_at);
create index activity_logs_officer_created_idx on public.activity_logs (officer_id, created_at desc);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger applications_set_updated_at
before update on public.applications
for each row execute function public.set_updated_at();

create trigger documents_set_updated_at
before update on public.documents
for each row execute function public.set_updated_at();

-- A browser client may update evidence while an application is pending, but a
-- final decision is immutable and can only be set by the RPC below.
create or replace function public.guard_application_final_decision()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.decision_recorded_at is not null
    and (to_jsonb(new) - array['archived', 'updated_at'])
        is distinct from (to_jsonb(old) - array['archived', 'updated_at']) then
    raise exception 'A final decision and its evidence cannot be changed.' using errcode = '23514';
  end if;
  if old.decision_recorded_at is null and new.decision_recorded_at is not null
    and current_setting('app.recording_final_decision', true) is distinct from 'true' then
    raise exception 'Final decisions must be recorded through the decision function.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger applications_guard_final_decision
before update on public.applications
for each row execute function public.guard_application_final_decision();

alter table public.applications enable row level security;
alter table public.documents enable row level security;
alter table public.activity_logs enable row level security;

create policy "officers read own applications" on public.applications
for select to authenticated using (officer_id = auth.uid());
create policy "officers create own applications" on public.applications
for insert to authenticated with check (officer_id = auth.uid());
create policy "officers update own applications" on public.applications
for update to authenticated using (officer_id = auth.uid()) with check (officer_id = auth.uid());

create policy "officers read own document metadata" on public.documents
for select to authenticated using (officer_id = auth.uid());
create policy "officers create own document metadata" on public.documents
for insert to authenticated with check (
  officer_id = auth.uid()
  and exists (select 1 from public.applications where id = application_id and officer_id = auth.uid())
);
create policy "officers update own document metadata" on public.documents
for update to authenticated using (officer_id = auth.uid()) with check (officer_id = auth.uid());

create policy "officers read own activity" on public.activity_logs
for select to authenticated using (officer_id = auth.uid());
create policy "officers append own activity" on public.activity_logs
for insert to authenticated with check (
  officer_id = auth.uid()
  and exists (select 1 from public.applications where id = application_id and officer_id = auth.uid())
);

grant select, insert, update on public.applications to authenticated;
grant select, insert, update on public.documents to authenticated;
grant select, insert on public.activity_logs to authenticated;
revoke update, delete on public.activity_logs from authenticated;
revoke delete on public.applications, public.documents from authenticated;

-- The update and log insertion happen in one transaction. It permits exactly one
-- final decision for a pending application and re-checks approval blockers server-side.
create or replace function public.record_application_decision(
  p_application_id uuid,
  p_status text,
  p_decision_message text,
  p_extracted_evidence jsonb,
  p_ai_analysis jsonb,
  p_verification_findings jsonb,
  p_officer_corrections jsonb
)
returns public.applications
language plpgsql
security invoker
set search_path = public
as $$
declare
  saved_application public.applications;
begin
  if p_status not in ('approved', 'returned', 'rejected') then
    raise exception 'Invalid final decision status.' using errcode = '22023';
  end if;
  if nullif(trim(p_decision_message), '') is null then
    raise exception 'A decision message is required.' using errcode = '22023';
  end if;
  if p_status = 'approved' and exists (
    select 1
    from jsonb_array_elements(coalesce(p_verification_findings, '[]'::jsonb)) as finding
    where coalesce((finding ->> 'critical')::boolean, false)
      and coalesce(finding ->> 'state', 'missing') <> 'match'
  ) then
    raise exception 'Approval requires all critical verification rules to match.' using errcode = '23514';
  end if;

  perform set_config('app.recording_final_decision', 'true', true);
  update public.applications
  set status = p_status,
      workflow_stage = 3,
      extracted_evidence = p_extracted_evidence,
      ai_analysis = p_ai_analysis,
      verification_findings = p_verification_findings,
      officer_corrections = p_officer_corrections,
      decision_message = p_decision_message,
      decision_recorded_at = now()
  where id = p_application_id
    and officer_id = auth.uid()
    and status = 'pending'
    and decision_recorded_at is null
  returning * into saved_application;

  if not found then
    raise exception 'This application has already received a final decision or is unavailable.' using errcode = 'P0001';
  end if;

  insert into public.activity_logs (application_id, officer_id, event_type, details)
  values (
    p_application_id,
    auth.uid(),
    'decision',
    jsonb_build_object('status', p_status, 'message', p_decision_message)
  );
  return saved_application;
end;
$$;

grant execute on function public.record_application_decision(uuid, text, text, jsonb, jsonb, jsonb, jsonb) to authenticated;
