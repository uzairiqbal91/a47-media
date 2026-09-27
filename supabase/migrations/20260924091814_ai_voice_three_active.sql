-- Reserve at most three active voiceover slots per publisher across tabs and devices.
-- The route authenticates the publisher; this trigger also covers legacy insert paths.
create index if not exists idx_ai_voice_active_by_publisher
  on public.ai_voice_generations (publisher_id)
  where status in ('pending', 'processing');

create or replace function public.limit_active_ai_voice_generations()
returns trigger language plpgsql set search_path = pg_catalog, public as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('ai_voice_active:' || new.publisher_id::text, 0));
  if (select count(*) from public.ai_voice_generations
      where publisher_id = new.publisher_id and status in ('pending', 'processing')) >= 3 then
    raise exception 'Voice concurrency limit reached' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists ai_voice_limit_active on public.ai_voice_generations;
create trigger ai_voice_limit_active before insert on public.ai_voice_generations
  for each row execute function public.limit_active_ai_voice_generations();

revoke execute on function public.limit_active_ai_voice_generations() from public, anon, authenticated;
grant execute on function public.limit_active_ai_voice_generations() to service_role;
