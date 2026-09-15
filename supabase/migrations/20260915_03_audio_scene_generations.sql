begin;

alter table public.media_generation_requests
  drop constraint media_generation_requests_kind_check,
  add constraint media_generation_requests_kind_check check (kind in ('image', 'video', 'audio_scene'));

create table public.audio_scene_assets (
  id uuid primary key default gen_random_uuid(),
  publisher_id uuid not null,
  kind text not null check (kind in ('audio', 'image')),
  display_name text not null check (length(trim(display_name)) between 1 and 255),
  storage_path text not null unique check (storage_path like publisher_id::text || '/%' and storage_path !~ '(^|/)\.\.(/|$)'),
  mime_type text not null,
  byte_size bigint not null check (byte_size between 1 and 10485760),
  duration_sec numeric check (duration_sec > 0),
  audio_consent_at timestamptz,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint audio_scene_asset_owner_pair unique (id, publisher_id),
  check ((kind = 'audio' and audio_consent_at is not null and mime_type in
    ('audio/mpeg', 'audio/wav', 'audio/x-wav', 'audio/ogg', 'audio/opus', 'audio/L16'))
    or (kind = 'image' and mime_type in ('image/jpeg', 'image/png', 'image/webp')))
);

create table public.audio_scene_generations (
  id uuid primary key,
  publisher_id uuid not null,
  media_request_id uuid not null,
  source_mode text not null check (source_mode in ('text', 'image')),
  prompt text not null check (length(trim(prompt)) between 1 and 3000),
  prompt_parts jsonb not null check (jsonb_typeof(prompt_parts) = 'array'),
  requested_duration_sec integer not null check (requested_duration_sec between 5 and 120),
  reference_manifest jsonb not null check (jsonb_typeof(reference_manifest) = 'array'),
  output_config jsonb not null check (jsonb_typeof(output_config) = 'object'),
  model text not null check (model = 'seed-audio-1.0'),
  provider_request_id uuid not null unique,
  workflow_run_id text check (length(trim(workflow_run_id)) between 1 and 500),
  status text not null default 'queued'
    check (status in ('queued', 'generating', 'completed', 'failed', 'indeterminate')),
  output_path text check (output_path like publisher_id::text || '/%' and output_path !~ '(^|/)\.\.(/|$)'),
  output_mime_type text check (output_mime_type = 'audio/mpeg'),
  output_byte_size bigint check (output_byte_size between 1 and 26214400),
  output_duration_sec numeric check (output_duration_sec > 0),
  original_duration_sec numeric check (original_duration_sec > 0),
  credits_charged integer not null check (credits_charged between 1 and 4),
  credits_refunded boolean not null default false,
  error_code text,
  error_message text,
  reconciliation_resolution text check (reconciliation_resolution in
    ('retry-confirmed-not-accepted', 'refund-confirmed-nondelivery')),
  reconciliation_evidence text,
  reconciliation_operator uuid,
  reconciled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  constraint audio_scene_generation_owner_pair unique (id, publisher_id),
  constraint audio_scene_media_request_owner_fk
    foreign key (media_request_id, publisher_id)
    references public.media_generation_requests(id, publisher_id),
  check (credits_charged = greatest(1, ceil(requested_duration_sec / 30.0))),
  check (not credits_refunded or status = 'failed'),
  check (status <> 'completed' or (output_path is not null and output_mime_type is not null
    and output_byte_size is not null and output_duration_sec is not null and completed_at is not null)),
  check (status <> 'generating' or workflow_run_id is not null)
);

create index audio_scene_assets_owner_created_idx
  on public.audio_scene_assets (publisher_id, created_at desc);
create index audio_scene_generations_owner_created_idx
  on public.audio_scene_generations (publisher_id, created_at desc);
create index audio_scene_generations_nonterminal_idx
  on public.audio_scene_generations (status, updated_at, id)
  where status in ('queued', 'generating', 'indeterminate');

alter table public.audio_scene_assets enable row level security;
alter table public.audio_scene_generations enable row level security;
revoke all on public.audio_scene_assets, public.audio_scene_generations from public, anon, authenticated;
grant all on public.audio_scene_assets, public.audio_scene_generations to service_role;

-- RLS filters rows; column grants separately keep storage and provider data server-only.
grant select (id, publisher_id, kind, display_name, mime_type, byte_size, duration_sec,
  audio_consent_at, created_at, deleted_at) on public.audio_scene_assets to authenticated;
grant select (id, publisher_id, media_request_id, source_mode, prompt, requested_duration_sec,
  model, status, output_duration_sec, credits_charged, credits_refunded, error_code,
  error_message, created_at, updated_at, started_at, completed_at)
  on public.audio_scene_generations to authenticated;
create policy audio_scene_assets_select_own
  on public.audio_scene_assets for select to authenticated
  using (publisher_id = (select auth.uid()));
create policy audio_scene_generations_select_own
  on public.audio_scene_generations for select to authenticated
  using (publisher_id = (select auth.uid()));

-- These RPCs accept an owner already authenticated by the server. The service role
-- is a transport identity and must never be substituted for the human owner.
create or replace function public.create_audio_scene_generation(
  p_generation_id uuid, p_publisher_id uuid, p_media_request_id uuid,
  p_source_mode text, p_prompt text, p_prompt_parts jsonb,
  p_requested_duration_sec integer, p_reference_manifest jsonb,
  p_output_config jsonb, p_model text, p_provider_request_id uuid, p_credits integer
) returns public.audio_scene_generations
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_generation public.audio_scene_generations%rowtype;
  v_balance integer;
begin
  if p_requested_duration_sec is null or p_requested_duration_sec not between 5 and 120
    or p_credits is null or p_credits <> greatest(1, ceil(p_requested_duration_sec / 30.0)) then
    raise exception 'Invalid Sound Scene duration or credit cost';
  end if;
  if p_generation_id is null or p_provider_request_id is distinct from p_generation_id then
    raise exception 'Provider request must match generation';
  end if;

  select balance into v_balance from public.credits
    where publisher_id = p_publisher_id for update;
  if not found then raise exception 'Credits row not found for publisher'; end if;

  select * into v_generation from public.audio_scene_generations where id = p_generation_id;
  if found then
    if row(v_generation.publisher_id, v_generation.media_request_id, v_generation.source_mode,
      v_generation.prompt, v_generation.prompt_parts, v_generation.requested_duration_sec,
      v_generation.reference_manifest, v_generation.output_config, v_generation.model,
      v_generation.provider_request_id, v_generation.credits_charged)
      is distinct from row(p_publisher_id, p_media_request_id, p_source_mode, p_prompt,
      p_prompt_parts, p_requested_duration_sec, p_reference_manifest, p_output_config,
      p_model, p_provider_request_id, p_credits) then
      raise exception 'Sound Scene idempotency conflict';
    end if;
    return v_generation;
  end if;
  if v_balance < p_credits then raise exception 'Insufficient credits'; end if;

  -- The shared request is browser-readable: do not copy manifests or provider data here.
  insert into public.media_generation_requests (id, publisher_id, kind, prompt, settings)
    values (p_media_request_id, p_publisher_id, 'audio_scene', p_prompt, '{}'::jsonb);
  insert into public.audio_scene_generations (
    id, publisher_id, media_request_id, source_mode, prompt, prompt_parts,
    requested_duration_sec, reference_manifest, output_config, model, provider_request_id, credits_charged
  ) values (
    p_generation_id, p_publisher_id, p_media_request_id, p_source_mode, p_prompt, p_prompt_parts,
    p_requested_duration_sec, p_reference_manifest, p_output_config, p_model, p_provider_request_id, p_credits
  ) returning * into v_generation;
  update public.credits set balance = balance - p_credits, updated_at = now()
    where publisher_id = p_publisher_id returning balance into v_balance;
  insert into public.credit_transactions (
    publisher_id, type, amount, description, dedupe_id, media_request_id, balance_after
  ) values (p_publisher_id, 'deduction', -p_credits, 'Sound Scene generation',
    p_generation_id, p_media_request_id, v_balance);
  return v_generation;
end;
$$;

create or replace function public.bind_audio_scene_workflow_run(p_generation_id uuid, p_workflow_run_id text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_workflow_run_id is null or length(trim(p_workflow_run_id)) not between 1 and 500 then
    raise exception 'Invalid Sound Scene workflow run';
  end if;
  update public.audio_scene_generations
    set workflow_run_id = p_workflow_run_id, updated_at = now()
    where id = p_generation_id and (status = 'queued'
      or (status = 'generating' and workflow_run_id = p_workflow_run_id));
  return found;
end;
$$;

create or replace function public.claim_audio_scene_generation(p_generation_id uuid, p_workflow_run_id text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_workflow_run_id is null or length(trim(p_workflow_run_id)) not between 1 and 500 then
    raise exception 'Invalid Sound Scene workflow run';
  end if;
  -- Only the first queued -> generating update wins, including two calls by the same run.
  update public.audio_scene_generations
    set status = 'generating', workflow_run_id = p_workflow_run_id, started_at = now(), updated_at = now()
    where id = p_generation_id and status = 'queued' and credits_refunded = false;
  return found;
end;
$$;

create or replace function public.complete_audio_scene_generation(
  p_generation_id uuid, p_workflow_run_id text, p_output_path text,
  p_output_mime_type text, p_output_byte_size bigint,
  p_output_duration_sec numeric, p_original_duration_sec numeric
) returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.audio_scene_generations
    set status = 'completed', output_path = p_output_path, output_mime_type = p_output_mime_type,
      output_byte_size = p_output_byte_size, output_duration_sec = p_output_duration_sec,
      original_duration_sec = p_original_duration_sec, completed_at = now(), updated_at = now(),
      error_code = null, error_message = null
    where id = p_generation_id and status = 'generating' and workflow_run_id = p_workflow_run_id;
  return found;
end;
$$;

create or replace function public.fail_audio_scene_generation(
  p_generation_id uuid, p_workflow_run_id text, p_error_code text
) returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.audio_scene_generations
    set status = 'failed', completed_at = now(), updated_at = now(),
      error_code = case when p_error_code in ('content_policy', 'invalid_request', 'provider_unavailable',
        'provider_timeout', 'storage_failed') then p_error_code else 'generation_failed' end,
      error_message = case p_error_code
        when 'content_policy' then 'This request could not be completed because of content restrictions.'
        when 'invalid_request' then 'This request could not be processed.'
        else 'Audio generation failed. Please try again.' end
    where id = p_generation_id and status in ('queued', 'generating')
      and workflow_run_id is not distinct from p_workflow_run_id;
  return found;
end;
$$;

create or replace function public.mark_audio_scene_indeterminate(p_generation_id uuid, p_workflow_run_id text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.audio_scene_generations
    set status = 'indeterminate', updated_at = now(), error_code = 'indeterminate',
      error_message = 'Audio generation is still being checked.'
    where id = p_generation_id and status = 'generating' and workflow_run_id = p_workflow_run_id;
  return found;
end;
$$;

create or replace function public.refund_audio_scene_credits(p_generation_id uuid, p_publisher_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_generation public.audio_scene_generations%rowtype;
  v_balance integer;
begin
  select * into v_generation from public.audio_scene_generations
    where id = p_generation_id and publisher_id = p_publisher_id for update;
  if not found then return false; end if;
  if v_generation.status <> 'failed' or v_generation.credits_refunded then return false; end if;
  if not exists (select 1 from public.credit_transactions
    where publisher_id = v_generation.publisher_id and dedupe_id = v_generation.id
      and type = 'deduction' and amount = -v_generation.credits_charged
      and media_request_id = v_generation.media_request_id) then
    raise exception 'Matching Sound Scene deduction not found';
  end if;
  update public.credits set balance = balance + v_generation.credits_charged, updated_at = now()
    where publisher_id = v_generation.publisher_id returning balance into v_balance;
  if not found then raise exception 'Credits row not found for publisher'; end if;
  insert into public.credit_transactions (
    publisher_id, type, amount, description, dedupe_id, media_request_id, balance_after
  ) values (v_generation.publisher_id, 'refund', v_generation.credits_charged, 'Sound Scene refund',
    v_generation.id, v_generation.media_request_id, v_balance);
  update public.audio_scene_generations set credits_refunded = true, updated_at = now()
    where id = v_generation.id;
  return true;
end;
$$;

create or replace function public.resolve_indeterminate_audio_scene(
  p_generation_id uuid, p_provider_request_id uuid, p_resolution text,
  p_evidence_reference text, p_operator_id uuid
) returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_generation public.audio_scene_generations%rowtype;
begin
  if p_resolution is null or p_resolution not in ('retry-confirmed-not-accepted', 'refund-confirmed-nondelivery')
    or p_evidence_reference is null or length(trim(p_evidence_reference)) = 0 or p_operator_id is null then
    raise exception 'Sound Scene resolution requires an operator and provider evidence';
  end if;
  select * into v_generation from public.audio_scene_generations
    where id = p_generation_id and provider_request_id = p_provider_request_id for update;
  if not found then raise exception 'Sound Scene generation/provider pair not found'; end if;
  if v_generation.status <> 'indeterminate' or v_generation.credits_refunded then
    raise exception 'Only an unrefunded indeterminate Sound Scene can be resolved';
  end if;
  update public.audio_scene_generations
    set reconciliation_resolution = p_resolution, reconciliation_evidence = trim(p_evidence_reference),
      reconciliation_operator = p_operator_id, reconciled_at = now(), updated_at = now(),
      status = case when p_resolution = 'retry-confirmed-not-accepted' then 'queued' else 'failed' end,
      workflow_run_id = null, started_at = null,
      completed_at = case when p_resolution = 'refund-confirmed-nondelivery' then now() else null end,
      error_code = case when p_resolution = 'refund-confirmed-nondelivery' then 'confirmed_nondelivery' else null end,
      error_message = case when p_resolution = 'refund-confirmed-nondelivery'
        then 'Audio generation failed. Please try again.' else null end
    where id = v_generation.id;
  if p_resolution = 'refund-confirmed-nondelivery' then
    perform public.refund_audio_scene_credits(v_generation.id, v_generation.publisher_id);
  end if;
  return true;
end;
$$;

revoke all on function public.create_audio_scene_generation(uuid, uuid, uuid, text, text, jsonb, integer, jsonb, jsonb, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.bind_audio_scene_workflow_run(uuid, text) from public, anon, authenticated;
revoke all on function public.claim_audio_scene_generation(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_audio_scene_generation(uuid, text, text, text, bigint, numeric, numeric) from public, anon, authenticated;
revoke all on function public.fail_audio_scene_generation(uuid, text, text) from public, anon, authenticated;
revoke all on function public.mark_audio_scene_indeterminate(uuid, text) from public, anon, authenticated;
revoke all on function public.refund_audio_scene_credits(uuid, uuid) from public, anon, authenticated;
revoke all on function public.resolve_indeterminate_audio_scene(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.create_audio_scene_generation(uuid, uuid, uuid, text, text, jsonb, integer, jsonb, jsonb, text, uuid, integer) to service_role;
grant execute on function public.bind_audio_scene_workflow_run(uuid, text) to service_role;
grant execute on function public.claim_audio_scene_generation(uuid, text) to service_role;
grant execute on function public.complete_audio_scene_generation(uuid, text, text, text, bigint, numeric, numeric) to service_role;
grant execute on function public.fail_audio_scene_generation(uuid, text, text) to service_role;
grant execute on function public.mark_audio_scene_indeterminate(uuid, text) to service_role;
grant execute on function public.refund_audio_scene_credits(uuid, uuid) to service_role;
grant execute on function public.resolve_indeterminate_audio_scene(uuid, uuid, text, text, uuid) to service_role;

commit;
