-- ENG-404 U1 — the language MENU and the client website, both server-managed.
--
-- PENDING PROD APPLICATION — HAND-RUN IN PROD, THEN GRADUATE INTO supabase/migrations/ UNDER
-- `20260824_client_workspaces_languages_website.sql` WITH AN `APPLIED TO PROD <date>` HEADER.
-- While it sits in supabase/prepared/ neither CI's fresh replay nor the integration harness applies
-- it (both glob supabase/migrations/ wholesale), so the U1 forgery tests in
-- __tests__/integration/rls-smoke.test.ts stay red until graduation. That is the designed order —
-- see supabase/prepared/README.md.
--
-- ─── What this adds, and why both columns are server-managed ───
--
-- `content_languages` is the MENU of languages a workspace's pieces may be written in (KD1/KTD1);
-- `content_language` keeps its current meaning as the MAIN language and is untouched, so every
-- existing consumer keeps working. `website_url` is the client's site, moved out of the Sources
-- step into Basics (KD9/KTD9) and read by BOTH the existing colours ingest and the new company-fact
-- research.
--
-- Both go through `client_workspaces_block_client_writes` for the same reason `content_language`
-- already does: workspace-context.ts interpolates these values into the system prompt, and the
-- fact-research engine will fetch `website_url`. An unbounded client write to either is a
-- prompt-injection vector (menu) or an SSRF steering vector (url), not a bad label. This table has
-- shipped that exact hole twice — hence the per-column forgery tests, one clause at a time.
--
-- Follows the camera-move / is_personal precedent (CLAUDE.md): a NEW migration that CREATE OR
-- REPLACEs the WHOLE function, reproducing EVERY existing clause (or they are silently dropped),
-- and re-asserts the REVOKE/GRANT footer, because CREATE OR REPLACE re-triggers ALTER DEFAULT
-- PRIVILEGES on this project. Verb scope is unchanged (BEFORE INSERT OR UPDATE).

BEGIN;

-- ─── Columns ───

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS content_languages text[];

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS website_url text;

COMMENT ON COLUMN public.client_workspaces.content_languages IS
  'ENG-404 — the MENU of languages this workspace''s pieces may be written in (KD1). English is always a member (enforced in the API layer, not here: a NULL menu is the untouched-workspace state and must stay writable to NULL). content_language remains the MAIN language and must be a member of this menu. Server-managed: blocked for non-service-role by client_workspaces_block_client_writes.';

COMMENT ON COLUMN public.client_workspaces.website_url IS
  'ENG-404 — the client''s website, owned by the Basics step (KD9/KTD9). Read by the brand-kit colours ingest and the company-fact research engine. Server-managed: blocked for non-service-role by client_workspaces_block_client_writes (it steers an outbound fetch).';

-- ─── Guard: FULL body reproduced from 20260720_client_workspaces_personal_flag.sql,
--      plus the content_languages + website_url clauses in BOTH arms. ───

CREATE OR REPLACE FUNCTION public.client_workspaces_block_client_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.onboarding_status  IS DISTINCT FROM 'onboarding'
        OR NEW.onboarded_at     IS NOT NULL
        OR NEW.onboarded_by     IS NOT NULL
        OR NEW.content_language IS NOT NULL
        OR NEW.is_personal      IS DISTINCT FROM false
        OR NEW.content_languages IS NOT NULL
        OR NEW.website_url      IS NOT NULL
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.onboarding_status   IS DISTINCT FROM OLD.onboarding_status
        OR NEW.onboarded_at      IS DISTINCT FROM OLD.onboarded_at
        OR NEW.onboarded_by      IS DISTINCT FROM OLD.onboarded_by
        OR NEW.content_language  IS DISTINCT FROM OLD.content_language
        OR NEW.is_personal       IS DISTINCT FROM OLD.is_personal
        OR NEW.content_languages IS DISTINCT FROM OLD.content_languages
        OR NEW.website_url       IS DISTINCT FROM OLD.website_url
      THEN
        RAISE EXCEPTION 'column is server-managed' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

-- Trigger binding unchanged; re-asserted idempotently, atomic inside this transaction.
DROP TRIGGER IF EXISTS client_workspaces_block_client_writes_trg ON public.client_workspaces;
CREATE TRIGGER client_workspaces_block_client_writes_trg
  BEFORE INSERT OR UPDATE ON public.client_workspaces
  FOR EACH ROW EXECUTE FUNCTION public.client_workspaces_block_client_writes();

-- CREATE OR REPLACE re-triggers ALTER DEFAULT PRIVILEGES (grants anon/authenticated) — re-revoke.
REVOKE EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.client_workspaces_block_client_writes() TO service_role;

-- ─── Backfill 1: the menu ───
--
-- A workspace that HAS a main language gets a menu of {that language, en} (R4: its current single
-- language becomes the main language; R2: English is always a member). A workspace with NO language
-- set stays NULL — directive-free, byte-identical output to today, until an operator touches the
-- setting. Do NOT backfill those to {en}: that would emit a WRITE-IN directive where none exists now.
--
-- Runs as the migration owner (service-role equivalent), so the guard's non-service-role arm does
-- not apply. Idempotent: only fills rows whose menu is still NULL.

UPDATE public.client_workspaces
   SET content_languages = CASE
         WHEN content_language = 'en' THEN ARRAY['en']
         ELSE ARRAY[content_language, 'en']
       END
 WHERE content_language IS NOT NULL
   AND content_languages IS NULL;

-- ─── Backfill 2: the website ───
--
-- Source: the workspace's `website` brand-kit ingest runs. A run is tied to a workspace either
-- directly (client_workspace_id) or through its brand kit (brand_kit_id), so both are considered.
--
-- KTD9's rule, and the reason this is not a plain "latest wins": a workspace whose website runs
-- disagree on the URL is FLAGGED for manual entry, never guessed — picking the most recent of two
-- genuinely different client sites would silently point the colours ingest and the fact research at
-- the wrong company. Where every run agrees, the (single, most-recent) value is taken.

DO $backfill$
DECLARE
  filled  int := 0;
  clashed int := 0;
  r       record;
BEGIN
  CREATE TEMP TABLE _eng404_website_runs ON COMMIT DROP AS
  SELECT DISTINCT
         w.id                                    AS workspace_id,
         btrim(k.source_ref)                     AS url,
         max(k.created_at) OVER (PARTITION BY w.id, btrim(k.source_ref)) AS last_seen
    FROM public.client_workspaces w
    JOIN public.brand_kit_ingest_runs k
      ON (k.client_workspace_id = w.id)
      OR (k.client_workspace_id IS NULL AND w.brand_kit_id IS NOT NULL AND k.brand_kit_id = w.brand_kit_id)
   WHERE k.source_type = 'website'
     AND k.source_ref IS NOT NULL
     AND btrim(k.source_ref) <> '';

  -- Unambiguous: exactly one distinct URL across all of the workspace's website runs.
  UPDATE public.client_workspaces w
     SET website_url = s.url
    FROM (
      SELECT workspace_id, min(url) AS url
        FROM _eng404_website_runs
       GROUP BY workspace_id
      HAVING count(*) = 1
    ) s
   WHERE w.id = s.workspace_id
     AND w.website_url IS NULL;
  GET DIAGNOSTICS filled = ROW_COUNT;

  -- Ambiguous: left NULL on purpose, and named in the log so an operator can type the right one.
  FOR r IN
    SELECT workspace_id, array_agg(url ORDER BY last_seen DESC) AS urls
      FROM _eng404_website_runs
     GROUP BY workspace_id
    HAVING count(*) > 1
  LOOP
    clashed := clashed + 1;
    RAISE NOTICE 'ENG-404 website backfill — workspace % has conflicting website ingest URLs %, left NULL for manual entry', r.workspace_id, r.urls;
  END LOOP;

  RAISE NOTICE 'ENG-404 website backfill — % workspace(s) filled, % flagged as conflicting, % left NULL with no website ingest run',
    filled,
    clashed,
    (SELECT count(*) FROM public.client_workspaces cw
      WHERE cw.website_url IS NULL
        AND NOT EXISTS (SELECT 1 FROM _eng404_website_runs wr WHERE wr.workspace_id = cw.id));
END
$backfill$;

COMMIT;

-- ─── Verify (prod, after hand-apply) ───
-- 1. Columns present:
--      SELECT column_name, data_type FROM information_schema.columns
--       WHERE table_name='client_workspaces' AND column_name IN ('content_languages','website_url');
--        -> content_languages | ARRAY ; website_url | text
-- 2. Menu backfill shape (R4 — null-language workspaces MUST still be null):
--      SELECT content_language, content_languages, count(*)
--        FROM public.client_workspaces GROUP BY 1,2 ORDER BY 3 DESC;
--        -> 'en' => {en} ; 'ms' => {ms,en} ; NULL => NULL
--      SELECT count(*) FROM public.client_workspaces
--       WHERE content_language IS NULL AND content_languages IS NOT NULL;   -> 0
--      SELECT count(*) FROM public.client_workspaces
--       WHERE content_language IS NOT NULL AND NOT ('en' = ANY(content_languages)); -> 0
-- 3. Guard blocks a forged write to EACH new column, in an ALWAYS-ROLLED-BACK txn under forged
--    claims (keep the owner connection so RLS matches — do NOT bare SET ROLE authenticated; see the
--    SET-ROLE false-negative solution doc):
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      UPDATE public.client_workspaces SET content_languages = ARRAY['en'] WHERE id='<own id>'; -> ERROR 42501
--      ROLLBACK;
--      BEGIN; SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner-uid>"}';
--      UPDATE public.client_workspaces SET website_url = 'https://evil.example' WHERE id='<own id>'; -> ERROR 42501
--      ROLLBACK;
-- 4. Grants survived the CREATE OR REPLACE:
--      SELECT has_function_privilege('authenticated','public.client_workspaces_block_client_writes()','EXECUTE'); -> f
--      SELECT has_function_privilege('service_role','public.client_workspaces_block_client_writes()','EXECUTE');  -> t
-- 5. The Add-Client route (authenticated INSERT, neither new column set) still succeeds.
