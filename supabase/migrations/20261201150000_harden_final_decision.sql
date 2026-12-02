-- Hardening for the already-applied persistence schema. The final-decision RPC
-- intentionally ignores client-supplied AI/findings/evidence arguments and
-- derives approval readiness from the saved application and document records.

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
  evidence jsonb;
  required_categories integer;
  normalized_application_service text;
  normalized_bill_service text;
  normalized_applicant text;
  normalized_proposed text;
  normalized_purchaser text;
  normalized_property_address text;
  normalized_supply_address text;
begin
  if p_status not in ('approved', 'returned', 'rejected') then
    raise exception 'Invalid final decision status.' using errcode = '22023';
  end if;
  if nullif(trim(p_decision_message), '') is null then
    raise exception 'A decision message is required.' using errcode = '22023';
  end if;

  select * into saved_application
  from public.applications
  where id = p_application_id
    and officer_id = auth.uid()
    and status = 'pending'
    and decision_recorded_at is null
  for update;

  if not found then
    raise exception 'This application has already received a final decision or is unavailable.' using errcode = 'P0001';
  end if;

  evidence := saved_application.extracted_evidence;
  normalized_application_service := lower(regexp_replace(coalesce(evidence ->> 'applicationServiceNumber', ''), '[[:space:][:punct:]]', '', 'g'));
  normalized_bill_service := lower(regexp_replace(coalesce(evidence ->> 'serviceNumber', ''), '[[:space:][:punct:]]', '', 'g'));
  normalized_applicant := lower(regexp_replace(coalesce(evidence ->> 'applicantName', ''), '[[:space:][:punct:]]', '', 'g'));
  normalized_proposed := lower(regexp_replace(coalesce(evidence ->> 'proposedConsumerName', ''), '[[:space:][:punct:]]', '', 'g'));
  normalized_purchaser := lower(regexp_replace(coalesce(evidence ->> 'propertyPurchaserName', ''), '[[:space:][:punct:]]', '', 'g'));
  normalized_property_address := lower(regexp_replace(coalesce(evidence #>> '{propertyAddress,fullAddress}', ''), '[[:space:][:punct:]]', '', 'g'));
  normalized_supply_address := lower(regexp_replace(coalesce(evidence #>> '{supplyAddress,fullAddress}', ''), '[[:space:][:punct:]]', '', 'g'));
  select count(distinct category) into required_categories
  from public.documents
  where application_id = p_application_id
    and officer_id = auth.uid()
    and storage_state = 'uploaded'
    and category in ('applicationForm', 'bill', 'addressProof', 'ownershipEvidence');

  if p_status = 'approved' and (
    evidence is null
    or lower(coalesce(evidence ->> 'requestedService', '')) not like '%name transfer%'
    or nullif(trim(coalesce(evidence ->> 'transferReason', '')), '') is null
    or normalized_application_service = '' or normalized_application_service <> normalized_bill_service
    or normalized_proposed = '' or normalized_proposed <> normalized_applicant
    or normalized_applicant = '' or normalized_applicant <> normalized_purchaser
    or normalized_property_address = '' or normalized_property_address <> normalized_supply_address
    or required_categories <> 4
  ) then
    raise exception 'Approval requires all critical saved evidence rules to match.' using errcode = '23514';
  end if;

  perform set_config('app.recording_final_decision', 'true', true);
  update public.applications
  set status = p_status,
      workflow_stage = 3,
      decision_message = p_decision_message,
      decision_recorded_at = now()
  where id = p_application_id
  returning * into saved_application;

  insert into public.activity_logs (application_id, officer_id, event_type, details)
  values (p_application_id, auth.uid(), 'decision', jsonb_build_object('status', p_status, 'message', p_decision_message));
  return saved_application;
end;
$$;

grant execute on function public.record_application_decision(uuid, text, text, jsonb, jsonb, jsonb, jsonb) to authenticated;
