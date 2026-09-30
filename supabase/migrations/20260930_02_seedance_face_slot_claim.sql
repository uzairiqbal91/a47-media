-- ENG-919. One locked decision for a Seedance face press.
--
-- Two presses that both see one free BytePlus slot must not both take the cheap price.
-- The lock, the count, and the claim commit together. The count includes videos already
-- running, face videos waiting at the BytePlus price, and claims whose row is not inserted
-- yet. A claim older than two minutes is ignored so a crashed press cannot hold a slot.
-- Overflow does not insert a claim. Caps are arguments so the numbers stay in
-- seedance-face-route.ts.

BEGIN;

CREATE TABLE IF NOT EXISTS public.seedance_face_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL,
  slot_count integer NOT NULL CHECK (slot_count > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);

CREATE INDEX IF NOT EXISTS seedance_face_claims_open_idx
  ON public.seedance_face_claims (created_at)
  WHERE released_at IS NULL;

ALTER TABLE public.seedance_face_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.seedance_face_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.seedance_face_claims TO service_role;

CREATE OR REPLACE FUNCTION public.claim_seedance_face_slot(
  p_publisher_id uuid,
  p_quantity integer,
  p_byteplus_cap integer,
  p_higgsfield_cap integer
)
RETURNS TABLE(vendor text, claim_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_staff boolean;
  v_running integer;
  v_running_staff integer;
  v_pending integer;
  v_pending_staff integer;
  v_claims integer;
  v_claims_staff integer;
  v_occupied integer;
  v_staff_occupied integer;
  v_higgsfield integer;
  v_vendor text;
  v_claim uuid;
BEGIN
  IF p_publisher_id IS NULL
     OR p_quantity IS NULL OR p_quantity < 1
     OR p_byteplus_cap IS NULL OR p_byteplus_cap < 1
     OR p_higgsfield_cap IS NULL OR p_higgsfield_cap < 1 THEN
    RAISE EXCEPTION 'invalid seedance face claim' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('seedance_face_slot', 0));

  v_staff := public.is_staff(p_publisher_id);

  SELECT count(*)::integer INTO v_running
    FROM public.ai_video_generations
   WHERE provider = 'byteplus'
     AND status IN ('processing', 'downloading')
     AND model LIKE 'seedance-2%';

  SELECT count(*)::integer INTO v_running_staff
    FROM public.ai_video_generations g
    JOIN public.publishers p ON p.id = g.publisher_id AND p.is_staff IS TRUE
   WHERE g.provider = 'byteplus'
     AND g.status IN ('processing', 'downloading')
     AND g.model LIKE 'seedance-2%';

  SELECT count(*)::integer INTO v_pending
    FROM public.ai_video_generations g
   WHERE g.provider = 'byteplus'
     AND g.status = 'pending'
     AND g.external_task_id IS NULL
     AND g.model LIKE 'seedance-2%'
     AND EXISTS (
       SELECT 1
         FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(g.options -> 'referenceFaceScans') = 'array'
                THEN g.options -> 'referenceFaceScans'
                ELSE '[]'::jsonb END
         ) scan
        WHERE scan ->> 'verdict' = 'portrait'
     );

  SELECT count(*)::integer INTO v_pending_staff
    FROM public.ai_video_generations g
    JOIN public.publishers p ON p.id = g.publisher_id AND p.is_staff IS TRUE
   WHERE g.provider = 'byteplus'
     AND g.status = 'pending'
     AND g.external_task_id IS NULL
     AND g.model LIKE 'seedance-2%'
     AND EXISTS (
       SELECT 1
         FROM jsonb_array_elements(
           CASE WHEN jsonb_typeof(g.options -> 'referenceFaceScans') = 'array'
                THEN g.options -> 'referenceFaceScans'
                ELSE '[]'::jsonb END
         ) scan
        WHERE scan ->> 'verdict' = 'portrait'
     );

  SELECT COALESCE(sum(slot_count), 0)::integer INTO v_claims
    FROM public.seedance_face_claims
   WHERE released_at IS NULL
     AND created_at > now() - interval '2 minutes';

  SELECT COALESCE(sum(c.slot_count), 0)::integer INTO v_claims_staff
    FROM public.seedance_face_claims c
    JOIN public.publishers p ON p.id = c.publisher_id AND p.is_staff IS TRUE
   WHERE c.released_at IS NULL
     AND c.created_at > now() - interval '2 minutes';

  v_occupied := v_running + v_pending + v_claims;
  v_staff_occupied := v_running_staff + v_pending_staff + v_claims_staff;

  IF v_occupied + p_quantity <= p_byteplus_cap
     OR (v_staff AND v_staff_occupied + p_quantity <= p_byteplus_cap) THEN
    INSERT INTO public.seedance_face_claims (publisher_id, slot_count)
    VALUES (p_publisher_id, p_quantity)
    RETURNING id INTO v_claim;
    v_vendor := 'byteplus';
  ELSE
    SELECT (
      (SELECT count(*) FROM public.ai_video_generations
        WHERE provider = 'higgsfield' AND status IN ('processing', 'downloading'))
      + (SELECT count(*) FROM public.studio_generations
        WHERE status IN ('rendering', 'saving', 'unconfirmed'))
    )::integer INTO v_higgsfield;
    v_claim := NULL;
    v_vendor := CASE WHEN v_higgsfield < p_higgsfield_cap THEN 'higgsfield' ELSE 'fal' END;
  END IF;

  RETURN QUERY SELECT v_vendor, v_claim;
END;
$function$;

CREATE OR REPLACE FUNCTION public.release_seedance_face_claim(p_claim_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  UPDATE public.seedance_face_claims
     SET released_at = now()
   WHERE id = p_claim_id
     AND released_at IS NULL;
$function$;

REVOKE ALL ON FUNCTION public.claim_seedance_face_slot(uuid, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_seedance_face_slot(uuid, integer, integer, integer) TO service_role;
REVOKE ALL ON FUNCTION public.release_seedance_face_claim(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_seedance_face_claim(uuid) TO service_role;

COMMIT;
