-- ENG-1619. Lets a person cancel a voice reading or a sound scene.
-- Video and pictures already store status as plain text, including cancelled.
-- Do not apply this to production from the agent. Apply it with the normal migration path.
--
-- Sound refunds stay on refund_audio_scene_credits. The function now accepts
-- cancelled as well as failed, and it still returns false when the usage was
-- already returned.

BEGIN;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.conname
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.ai_voice_generations'::regclass
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ~ 'pending'
       AND pg_get_constraintdef(c.oid) ~ 'processing'
       AND pg_get_constraintdef(c.oid) !~ 'storage_path'
       AND pg_get_constraintdef(c.oid) !~ 'error_code'
  LOOP
    EXECUTE format('ALTER TABLE public.ai_voice_generations DROP CONSTRAINT %I', r.conname);
  END LOOP;

  FOR r IN
    SELECT c.conname
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.audio_scene_generations'::regclass
       AND c.contype = 'c'
       AND (
         (
           pg_get_constraintdef(c.oid) ~ 'queued'
           AND pg_get_constraintdef(c.oid) ~ 'generating'
           AND pg_get_constraintdef(c.oid) ~ 'indeterminate'
           AND pg_get_constraintdef(c.oid) !~ 'workflow_run_id'
         )
         OR (
           pg_get_constraintdef(c.oid) ~ 'credits_refunded'
           AND pg_get_constraintdef(c.oid) ~ 'failed'
           AND pg_get_constraintdef(c.oid) !~ 'credits_charged'
         )
       )
  LOOP
    EXECUTE format('ALTER TABLE public.audio_scene_generations DROP CONSTRAINT %I', r.conname);
  END LOOP;
END
$$;

ALTER TABLE public.ai_voice_generations DROP CONSTRAINT IF EXISTS ai_voice_generations_status_check;
ALTER TABLE public.ai_voice_generations
  ADD CONSTRAINT ai_voice_generations_status_check
  CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'cancelled'));

ALTER TABLE public.audio_scene_generations DROP CONSTRAINT IF EXISTS audio_scene_generations_status_check;
ALTER TABLE public.audio_scene_generations DROP CONSTRAINT IF EXISTS audio_scene_generations_credits_refunded_check;
ALTER TABLE public.audio_scene_generations
  ADD CONSTRAINT audio_scene_generations_status_check
  CHECK (status IN ('queued', 'generating', 'completed', 'failed', 'indeterminate', 'cancelled'));
ALTER TABLE public.audio_scene_generations
  ADD CONSTRAINT audio_scene_generations_credits_refunded_check
  CHECK (NOT credits_refunded OR status IN ('failed', 'cancelled'));

CREATE OR REPLACE FUNCTION public.refund_audio_scene_credits(p_generation_id uuid, p_publisher_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_generation public.audio_scene_generations%rowtype;
  v_balance integer;
begin
  select * into v_generation from public.audio_scene_generations
    where id = p_generation_id and publisher_id = p_publisher_id for update;
  if not found then return false; end if;
  if v_generation.status not in ('failed', 'cancelled') or v_generation.credits_refunded then return false; end if;
  if not exists (select 1 from public.credit_transactions
    where publisher_id = v_generation.publisher_id and dedupe_id = v_generation.id
      and type = 'deduction' and amount = -v_generation.credits_charged
      and media_request_id = v_generation.media_request_id) then
    raise exception 'Matching Sound Scene deduction not found';
  end if;
  v_balance := public.usage_give_back(v_generation.publisher_id, v_generation.credits_charged, 'as:' || v_generation.id::text);
  insert into public.credit_transactions (
    publisher_id, type, amount, description, dedupe_id, media_request_id, balance_after
  ) values (v_generation.publisher_id, 'refund', v_generation.credits_charged, 'Sound Scene refund',
    v_generation.id, v_generation.media_request_id, v_balance);
  update public.audio_scene_generations set credits_refunded = true, updated_at = now()
    where id = v_generation.id;
  return true;
end;
$function$;

COMMIT;
