-- ENG-2105 — create a brand workspace from chat (`add_brand`), in one atomic step.
--
-- A brand workspace belongs to the person who asked (`created_by`). It starts locked
-- (`onboarding_status = 'onboarding'`) until its voice is set up and approved (ENG-2106), and gets its
-- own empty brand kit. When the owner is staff they are its account manager (`am_user_id`), as the staff
-- create route does, so the Master Lens can later be promoted. A staff test brand is `is_test`.
--
-- Billing is NOT set here. `billing_publisher_id` stays null (A47 pays until a billing account is picked,
-- as for any workspace made in Mission Control). Who pays for a customer's own brand is ENG-2107, which
-- needs Andre's written OK; `add_brand` refuses customers until then.
--
-- `p_limit` caps how many active, non-personal workspaces the owner may have (5 for a customer; null for
-- staff). A per-owner advisory lock makes two concurrent calls unable to pass the cap together.
--
-- Errors (message text the server reads): 'brand_limit', 'brand_exists', 'bad_input'.
--
-- New function only; it changes no table. Callable by the service role only.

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
        name, slug, created_by, am_user_id, agent_config, onboarding_status, is_personal, is_test, website_url
      ) values (
        v_name, v_slug, p_owner, v_am, '{}'::jsonb, 'onboarding', false, coalesce(p_is_test, false),
        nullif(btrim(coalesce(p_website, '')), '')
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
