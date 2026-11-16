-- ENG-2119 (Andre, 16 Nov): a personal workspace left from before the launch becomes the person's brand on
-- next use. When `add_brand` runs for someone whose own brand is retired and who still has an open personal
-- workspace, that workspace becomes the new brand instead of a fresh one, so their saved colours, logo and
-- voice (the workspace's brand kit) come with it.
--
-- The result is what `create_brand_workspace` (20261115_06) makes for the same person: same name and limit
-- checks under the same per-owner lock, same origin rule ('chat' for a customer or a staff test brand), a
-- staff owner as account manager, 'onboarding' until its voice is approved. Its House Lens link is cleared
-- (the provisioner gave personal workspaces a borrowed lens; `set_up_brand_voice` offers the saved voice as
-- the starting point instead, ENG-2111). Old ads stay where they are.
--
-- Billing: a customer's personal workspace is paid by its owner, and so is their brand made in chat
-- (ENG-2107), so the payer does not change. It touches columns the billing rules read, so production
-- needs Andre's written OK (AGENTS.md).
--
-- `add_brand` calls it for customers only: staff personal workspaces were converted by ENG-2111, and a staff
-- client brand must never take a staffer's own look.
--
-- Returns the workspace id, or null when the person has no open personal workspace (the caller then makes a
-- new brand with `create_brand_workspace`).

create or replace function public.claim_personal_workspace_as_brand(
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
  v_base text := coalesce(nullif(btrim(left(btrim(coalesce(p_slug_base, ''), '-'), 40), '-'), ''), 'brand');
  v_staff boolean;
  v_ws public.client_workspaces%rowtype;
  v_slug text;
  v_kit uuid;
  v_attempt integer := 0;
begin
  if p_owner is null or v_name = '' or length(v_name) > 80 then
    raise exception 'bad_input';
  end if;

  -- The same lock as create_brand_workspace, so the name and limit checks cannot race a new brand.
  perform pg_advisory_xact_lock(hashtextextended('create_brand_workspace:' || p_owner::text, 0));

  select * into v_ws from public.client_workspaces
    where created_by = p_owner
      and is_personal = true
      and archived_at is null
      and coalesce(workspace_kind, 'standard') = 'standard'
    order by created_at
    limit 1
    for update;
  if not found then
    return null;
  end if;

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

  v_staff := public.is_staff(p_owner);

  loop
    v_slug := case when v_attempt = 0 then v_base
                   else v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) end;
    begin
      update public.client_workspaces
        set name = v_name,
            slug = v_slug,
            is_personal = false,
            is_test = coalesce(p_is_test, false),
            origin = case when v_staff and not coalesce(p_is_test, false) then 'mission_control' else 'chat' end,
            -- As create_brand_workspace: a staff owner is its account manager, a customer's brand has none,
            -- and no payer is picked, so the customer pays for their own brand (ENG-2107).
            am_user_id = case when v_staff then p_owner end,
            billing_publisher_id = null,
            lens_id = null,
            onboarding_status = 'onboarding',
            website_url = coalesce(nullif(btrim(coalesce(p_website, '')), ''), website_url)
        where id = v_ws.id;
      exit;
    exception when unique_violation then
      v_attempt := v_attempt + 1;
      if v_attempt > 5 then
        raise;
      end if;
    end;
  end loop;

  -- A brand always has a kit (create_brand_workspace makes one). Keep the saved one; make one if missing.
  if v_ws.brand_kit_id is null then
    select id into v_kit from public.brand_kits where client_workspace_id = v_ws.id limit 1;
    if v_kit is null then
      insert into public.brand_kits (client_workspace_id, colors)
      values (
        v_ws.id,
        '{"primary":"#000000","secondary":"#666666","accent":"#3B82F6","background":"#FFFFFF","text":"#1F2937"}'::jsonb
      )
      returning id into v_kit;
    end if;
    update public.client_workspaces set brand_kit_id = v_kit where id = v_ws.id;
  end if;

  return v_ws.id;
end;
$$;

revoke all on function public.claim_personal_workspace_as_brand(uuid, text, text, text, boolean, integer) from public, anon, authenticated;
grant execute on function public.claim_personal_workspace_as_brand(uuid, text, text, text, boolean, integer) to service_role;
