begin;

alter table public.audio_scene_generations add column indeterminate_alerted_at timestamptz;

create or replace function public.claim_stale_audio_scene_indeterminate_alerts(
  p_stale_before timestamptz, p_limit integer default 25
) returns table (id uuid, provider_request_id uuid, updated_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_stale_before is null or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Invalid Sound Scene alert batch';
  end if;
  return query
    with candidates as (
      select g.id from public.audio_scene_generations g
      where g.status = 'indeterminate' and g.updated_at < p_stale_before
        and (g.indeterminate_alerted_at is null or g.indeterminate_alerted_at < g.updated_at)
      order by g.updated_at, g.id
      limit p_limit for update skip locked
    )
    update public.audio_scene_generations g set indeterminate_alerted_at = clock_timestamp()
    from candidates c where g.id = c.id
    returning g.id, g.provider_request_id, g.updated_at;
end;
$$;

revoke all on function public.claim_stale_audio_scene_indeterminate_alerts(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.claim_stale_audio_scene_indeterminate_alerts(timestamptz, integer) to service_role;

commit;
