-- ENG-2109 (Andre, 15 Nov): mark the brands made in chat, so Mission Control lists them apart.
--
-- `origin` says where a workspace was made:
--   'mission_control' — an agency client or test client, made by staff in Mission Control (the default,
--                        so every existing row keeps its meaning);
--   'chat'            — a brand made with `add_brand` (ENG-2105) by a customer, or a staff TEST brand.
--                        A real A47 client a staff member adds in chat (kind 'client') is an agency client:
--                        'mission_control', so it stays in the agency lists and onboarding.
-- Mission Control lists 'chat' brands in their own "Self-serve brands" section, never as agency clients,
-- and keeps them out of the client list and the health counts.
--
-- No backfill. Production has no brand made in chat yet (`add_brand` reaches production with this
-- release). A creator who is not staff does NOT mean "made in chat": on staging, older agency
-- workspaces have non-staff creators, so only rows `create_brand_workspace` writes are 'chat'.
-- (Staging's three add_brand test brands were marked by hand on 15 Nov.)
--
-- Only the server may set or change it: a separate trigger refuses any non-service-role write that sets
-- or changes `origin` (the existing client-write guard, which also covers billing columns, is untouched).
-- `create_brand_workspace` now writes the origin; otherwise it is unchanged from 20261115_02.
-- Billing note: `origin = 'chat'` is one of the conditions for "the creator pays" (ENG-2107), so this needs
-- Andre's written OK before production (AGENTS.md).

alter table public.client_workspaces
  add column if not exists origin text not null default 'mission_control';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'client_workspaces_origin_check') then
    alter table public.client_workspaces
      add constraint client_workspaces_origin_check check (origin in ('mission_control', 'chat'));
  end if;
end $$;

create or replace function public.client_workspaces_protect_origin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'service_role' and auth.role() is not null then
    if (tg_op = 'INSERT' and new.origin is distinct from 'mission_control')
      or (tg_op = 'UPDATE' and new.origin is distinct from old.origin) then
      raise exception 'column is server-managed' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.client_workspaces_protect_origin() from public, anon, authenticated;

drop trigger if exists client_workspaces_protect_origin on public.client_workspaces;
create trigger client_workspaces_protect_origin
  before insert or update on public.client_workspaces
  for each row execute function public.client_workspaces_protect_origin();

create or replace function public.create_brand_workspace(
  p_owner uuid,
  p_name text,
  p_slug_base text,
  p_website text,
  p_is_test boolean,
  p_limit integer
)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  -- isValidSlug: at most 60 characters, no leading or trailing hyphen. Base ≤ 40 leaves room for a suffix.
  v_base text := coalesce(nullif(btrim(left(btrim(coalesce(p_slug_base, ''), '-'), 40), '-'), ''), 'brand');
  v_am uuid;
  v_slug text;
  v_workspace uuid;
  v_kit uuid;
  v_attempt integer := 0;
begin
  if p_owner is null or v_name = '' or length(v_name) > 80 then
    raise exception 'bad_input';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('create_brand_workspace:' || p_owner::text, 0));

  if exists (
    select 1 from public.client_workspaces
    where created_by = p_owner
      and is_personal = false
      and archived_at is null
      and lower(btrim(name)) = lower(v_name)
  ) then
    raise exception 'brand_exists';
  end if;

  if p_limit is not null and (
    select count(*) from public.client_workspaces
    where created_by = p_owner and is_personal = false and archived_at is null
  ) >= p_limit then
    raise exception 'brand_limit';
  end if;

  v_am := case when public.is_staff(p_owner) then p_owner end;

  -- Another owner can take the same slug at the same moment, so a slug clash is retried, not reported.
  loop
    v_slug := case when v_attempt = 0 then v_base
                   else v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) end;
    begin
      insert into public.client_workspaces (
        name, slug, created_by, am_user_id, agent_config, onboarding_status, is_personal, is_test, website_url, origin
      ) values (
        v_name, v_slug, p_owner, v_am, '{}'::jsonb, 'onboarding', false, coalesce(p_is_test, false),
        nullif(btrim(coalesce(p_website, '')), ''),
        case when public.is_staff(p_owner) and not coalesce(p_is_test, false) then 'mission_control' else 'chat' end
      )
      returning id into v_workspace;
      exit;
    exception when unique_violation then
      v_attempt := v_attempt + 1;
      if v_attempt > 5 then
        raise;
      end if;
    end;
  end loop;

  insert into public.brand_kits (client_workspace_id, colors)
  values (
    v_workspace,
    '{"primary":"#000000","secondary":"#666666","accent":"#3B82F6","background":"#FFFFFF","text":"#1F2937"}'::jsonb
  )
  returning id into v_kit;

  update public.client_workspaces set brand_kit_id = v_kit where id = v_workspace;

  return v_workspace;
end;
$$;

revoke all on function public.create_brand_workspace(uuid, text, text, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.create_brand_workspace(uuid, text, text, text, boolean, integer) to service_role;
