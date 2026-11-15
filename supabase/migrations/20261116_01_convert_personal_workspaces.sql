-- ENG-2111 (Andre, 16 Nov): turn the staff testers' personal workspaces into brand workspaces.
--
-- Production has four open personal workspaces. Decisions (ENG-2111 comment, 16 Nov):
--   Chyi Tan — Personal      (staff)  → "Vale & Loom"      staff test brand
--   uzair — Personal         (staff)  → "Uzair Shoe Test"  staff test brand
--   uzair iqbal — Personal   (staff)  → "Uzair Test Brand" staff test brand
--   Andre — Personal         (Andre's customer test account, not staff) → archived, not converted, so no
--                                        billing change
-- Andre gave written OK for production on 16 Nov (it touches columns the billing rules read).
--
-- A converted workspace becomes what `add_brand` makes for a staff test brand (20261115_06): not personal,
-- `is_test`, `origin = 'chat'`, the owner as account manager. Its House Lens link is cleared and it goes
-- back to 'onboarding': all three borrowed an older lens they never set up for this brand (Uzair's
-- February news lens, which is the ENG-2070 "saved voice is ignored" bug; Chyi's belongs to another client
-- workspace). So each brand sets up its own voice with `set_up_brand_voice`, which shows the voice the
-- person saved (`brand_kits.guidelines`, kept with the brand's kit) as the starting point. The kit's
-- colours, logo and saved voice stay with the brand. Nothing is deleted, and old ads stay where they are
-- (they were filed under the person, never under the personal workspace).
--
-- Not a billing change: every converted owner is staff, and staff work is A47-paid before and after.
--
-- `convert_personal_workspace` stays for staging tests and any later staff conversion. The production
-- calls below match by id and owner, so they change nothing on staging or a fresh database.

create or replace function public.convert_personal_workspace(p_workspace uuid, p_name text)
returns uuid
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_base text;
  v_slug text;
  v_ws public.client_workspaces%rowtype;
  v_attempt integer := 0;
begin
  if v_name = '' or length(v_name) > 80 then
    raise exception 'bad_input';
  end if;

  select * into v_ws from public.client_workspaces where id = p_workspace for update;
  if not found or v_ws.is_personal is distinct from true or v_ws.archived_at is not null then
    raise exception 'not_an_open_personal_workspace';
  end if;
  -- Only staff testers are converted: a customer's work in a brand is charged to them (ENG-2107).
  if not public.is_staff(v_ws.created_by) then
    raise exception 'owner_not_staff';
  end if;
  if exists (
    select 1 from public.client_workspaces
    where created_by = v_ws.created_by
      and is_personal = false
      and archived_at is null
      and lower(btrim(name)) = lower(v_name)
  ) then
    raise exception 'brand_exists';
  end if;

  v_base := coalesce(
    nullif(btrim(left(btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '-', 'g'), '-'), 40), '-'), ''),
    'brand');
  loop
    v_slug := case when v_attempt = 0 then v_base
                   else v_base || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) end;
    begin
      update public.client_workspaces
        set name = v_name,
            slug = v_slug,
            is_personal = false,
            is_test = true,
            origin = 'chat',
            am_user_id = coalesce(am_user_id, created_by),
            lens_id = null,
            onboarding_status = 'onboarding'
        where id = p_workspace;
      exit;
    exception when unique_violation then
      v_attempt := v_attempt + 1;
      if v_attempt > 5 then
        raise;
      end if;
    end;
  end loop;

  return p_workspace;
end;
$$;

revoke all on function public.convert_personal_workspace(uuid, text) from public, anon, authenticated;
grant execute on function public.convert_personal_workspace(uuid, text) to service_role;

-- Production rows. Each runs only when that exact open personal workspace exists for that owner.
do $$
declare
  r record;
begin
  -- Chyi already has an empty Mission Control test client named "Vale & Loom" (made 13 Nov, still
  -- onboarding, no ads, no voice). Andre, 16 Nov: archive it (nothing is deleted), so her personal
  -- workspace, which holds the Vale & Loom voice and logo, takes the name.
  update public.client_workspaces
    set archived_at = now()
    where id = '86806c30-74d4-4d6b-bb3b-cb85756c0e38'
      and created_by = 'e7382bdd-c6c7-4028-a61f-13688b9c789a'
      and name = 'Vale & Loom'
      and onboarding_status = 'onboarding'
      and archived_at is null;

  for r in
    select * from (values
      ('811b3bad-a359-4f38-9c07-36fda38a549d'::uuid, 'e7382bdd-c6c7-4028-a61f-13688b9c789a'::uuid, 'Vale & Loom'),
      ('6de2db92-c785-457e-8ef0-6353cbdb8377'::uuid, 'df3e06de-549e-4568-90bd-865d0c83d7f8'::uuid, 'Uzair Shoe Test'),
      ('98be2843-8c4c-41ac-865b-3ecc678932d4'::uuid, 'b1af2a14-3415-4da9-9696-fc7123cb2830'::uuid, 'Uzair Test Brand')
    ) as t(workspace_id, owner_id, brand_name)
  loop
    if exists (
      select 1 from public.client_workspaces
      where id = r.workspace_id and created_by = r.owner_id and is_personal = true and archived_at is null
    ) then
      perform public.convert_personal_workspace(r.workspace_id, r.brand_name);
    end if;
  end loop;

  -- Andre's customer test account: archived, as `archiveWorkspace` does (its automations, if any, are
  -- paused by the archive trigger). Its two test videos are kept.
  update public.client_workspaces
    set archived_at = now()
    where id = '3a650c72-22c5-458e-adeb-96d21fee4b2b'
      and created_by = 'b880e73f-2617-457d-9419-34de8064246b'
      and is_personal = true
      and archived_at is null;
end $$;
