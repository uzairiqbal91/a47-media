begin;

alter table public.media_generation_requests
  drop constraint media_generation_requests_kind_check,
  add constraint media_generation_requests_kind_check
    check (kind in ('image', 'video', 'audio_scene', 'music'));

create table public.music_generations (
  id uuid primary key,
  publisher_id uuid not null,
  media_request_id uuid not null,
  track_type text not null check (track_type in ('song', 'background')),
  length text not null check (length in ('clip', 'full')),
  brief text not null check (char_length(trim(brief)) between 1 and 2000),
  lyric_mode text check (lyric_mode in ('generated', 'provided')),
  provided_lyrics text check (provided_lyrics is null or char_length(trim(provided_lyrics)) between 1 and 5000),
  generated_lyrics text,
  model text not null,
  interaction_id text,
  workflow_run_id text check (char_length(trim(workflow_run_id)) between 1 and 500),
  status text not null default 'queued'
    check (status in ('queued', 'generating', 'completed', 'failed', 'indeterminate')),
  output_path text,
  output_byte_size bigint check (output_byte_size between 1 and 26214400),
  output_duration_sec numeric check (output_duration_sec > 0),
  credits_charged integer not null,
  credits_refunded boolean not null default false,
  error_code text,
  reconciliation_resolution text check (reconciliation_resolution in
    ('completed-confirmed-delivery', 'refund-confirmed-nondelivery')),
  reconciliation_evidence text,
  reconciliation_operator uuid,
  reconciled_at timestamptz,
  indeterminate_alerted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  constraint music_generation_owner_pair unique (id, publisher_id),
  constraint music_media_request_owner_fk foreign key (media_request_id, publisher_id)
    references public.media_generation_requests(id, publisher_id),
  check (media_request_id = id),
  check ((track_type = 'background' and lyric_mode is null and provided_lyrics is null
    and generated_lyrics is null) or (track_type = 'song' and
      ((lyric_mode = 'generated' and provided_lyrics is null) or
       (lyric_mode = 'provided' and provided_lyrics is not null)))),
  check ((length = 'clip' and model = 'lyria-3-clip-preview' and credits_charged = 1)
    or (length = 'full' and model = 'lyria-3.5' and credits_charged = 2)),
  check (output_path is null or output_path = publisher_id::text || '/music/' || id::text || '/output.mp3'),
  check (not credits_refunded or status = 'failed'),
  check (status <> 'completed' or (output_path is not null and output_byte_size is not null
    and output_duration_sec is not null and completed_at is not null)),
  check (status <> 'generating' or workflow_run_id is not null)
);

create index music_generations_owner_created_idx on public.music_generations(publisher_id, created_at desc);
create index music_generations_nonterminal_idx on public.music_generations(status, updated_at, id)
  where status in ('queued', 'generating', 'indeterminate');

alter table public.music_generations enable row level security;
revoke all on public.music_generations from public, anon, authenticated;
grant all on public.music_generations to service_role;
grant select (id, publisher_id, track_type, length, brief, lyric_mode, provided_lyrics,
  generated_lyrics, model, status, output_duration_sec, credits_charged, credits_refunded,
  error_code, created_at, updated_at, started_at, completed_at)
  on public.music_generations to authenticated;
create policy music_generations_select_own on public.music_generations for select to authenticated
  using (publisher_id = (select auth.uid()));

create function public.create_music_generation(
  p_generation_id uuid, p_publisher_id uuid, p_track_type text, p_length text,
  p_brief text, p_lyric_mode text, p_provided_lyrics text
) returns public.music_generations
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_generation public.music_generations%rowtype;
  v_balance integer;
  v_model text;
  v_cost integer;
begin
  if p_generation_id is null or p_publisher_id is null or p_brief is null
    or char_length(trim(p_brief)) not between 1 and 2000 then
    raise exception 'Invalid Music request';
  end if;
  if p_length = 'clip' then
    v_model := 'lyria-3-clip-preview'; v_cost := 1;
  elsif p_length = 'full' then
    v_model := 'lyria-3.5'; v_cost := 2;
  else
    raise exception 'Invalid Music length';
  end if;
  if (p_track_type = 'background' and (p_lyric_mode is not null or p_provided_lyrics is not null))
    or (p_track_type = 'song' and not (
      (p_lyric_mode = 'generated' and p_provided_lyrics is null) or
      (p_lyric_mode = 'provided' and p_provided_lyrics is not null
        and char_length(trim(p_provided_lyrics)) between 1 and 5000)))
    or p_track_type is null or p_track_type not in ('song', 'background') then
    raise exception 'Invalid Music lyrics or track type';
  end if;

  select balance into v_balance from public.credits
    where publisher_id = p_publisher_id for update;
  if not found then raise exception 'Credits row not found for publisher'; end if;

  select * into v_generation from public.music_generations where id = p_generation_id;
  if found then
    if row(v_generation.publisher_id, v_generation.track_type, v_generation.length,
      v_generation.brief, v_generation.lyric_mode, v_generation.provided_lyrics)
      is distinct from row(p_publisher_id, p_track_type, p_length, p_brief,
        p_lyric_mode, p_provided_lyrics) then
      raise exception 'Music idempotency conflict';
    end if;
    return v_generation;
  end if;
  if v_balance < v_cost then raise exception 'Insufficient credits'; end if;

  -- The shared request is browser-readable. Lyrics and provider data remain only on Music rows.
  insert into public.media_generation_requests(id, publisher_id, kind, prompt, settings)
    values (p_generation_id, p_publisher_id, 'music', p_brief, '{}'::jsonb);
  insert into public.music_generations(id, publisher_id, media_request_id, track_type,
    length, brief, lyric_mode, provided_lyrics, model, credits_charged)
    values (p_generation_id, p_publisher_id, p_generation_id, p_track_type,
      p_length, p_brief, p_lyric_mode, p_provided_lyrics, v_model, v_cost)
    returning * into v_generation;
  update public.credits set balance = balance - v_cost, updated_at = now()
    where publisher_id = p_publisher_id returning balance into v_balance;
  insert into public.credit_transactions(publisher_id, type, amount, description,
    dedupe_id, media_request_id, balance_after)
    values (p_publisher_id, 'deduction', -v_cost, 'Music generation',
      p_generation_id, p_generation_id, v_balance);
  return v_generation;
end;
$$;

create function public.bind_music_workflow_run(p_generation_id uuid, p_workflow_run_id text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_workflow_run_id is null or char_length(trim(p_workflow_run_id)) not between 1 and 500 then
    raise exception 'Invalid Music workflow run';
  end if;
  update public.music_generations set workflow_run_id = p_workflow_run_id, updated_at = now()
    where id = p_generation_id and status = 'queued';
  return found;
end;
$$;

create function public.claim_music_generation(p_generation_id uuid, p_workflow_run_id text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.music_generations set status = 'generating', workflow_run_id = p_workflow_run_id,
    started_at = now(), updated_at = now()
    where id = p_generation_id and status = 'queued' and credits_refunded = false
      and p_workflow_run_id is not null and char_length(trim(p_workflow_run_id)) between 1 and 500
      and (workflow_run_id is null or workflow_run_id = p_workflow_run_id);
  return found;
end;
$$;

create function public.record_music_interaction(p_generation_id uuid, p_workflow_run_id text,
  p_interaction_id text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.music_generations set interaction_id = p_interaction_id, updated_at = now()
    where id = p_generation_id and status = 'generating' and workflow_run_id = p_workflow_run_id
      and interaction_id is null and p_interaction_id is not null
      and char_length(trim(p_interaction_id)) between 1 and 500;
  return found;
end;
$$;

create function public.complete_music_generation(p_generation_id uuid, p_workflow_run_id text,
  p_output_path text, p_output_byte_size bigint, p_output_duration_sec numeric,
  p_generated_lyrics text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.music_generations set status = 'completed', output_path = p_output_path,
    output_byte_size = p_output_byte_size, output_duration_sec = p_output_duration_sec,
    generated_lyrics = case when track_type = 'song' then p_generated_lyrics else null end,
    error_code = null, completed_at = now(), updated_at = now()
    where id = p_generation_id and status = 'generating' and workflow_run_id = p_workflow_run_id
      and p_output_path = publisher_id::text || '/music/' || id::text || '/output.mp3'
      and p_output_byte_size between 1 and 26214400 and p_output_duration_sec > 0;
  return found;
end;
$$;

create function public.fail_music_generation(p_generation_id uuid, p_workflow_run_id text,
  p_error_code text) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.music_generations set status = 'failed', updated_at = now(), completed_at = now(),
    error_code = case when p_error_code in ('content_policy', 'invalid_request',
      'storage_failed', 'generation_failed') then p_error_code else 'generation_failed' end
    where id = p_generation_id and status in ('queued', 'generating')
      and workflow_run_id is not distinct from p_workflow_run_id;
  return found;
end;
$$;

create function public.mark_music_indeterminate(p_generation_id uuid, p_workflow_run_id text,
  p_interaction_id text default null) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  update public.music_generations set status = 'indeterminate', updated_at = now(),
    interaction_id = coalesce(interaction_id, p_interaction_id), error_code = 'indeterminate'
    where id = p_generation_id and status = 'generating' and workflow_run_id = p_workflow_run_id;
  return found;
end;
$$;

create function public.refund_music_credits(p_generation_id uuid, p_publisher_id uuid)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_generation public.music_generations%rowtype;
  v_balance integer;
begin
  select * into v_generation from public.music_generations
    where id = p_generation_id and publisher_id = p_publisher_id for update;
  if not found or v_generation.status <> 'failed' or v_generation.credits_refunded then
    return false;
  end if;
  if not exists (select 1 from public.credit_transactions
    where publisher_id = v_generation.publisher_id and dedupe_id = v_generation.id
      and type = 'deduction' and amount = -v_generation.credits_charged
      and media_request_id = v_generation.media_request_id) then
    raise exception 'Matching Music deduction not found';
  end if;
  update public.credits set balance = balance + v_generation.credits_charged, updated_at = now()
    where publisher_id = v_generation.publisher_id returning balance into v_balance;
  if not found then raise exception 'Credits row not found for publisher'; end if;
  insert into public.credit_transactions(publisher_id, type, amount, description,
    dedupe_id, media_request_id, balance_after)
    values (v_generation.publisher_id, 'refund', v_generation.credits_charged,
      'Music refund', v_generation.id, v_generation.media_request_id, v_balance);
  update public.music_generations set credits_refunded = true, updated_at = now()
    where id = v_generation.id;
  return true;
end;
$$;

create function public.resolve_indeterminate_music(p_generation_id uuid, p_resolution text,
  p_evidence_reference text, p_operator_id uuid, p_output_path text default null,
  p_output_byte_size bigint default null, p_output_duration_sec numeric default null,
  p_generated_lyrics text default null) returns boolean
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_generation public.music_generations%rowtype;
begin
  if p_resolution not in ('completed-confirmed-delivery', 'refund-confirmed-nondelivery')
    or p_resolution is null or p_evidence_reference is null
    or char_length(trim(p_evidence_reference)) = 0 or p_operator_id is null then
    raise exception 'Music resolution requires evidence and operator';
  end if;
  select * into v_generation from public.music_generations where id = p_generation_id for update;
  if not found or v_generation.status <> 'indeterminate' or v_generation.credits_refunded then
    raise exception 'Only an unresolved Music generation can be resolved';
  end if;
  if p_resolution = 'completed-confirmed-delivery' then
    if p_output_path is distinct from v_generation.publisher_id::text || '/music/' || v_generation.id::text || '/output.mp3'
      or p_output_byte_size is null or p_output_byte_size not between 1 and 26214400
      or p_output_duration_sec is null or p_output_duration_sec <= 0 then
      raise exception 'Confirmed Music delivery requires exact output metadata';
    end if;
    update public.music_generations set status = 'completed', output_path = p_output_path,
      output_byte_size = p_output_byte_size, output_duration_sec = p_output_duration_sec,
      generated_lyrics = case when track_type = 'song' then p_generated_lyrics else null end,
      completed_at = now(), error_code = null, updated_at = now()
      where id = p_generation_id;
  else
    if p_output_path is not null or p_output_byte_size is not null
      or p_output_duration_sec is not null or p_generated_lyrics is not null then
      raise exception 'Nondelivery resolution cannot include output';
    end if;
    update public.music_generations set status = 'failed', error_code = 'confirmed_nondelivery',
      completed_at = now(), updated_at = now() where id = p_generation_id;
    perform public.refund_music_credits(v_generation.id, v_generation.publisher_id);
  end if;
  update public.music_generations set reconciliation_resolution = p_resolution,
    reconciliation_evidence = trim(p_evidence_reference), reconciliation_operator = p_operator_id,
    reconciled_at = now() where id = p_generation_id;
  return true;
end;
$$;

create function public.claim_stale_music_indeterminate_alerts(
  p_stale_before timestamptz, p_limit integer default 25
) returns table(id uuid, interaction_id text, updated_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_stale_before is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid Music alert batch';
  end if;
  return query with candidates as (
    select g.id from public.music_generations g
    where g.status = 'indeterminate' and g.updated_at < p_stale_before
      and (g.indeterminate_alerted_at is null or g.indeterminate_alerted_at < g.updated_at)
    order by g.updated_at, g.id limit p_limit for update skip locked
  ) update public.music_generations g set indeterminate_alerted_at = clock_timestamp()
    from candidates c where g.id = c.id returning g.id, g.interaction_id, g.updated_at;
end;
$$;

revoke all on function public.create_music_generation(uuid,uuid,text,text,text,text,text) from public, anon, authenticated;
revoke all on function public.bind_music_workflow_run(uuid,text) from public, anon, authenticated;
revoke all on function public.claim_music_generation(uuid,text) from public, anon, authenticated;
revoke all on function public.record_music_interaction(uuid,text,text) from public, anon, authenticated;
revoke all on function public.complete_music_generation(uuid,text,text,bigint,numeric,text) from public, anon, authenticated;
revoke all on function public.fail_music_generation(uuid,text,text) from public, anon, authenticated;
revoke all on function public.mark_music_indeterminate(uuid,text,text) from public, anon, authenticated;
revoke all on function public.refund_music_credits(uuid,uuid) from public, anon, authenticated;
revoke all on function public.resolve_indeterminate_music(uuid,text,text,uuid,text,bigint,numeric,text) from public, anon, authenticated;
revoke all on function public.claim_stale_music_indeterminate_alerts(timestamptz,integer) from public, anon, authenticated;
grant execute on function public.create_music_generation(uuid,uuid,text,text,text,text,text) to service_role;
grant execute on function public.bind_music_workflow_run(uuid,text) to service_role;
grant execute on function public.claim_music_generation(uuid,text) to service_role;
grant execute on function public.record_music_interaction(uuid,text,text) to service_role;
grant execute on function public.complete_music_generation(uuid,text,text,bigint,numeric,text) to service_role;
grant execute on function public.fail_music_generation(uuid,text,text) to service_role;
grant execute on function public.mark_music_indeterminate(uuid,text,text) to service_role;
grant execute on function public.refund_music_credits(uuid,uuid) to service_role;
grant execute on function public.resolve_indeterminate_music(uuid,text,text,uuid,text,bigint,numeric,text) to service_role;
grant execute on function public.claim_stale_music_indeterminate_alerts(timestamptz,integer) to service_role;

commit;
