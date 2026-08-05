-- U1 (R16, R22, R30) · The definitive flag becomes server-managed, and one-Definitive-per-lens
-- becomes a database fact.
--
-- APPLIED TO PROD 2026-08-05 — HAND-RUN (R-S1), `psql -f` against the pooler as `postgres`.
-- Also replayed by the integration harness and CI's fresh-replay job; red/green proofs live in
-- __tests__/integration/lens-definitive-guard.test.ts, which was watched failing against a real
-- database before this file existed.
--
-- Verified on prod by querying it directly rather than trusting the apply's success output — the
-- failure mode this file's siblings exist to document is a DDL statement that reports success and
-- changes nothing. Structure:
--   * both triggers BEFORE INSERT OR UPDATE (tgtype bits 2|4|16 set on each) ✓
--   * has_function_privilege on both guards: anon=f, authenticated=f, service_role=t ✓
--   * lens_versions_one_definitive_per_lens present, UNIQUE (lens_id) WHERE is_definitive ✓
--   * the remediation was a no-op (`UPDATE 0`) and all 65 Definitive rows survived ✓
-- Behaviour, as the OWNING publisher of a real legacy lens, each inside a rolled-back transaction
-- and each paired with a reachability probe on an unguarded column of the same row (rows=1):
--   * demote true→false, promote false→true, retype a version, retype a lens, rescope a lens,
--     and INSERT a version born Definitive → all 42501 ✓
--   * INSERT a lens scoped to someone else's workspace → 42501 (the squat) ✓
--   * writing `json_payload` / `lenses.name`, and INSERTing a version born a DRAFT → all succeed,
--     so the guard is not a blanket write block ✓
-- Behaviour as the service identity, same discipline:
--   * always-false insert, sibling-demote, carry-forward insert, and
--     `promote_master_to_definitive` (status=ok, target left Definitive, exactly one per lens) ✓
--   * the OLD insert-then-demote order → 23505 on the new index, which is the measured proof that
--     KTD5's reorder in master-lens-saver.ts is load-bearing and not cosmetic ✓
-- Post-probe state re-read: 65 Definitive rows, zero probe rows left behind.
--
-- One probe misfired first and is worth recording, because it is the shape that makes a guard look
-- absent: `SET is_definitive = true` on a row where it was ALREADY true raised nothing — correctly,
-- since `IS DISTINCT FROM` sees no change. Testing a boolean guard requires writing the OTHER
-- value, or a row holding the other value.
--
-- Idempotent (CREATE OR REPLACE + DROP TRIGGER IF EXISTS + CREATE INDEX IF NOT EXISTS), so
-- re-running it is safe and is the intended way to apply it.
--
-- Rollback:
--   DROP TRIGGER lens_versions_block_client_definitive_writes_trg ON public.lens_versions;
--   DROP TRIGGER lenses_block_client_gate_writes_trg ON public.lenses;
--   DROP INDEX public.lens_versions_one_definitive_per_lens;
-- That reopens the hole rather than returning to safety, and it re-permits two Definitive rows
-- on one lens — which `master-lens-saver.ts` no longer produces, but nothing would then stop.
--
-- THE INDEX AND THE CODE ARE COUPLED — do not revert one alone. This file was applied to prod
-- BEFORE its companion code merged, so the ordering is real rather than hypothetical:
--   * index live + OLD code (insert-then-demote)  → EVERY save of an already-Definitive Master
--     Lens 23505s, throws, and surfaces as a 500. Step 4 has already cleared `is_current` by
--     then, so the lens is also left with no current version and the next save 404s.
--   * index live + NEW code (demote-then-insert)  → correct. This is the only safe combination.
--   * index dropped + NEW code                    → still correct; the saver's order is safe on
--     its own, it simply loses the database backstop.
-- So reverting the application code REQUIRES also running the DROP INDEX above, and re-applying
-- the index REQUIRES the new saver already deployed.
--
-- ─── Why this exists now ───
--
-- KD11 keeps automatic promotion to Definitive during onboarding. After U9 moves the workspace
-- unlock gate onto the Master Lens (R15), the gate therefore certifies that a Definitive master
-- lens EXISTS for a workspace — not that a human read it. This trigger (R16) and the
-- workspace-scoped predicate (R17) become the only two controls left on that gate. If either is
-- weak the gate is decorative, so R16 ships ahead of or with R15, never after.
--
-- ─── The hole ───
--
-- `lens_versions` and `lenses` carry a blanket `GRANT ALL` to anon and authenticated, no CHECK
-- clause on their update policies, and — before this file — not one trigger between them. The
-- row policies are pure ownership:
--
--     lens_versions_update_own  FOR UPDATE  USING (EXISTS (SELECT 1 FROM lenses
--                                                   WHERE lenses.id = lens_versions.lens_id
--                                                     AND lenses.publisher_id = auth.uid()))
--     lenses_update_own         FOR UPDATE  USING (auth.uid() = publisher_id)
--
-- `lenses_update_own` has a USING and no WITH CHECK, so Postgres reuses USING for the check:
-- `publisher_id` is pinned and every other column — including `lens_type` and
-- `client_workspace_id` — is free. Measured against the harness before this migration: all six
-- forged writes below succeeded, each on a row the actor could demonstrably reach.
--
-- The attack does not need a staff account. Production holds 50 Definitive `qa` versions on
-- legacy operator lenses (created 2026-01-28 … 2026-06-30, `client_workspace_id` and `lens_type`
-- both NULL), each owned by an ordinary publisher. That publisher can:
--
--   1. UPDATE lens_versions SET is_definitive = true  -- promote anything, no route, no audit
--   2. UPDATE lens_versions SET lens_type   = 'master'
--   3. UPDATE lenses SET lens_type = 'master', client_workspace_id = '<a workspace>'
--
-- and the R17 predicate — a Definitive version of a master lens belonging to this workspace —
-- reads true on a lens nobody ever promoted. (1) alone is the R16 hole; (2) and (3) are the R30
-- hole, and closing only (1) leaves the gate satisfiable by retyping and rescoping.
--
-- ─── INSERT is part of the hole, not outside it ───
--
-- The precedent this file follows learned that twice: `client_workspaces_block_client_writes`
-- shipped BEFORE UPDATE and left a row birthable already through the gate;
-- `trg_protect_is_staff` shipped BEFORE UPDATE and left DELETE+INSERT self-promotion open for
-- months. Both triggers here fire BEFORE INSERT OR UPDATE.
--
-- On `lens_versions` the INSERT arm closes the direct route to (1): the row is reachable by an
-- owner's INSERT, not only by an UPDATE, and `lens_versions_insert_own` is the same bare
-- ownership predicate.
--
-- On `lenses` the INSERT arm closes something adjacent that the UPDATE arm cannot reach.
-- `idx_lenses_workspace_type_unique` is UNIQUE on (client_workspace_id, lens_type), and
-- `lenses_insert_own`'s WITH CHECK constrains `publisher_id` ONLY — it says nothing about which
-- workspace the row points at. So any signed-in user could INSERT
-- `(publisher_id = self, client_workspace_id = <ANY workspace>, lens_type = 'master')` and
-- permanently occupy that workspace's master slot. `upsertLensForType` get-or-creates on exactly
-- that key, so the next Master Lens generation for that client would write the client's brand
-- voice into a lens row owned by a stranger, readable through `lenses_select_own` /
-- `lens_versions_select_own`. That is a cross-tenant leak reachable from a signup, and the same
-- two columns close it. Nothing legitimate is affected: every `lenses` INSERT in the application
-- runs through `upsertLensForType` on a service-role client, and the retired `/dashboard/lens`
-- UI (removed 2026-07-20) set neither column.
--
-- ─── Why a trigger and not a column REVOKE ───
--
-- `REVOKE UPDATE (is_definitive) FROM authenticated` does nothing, silently: `authenticated`
-- holds TABLE-level UPDATE here, which implies every column, and a column-level REVOKE only
-- removes column-specific grants. Postgres accepts the statement and changes not one privilege.
-- Making it work would mean revoking the table grant and re-granting column by column, which
-- leaves the trap that column grants do not extend to columns added later.
--
-- ─── The predicate ───
--
-- `auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL` is the exact
-- predicate of the two sibling guards: block JWT-bearing callers (authenticated, anon), never
-- break a claim-less session. The escape hatch is load-bearing twice over — the remediation
-- UPDATE at the bottom of this very file runs claim-less, and so does every future ops fix.
--
-- SECURITY DEFINER matters for a reason that is easy to get backwards: it changes the USER, not
-- `auth.role()`, which reads the `request.jwt.claims` GUC the caller owns. So a guard written
-- against `current_user` would exempt everybody the moment it was invoked from a SECURITY
-- DEFINER function — `promote_master_to_definitive` among them — while this one correctly sees
-- the caller's role there.

BEGIN;

-- ─────────────────────────────────────────────────────────────────────────────
-- 1. lens_versions — the flag itself, plus the version-side gate inputs.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.lens_versions_block_client_definitive_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
-- Pin search_path on every SECURITY DEFINER function (project convention —
-- 20260512_harden_helper_functions_search_path.sql).
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      -- There is no OLD on an INSERT, so the comparison is against the value a fresh row may
      -- carry: not promoted. `is_definitive` is `boolean DEFAULT false` and NULLABLE, so the
      -- test is `IS TRUE` rather than the siblings' `IS DISTINCT FROM false` — a client that
      -- omits the column, or explicitly writes NULL, has not set the flag and must pass.
      -- `IS DISTINCT FROM false` would refuse a NULL, which is a write this guard has no
      -- business refusing.
      --
      -- `lens_type` is deliberately NOT pinned on INSERT: a fresh version may be born 'master'
      -- because being master buys nothing while `is_definitive` cannot be true. Pinning it here
      -- would refuse writes the gate does not care about.
      --
      -- CAVEAT, added after review — "buys nothing" is no longer strictly true. U3's
      -- `resolveApprovedLensVersion` keys its fallback on whether the lens carries ANY
      -- master-typed current version: one such row flips the outcome to `awaiting_promotion`,
      -- which makes `prepareRun` refuse to generate. So an owner CAN insert a master-typed
      -- `is_current` row onto their own qa/sample lens and lock that workspace out of generation.
      -- It is self-inflicted, self-scoped (RLS confines the INSERT to lenses they own) and
      -- self-reversible (`is_current` and DELETE are unguarded), so it is not the cross-tenant
      -- class this file exists to close and it is NOT fixed here. Widening the arm to also refuse
      -- `NEW.lens_type = 'master'` is a follow-up migration; all three application insert sites
      -- run as service_role, so nothing legitimate would be affected.
      IF NEW.is_definitive IS TRUE THEN
        RAISE EXCEPTION 'lens_versions.is_definitive is server-managed; promote through promote_master_to_definitive()'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      -- `lens_id` is pinned alongside the two gate columns. It is the same rescope one table
      -- over — move the Definitive row rather than the lens under it — and it is the one variant
      -- that survives pinning `lens_type` on both tables. Nothing in the application rewrites
      -- it: all three INSERT sites set it once (lens-persistence, master-lens-saver,
      -- sample-lens-saver) and no UPDATE site touches it.
      IF NEW.is_definitive IS DISTINCT FROM OLD.is_definitive
        OR NEW.lens_type  IS DISTINCT FROM OLD.lens_type
        OR NEW.lens_id    IS DISTINCT FROM OLD.lens_id
      THEN
        RAISE EXCEPTION 'lens_versions.is_definitive / lens_type / lens_id are server-managed'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.lens_versions_block_client_definitive_writes() IS
  'BEFORE INSERT OR UPDATE on lens_versions. Only service_role (or a claim-less ops session) may set is_definitive or move a version between lenses/types. R16, R30.';

DROP TRIGGER IF EXISTS lens_versions_block_client_definitive_writes_trg ON public.lens_versions;
CREATE TRIGGER lens_versions_block_client_definitive_writes_trg
  BEFORE INSERT OR UPDATE ON public.lens_versions
  FOR EACH ROW EXECUTE FUNCTION public.lens_versions_block_client_definitive_writes();

-- ─────────────────────────────────────────────────────────────────────────────
-- 2. lenses — the lens-side gate inputs: what type it is, and whose workspace it is in.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.lenses_block_client_gate_writes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF TG_OP = 'INSERT' THEN
      -- A fresh lens may be born legacy-shaped (both NULL) and nothing else. See "INSERT is part
      -- of the hole" in the header: this is what stops a signup squatting any workspace's master
      -- slot on the (client_workspace_id, lens_type) unique index.
      IF NEW.lens_type IS NOT NULL OR NEW.client_workspace_id IS NOT NULL THEN
        RAISE EXCEPTION 'lenses.lens_type / client_workspace_id are server-managed'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF NEW.lens_type          IS DISTINCT FROM OLD.lens_type
        OR NEW.client_workspace_id IS DISTINCT FROM OLD.client_workspace_id
      THEN
        RAISE EXCEPTION 'lenses.lens_type / client_workspace_id are server-managed'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

COMMENT ON FUNCTION public.lenses_block_client_gate_writes() IS
  'BEFORE INSERT OR UPDATE on lenses. Only service_role (or a claim-less ops session) may type a lens or scope it to a workspace. R30.';

DROP TRIGGER IF EXISTS lenses_block_client_gate_writes_trg ON public.lenses;
CREATE TRIGGER lenses_block_client_gate_writes_trg
  BEFORE INSERT OR UPDATE ON public.lenses
  FOR EACH ROW EXECUTE FUNCTION public.lenses_block_client_gate_writes();

-- Trigger functions are invoked internally by Postgres and never need an EXECUTE grant for
-- non-service-role principals. On this Supabase project `REVOKE … FROM PUBLIC` alone is
-- insufficient — ALTER DEFAULT PRIVILEGES FOR ROLE postgres re-grants anon/authenticated at
-- CREATE time — so revoke them by name (docs/solutions/security-issues:
-- supabase-default-privileges-revoke-public-insufficient). rls-smoke.test.ts holds a standing
-- audit that every SECURITY DEFINER function in `public` is un-executable as anon/authenticated;
-- without this footer these two would land in it.
REVOKE EXECUTE ON FUNCTION public.lens_versions_block_client_definitive_writes() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.lens_versions_block_client_definitive_writes() TO service_role;
REVOKE EXECUTE ON FUNCTION public.lenses_block_client_gate_writes() FROM PUBLIC, anon, authenticated;
GRANT  EXECUTE ON FUNCTION public.lenses_block_client_gate_writes() TO service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3. Remediation, then uniqueness (R22).
-- ─────────────────────────────────────────────────────────────────────────────
--
-- Order is not cosmetic: the index build scans existing rows, so a lens carrying two Definitive
-- versions would abort the whole transaction and leave the tables unguarded. Remediate first.
--
-- Production was probed on 2026-08-05 before this file was written: 65 lenses hold a Definitive
-- version, every one of them exactly one, all `is_current`, none spanning two lens types. So the
-- remediation is a no-op there and the index keys on `lens_id` alone — the plan's deferred
-- Outstanding Question, answered by measurement rather than by assumption. The narrower key holds
-- while non-master versions are never definitive: the 50 legacy Definitive `qa` rows all sit on
-- lenses that carry no other Definitive version, `insertLensVersion` and `sample-lens-saver` both
-- write `false` unconditionally, and `promote_master_to_definitive` refuses anything whose
-- `lens_type` is not 'master'.
--
-- The remediation still has to be correct. It replays into the integration harness and into CI's
-- fresh-replay job, and it is the one statement standing between a dirty environment and a failed
-- index build. `__tests__/integration/lens-definitive-guard.test.ts` extracts the two blocks below
-- BY THESE MARKERS and runs them against seeded duplicates — do not delete or rename the markers,
-- or a hand-copied duplicate in the test would drift from the SQL that actually ships.

-- ══ REMEDIATE ══
-- Keep the current version; failing that the highest version_number. Demoting the current row and
-- keeping a superseded draft would strip Definitive from the lens the workspace is running on.
WITH ranked AS (
  SELECT id,
         row_number() OVER (
           PARTITION BY lens_id
           ORDER BY is_current DESC NULLS LAST, version_number DESC, created_at DESC, id
         ) AS rn
    FROM public.lens_versions
   WHERE is_definitive
)
UPDATE public.lens_versions lv
   SET is_definitive = false
  FROM ranked r
 WHERE lv.id = r.id
   AND r.rn > 1;
-- ══ /REMEDIATE ══

-- ══ INDEX ══
CREATE UNIQUE INDEX IF NOT EXISTS lens_versions_one_definitive_per_lens
  ON public.lens_versions (lens_id)
  WHERE is_definitive;
-- ══ /INDEX ══

COMMENT ON INDEX public.lens_versions_one_definitive_per_lens IS
  'R22 — at most one Definitive version per lens, enforced by the database rather than by convention. Requires writers to demote before they insert (KTD5); master-lens-saver.ts does.';

COMMIT;

-- ─── Verify (prod, after apply) ───
--
-- 1. Both triggers cover INSERT and UPDATE (tgtype: BEFORE ROW = 2, INSERT = 4, UPDATE = 16):
--      SELECT tgname, (tgtype & 4) <> 0 AS ins, (tgtype & 16) <> 0 AS upd
--        FROM pg_trigger
--       WHERE tgrelid IN ('public.lens_versions'::regclass, 'public.lenses'::regclass)
--         AND NOT tgisinternal;
--
-- 2. The revoke footer took (expect f / f / t):
--      SELECT has_function_privilege('anon', p.oid, 'EXECUTE'),
--             has_function_privilege('authenticated', p.oid, 'EXECUTE'),
--             has_function_privilege('service_role', p.oid, 'EXECUTE')
--        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
--       WHERE n.nspname = 'public'
--         AND p.proname IN ('lens_versions_block_client_definitive_writes',
--                           'lenses_block_client_gate_writes');
--
-- 3. No lens carries two Definitive versions (expect 0 rows):
--      SELECT lens_id, count(*) FROM public.lens_versions WHERE is_definitive
--       GROUP BY lens_id HAVING count(*) > 1;
--
-- 4. The forged write is refused (expect ERROR 42501). Pass a `sub` that OWNS the lens — a
--    BEFORE trigger never fires on a row RLS filtered out, so a claim without a subject reports
--    a working guard as broken:
--      SET LOCAL request.jwt.claims = '{"role":"authenticated","sub":"<owner uid>"}';
--      UPDATE public.lens_versions SET is_definitive = true WHERE id = '<their version>';
--
-- 5. An unguarded column is still writable by that owner (expect UPDATE 1) — the guard must not
--    become a blanket write block:
--      UPDATE public.lens_versions SET json_payload = json_payload WHERE id = '<their version>';
--
-- 6. Promotion still works end to end (expect status = 'ok'):
--      SELECT status FROM promote_master_to_definitive('<lens>', '<version>', '<staff uid>');
