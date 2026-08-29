-- ENG-404 U4 step 5 / R8 — remap the free-typed jurisdiction on existing regulated workspaces.
--
-- ═══ STATUS: THE ONE KNOWN CASE IS DONE (2026-08-24) ═══
--
-- `AE-CMA` was approved and Daman Markets (prod) was remapped onto it on 2026-08-24. The census in
-- step 1 now returns ZERO rows, which is the whole point of it. This file is kept as a standing
-- CENSUS tool: run step 1 alone, any time, to check that no regulated workspace points at a
-- jurisdiction with no approved rulebook. The dropdown makes that state unreachable for NEW
-- configuration, but a rulebook can still be superseded or un-approved AFTER a client is pointed at
-- it — and that is exactly the state this query finds.
--
-- ═══ ORIGINAL GATE (kept for the next case) ═══
--
-- The TARGET IS KNOWN. The affected workspace is a MAINLAND UAE client: its stored regulator reads
-- "Capital Market Authority (CMA)", which is correct and current — the federal CMA replaced the
-- Securities and Commodities Authority (SCA) entirely on 1 January 2026. Only its free-text
-- `jurisdiction` ("United Arab Emirates (UAE) Mainland") is unresolvable. So the remap target is
-- `AE-CMA`, not DFSA (which regulates DIFC only) and not FSRA (ADGM only) — the federal CMA does not
-- regulate either free zone, so neither is a near-enough substitute.
--
-- This script is therefore blocked on ONE thing:
--
--   The `AE-CMA` rulebook exists AND is approved (KD10, KD15, KD17). It is not drafted yet. Until it
--   is, there is no correct value to remap TO — and remapping to a neighbouring regime because it
--   happens to be approved would point a real client at rules it does not answer to. That is worse
--   than the current state: today the gate refuses with a readable error naming the problem; a wrong
--   remap would let content through against the wrong rulebook, silently.
--
-- Until it holds, the affected workspace keeps refusing with the typed `ruleset_missing` gate error
-- ("This client is set to …, which has no approved rulebook"). That is the designed interim.
--
-- ═══ WHY A SCRIPT AND NOT A UI EDIT ═══
--
-- An operator CAN fix this from the client's compliance page now that it is a dropdown — and that is
-- the preferred route for a single client. This script exists for two things the UI cannot do:
-- report the full census first, and leave a record of exactly what was changed.

BEGIN;

-- ─── 1. CENSUS: every regulated workspace whose jurisdiction is not an approved rulebook ───
--
-- Run this ALONE first (with the rest of the file commented out). It is read-only.

SELECT
  w.id                AS workspace_id,
  w.name              AS workspace_name,
  c.jurisdiction      AS stored_jurisdiction,
  c.regulator         AS stored_regulator,
  (SELECT count(*) FROM public.compliance_pieces p
    WHERE p.client_workspace_id = w.id)                            AS pieces_total,
  (SELECT count(*) FROM public.compliance_pieces p
    WHERE p.client_workspace_id = w.id AND p.status <> 'draft')    AS pieces_beyond_draft
FROM public.compliance_workspace_config c
JOIN public.client_workspaces w ON w.id = c.client_workspace_id
WHERE c.jurisdiction IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.compliance_rulesets r
     WHERE r.jurisdiction = c.jurisdiction
       AND r.client_workspace_id IS NULL
       AND r.is_current
       AND r.is_approved
  )
ORDER BY w.name;

-- ─── 2. THE REMAP — fill in the two placeholders, then uncomment ───
--
-- `pieces_beyond_draft` above must be read before running this. The
-- `enforce_jurisdiction_set_no_exempt_pieces` trigger REFUSES a jurisdiction change while the
-- workspace holds `not_regulated` or `legacy_exempt` pieces; its message names what to resolve. At
-- the time this was written the affected workspace's 35 pieces were all `draft`, so the trigger did
-- not fire — but that was true on one day, and this file may be run on another. Re-check.

-- UPDATE public.compliance_workspace_config c
--    SET jurisdiction = '<APPROVED_RULESET_KEY>',          -- 'AE-CMA' for the known mainland client
--        regulator    = r.regulator_name,
--        settings     = jsonb_set(
--                         coalesce(c.settings, '{}'::jsonb),
--                         '{jurisdiction_display}',
--                         jsonb_build_object(
--                           'countryName',   '<COUNTRY_DISPLAY_NAME>',   -- 'United Arab Emirates'
--                           'regulatorName', r.regulator_name
--                         )
--                       ),
--        updated_at   = now()
--   FROM public.compliance_rulesets r
--  WHERE c.client_workspace_id = '<WORKSPACE_UUID>'
--    AND r.jurisdiction = '<APPROVED_RULESET_KEY>'
--    AND r.client_workspace_id IS NULL
--    AND r.is_current
--    AND r.is_approved;          -- refuses to remap onto an unapproved rulebook: 0 rows, not a bad write

-- ─── 3. VERIFY (still inside the transaction — read before COMMIT) ───
--
-- The census in step 1, re-run, must return ZERO rows. If it does not, the remap did not land:
-- most likely the key is not approved, so the UPDATE matched nothing and reported "UPDATE 0".

COMMIT;

-- ─── 4. Confirm the gate can now resolve the workspace's rules ───
--      SELECT count(*) FROM public.compliance_rules r
--        JOIN public.compliance_rulesets s ON s.id = r.ruleset_id
--       WHERE s.jurisdiction = '<APPROVED_RULESET_KEY>' AND s.client_workspace_id IS NULL AND s.is_current;
--        -> > 0
--    Then submit one draft piece in that workspace: it must reach the approval queue instead of
--    failing with `ruleset_missing`.
