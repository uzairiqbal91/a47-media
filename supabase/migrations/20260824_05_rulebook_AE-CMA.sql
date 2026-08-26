-- ENG-404 U5 — A47 baseline rulebook: UAE MAINLAND — Capital Market Authority (AE-CMA).
--
-- APPLIED TO PROD 2026-08-24 — and STILL PENDING ANDRE'S APPROVAL (KD10, KD15).
--
-- APPLIED IS NOT APPROVED. These rows exist in production with `is_approved = false`, so the
-- jurisdiction dropdown does not offer the CMA and the mainland client is NOT yet remapped.
-- Approving it is a separate, deliberate action — the UPDATE at the foot of this file.
--
-- Graduated from supabase/prepared/ on the day it was applied; the replay tooling must apply it too,
-- or the test schemas silently diverge from prod.
--
-- REQUIRES: 20260824_02_compliance_ruleset_release_state.sql (applied to prod 2026-08-24).
--
-- ═══ WHY THIS ONE MATTERS MOST ═══
--
-- The single regulated workspace in production is a MAINLAND client. Its stored regulator reads
-- "Capital Market Authority (CMA)" — correct and current — while its free-text jurisdiction
-- ("United Arab Emirates (UAE) Mainland") matches no rulebook, so its rule lookup can never succeed
-- and every submit and approve for it fails. This rulebook is the only thing standing between that
-- client and a working compliance gate (KD17).
--
-- ═══ THE REGULATOR ═══
--
-- The **Securities and Commodities Authority (SCA) no longer exists.** On 1 January 2026 Federal
-- Decree-Law No. (32) of 2025 (Concerning the Capital Market Authority) and No. (33) of 2025
-- (Concerning the Regulation of the Capital Market) came into force, repealing Federal Law No. (4)
-- of 2000 and reconstituting the SCA as the **Capital Market Authority (CMA)**, its legal successor.
-- All SCA licences, registrations and approvals transferred automatically.
--
-- Two consequences for anyone re-reading this file:
--
--   1. The operative rulebook is still the **Regulations Manual of the Financial Activities**,
--      adopted by Chairman Decision No. (13/Chairman) of 2021 — issued in the SCA's name and
--      inherited by the CMA. A reader searching those documents for "CMA" will find nothing and may
--      wrongly conclude the source is stale. It is not; the authority was renamed, not the manual.
--   2. The CMA has begun amending that manual under its own name — Chairman Decisions
--      No. (11/Chairman) and No. (13/Chairman) of 2026 both amend it. Anyone revisiting this
--      rulebook should re-read the manual as amended, not the 2021 text alone.
--
-- ⚠ `AE-CMA` (UAE, federal) and `SA-CMA` (Saudi Arabia, under the Capital Market Law) are DIFFERENT
-- regulators that share an acronym. The country prefix is the only thing separating them.
--
-- ═══ SOURCES ═══
--
--   [MANUAL Ch.5]  Regulations Manual of the Financial Activities, Chapter 5 "General obligations",
--                  Article (1) "General Principles of licensed bodies", clause 1. Read in full from
--                  the regulator's own PDF.
--                  https://www.sca.gov.ae/assets/7949008c/en-licensing-of-the-financial-activities-and-jobs-approval.aspx
--                  Verbatim: licensed bodies must ensure "provision of valid, clear, fair and
--                  non-misleading information."
--   [MANUAL adopt] Chairman of the Authority's Board of Directors' Decision No. (13/Chairman) of
--                  2021 on the Regulations Manual of the Financial Activities and Status
--                  Regularization Mechanisms — the instrument that adopts the manual. Promotion is a
--                  licensed financial activity in its own right (activity 9), with a licensed
--                  "Promotion manager" role.
--                  https://www.sca.gov.ae/assets/5b93d7b5/the-chairman-of-the-authoritys-board-of-directors-decision-no-13chairman-of-2021-on-the.aspx
--   [DL 32/2025 · 33/2025]  The CMA's founding and market-regulation decree-laws, cited in every
--                  2026 Chairman Decision as the authority's current legal basis.
--   [RES 18/2026]  Chairman's Resolution No. (18/Chairman) of 2026 (Technical Services Fees) —
--                  relevant ONLY to the NEEDS-LEGAL note below; no rule here derives from it.
--                  https://www.uaecma.gov.ae/assets/download/f5e3540b/18-2026wenglish.aspx
--
-- ═══ SCOPE ═══
--
-- The machine-checkable subset of the duty above: phrases that contradict "valid, clear, fair and
-- non-misleading" on their face. That duty is the governing obligation and is NOT reducible to a
-- phrase list — a match is EVIDENCE of a possible breach, never a definition of compliance, and a
-- clean scan does not make a piece compliant.

BEGIN;

UPDATE public.compliance_rulesets
   SET is_current = false
 WHERE jurisdiction = 'AE-CMA'
   AND client_workspace_id IS NULL
   AND is_current
   AND id <> 'e440ca01-0000-4000-a000-000000000001';

INSERT INTO public.compliance_rulesets
  (id, client_workspace_id, jurisdiction, version, label, is_current,
   is_approved, country_code, regulator_code, regulator_name)
VALUES (
  'e440ca01-0000-4000-a000-000000000001', NULL, 'AE-CMA', 1,
  'A47 baseline — UAE mainland, Capital Market Authority (Financial Activities Manual Ch.5 Art.1) — PARTIAL, see NEEDS-LEGAL',
  true,
  false,
  'AE', 'CMA', 'Capital Market Authority'
)
ON CONFLICT (id) DO UPDATE
  SET is_current = true, label = EXCLUDED.label,
      country_code = EXCLUDED.country_code, regulator_code = EXCLUDED.regulator_code,
      regulator_name = EXCLUDED.regulator_name;

-- ═══ PROHIBITED PHRASES ═══
--
-- Advisory ('warn', overridable) for the same reason as every other rulebook here: a phrase can
-- appear legitimately inside a quotation, a denial ("we never promise guaranteed returns"), or a
-- product name, so a match prompts a human to look rather than refusing the piece. A firm may raise
-- any of these to 'fail' for itself; it may not lower one.
--
-- NOTE ON SEVERITY: unlike the DFSA rulebook, this one ships NO required_disclaimer rows, because no
-- mandated disclosure wording could be grounded in a CMA source (see NEEDS-LEGAL (1)). That absence
-- is deliberate and recorded — it is not an oversight, and it must not be filled by copying DIFC's.

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  -- A promise of a specific outcome is not "valid, clear, fair and non-misleading" on its face.
  -- Source: [MANUAL Ch.5] Art.(1) cl.1. GROUNDED.
  ('e440ca01-0000-4000-a000-000000000010', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'guaranteed return', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000011', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'guaranteed profit', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000012', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'guaranteed income', 'warn', true),

  -- Denying risk outright is the plainest case of information that is neither fair nor
  -- non-misleading. Source: [MANUAL Ch.5] Art.(1) cl.1. GROUNDED.
  ('e440ca01-0000-4000-a000-000000000013', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'risk-free', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000014', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'no risk', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000015', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'zero risk', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000016', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'cannot lose', 'warn', true),

  -- Presenting past results as a forecast asserts something the data does not support, which fails
  -- the same duty. Source: [MANUAL Ch.5] Art.(1) cl.1. GROUNDED.
  ('e440ca01-0000-4000-a000-000000000017', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'past performance guarantees', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000018', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'will continue to deliver', 'warn', true),

  -- Claiming the regulator endorses a firm or product misrepresents status. Both the current CMA
  -- name and the dissolved SCA name are listed: a piece claiming "approved by the SCA" in 2026 is
  -- asserting endorsement by an authority that no longer exists, which is if anything worse.
  -- Source: [MANUAL Ch.5] Art.(1) cl.1 (information must be VALID as well as non-misleading);
  -- [DL 32/2025] for the succession. GROUNDED.
  ('e440ca01-0000-4000-a000-000000000019', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'approved by the CMA', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000020', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'endorsed by the CMA', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000021', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'CMA approved', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000022', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'approved by the SCA', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000023', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'regulated by the SCA', 'warn', true),
  ('e440ca01-0000-4000-a000-000000000024', 'e440ca01-0000-4000-a000-000000000001', 'AE-CMA', NULL, NULL,
   'prohibited_phrase', 'Securities and Commodities Authority', 'warn', true)
ON CONFLICT (id) DO UPDATE
  SET pattern = EXCLUDED.pattern, severity = EXCLUDED.severity, overridable = EXCLUDED.overridable;

COMMIT;

-- ═══ !!! NEEDS-LEGAL — READ BEFORE APPROVING !!! ═══
--
-- This rulebook is USEFUL as it stands (its phrase rules rest on a verbatim, current obligation) but
-- it is INCOMPLETE in three specific ways. Approving it turns on the compliance gate for the
-- mainland client, which is better than today's state — every submit currently fails outright — but
-- approve it knowing exactly what it does and does not check.
--
-- (1) NO MANDATED DISCLOSURE WORDING WAS FOUND.
--     The DFSA prescribes two exact strings for regulatory-status disclosure (GEN 6.4.2(3)); no
--     CMA equivalent surfaced in the sources read. It may exist in a chapter of the Regulations
--     Manual that could not be retrieved (see (3)). So this rulebook enforces NO required
--     disclaimer at all, and a mainland piece will never be told it is missing one.
--     DO NOT fill this gap by copying the DIFC wording — DIFC is a separate jurisdiction and its
--     disclosure names a different regulator.
--     TO RESOLVE: read the Manual's conduct/promotion chapters for a prescribed disclosure and add
--     `required_disclaimer` rows with `severity='fail'`, `overridable=false`.
--
-- (2) THE PRE-APPROVAL QUESTION IS OPEN, AND IT IS AN OPERATIONS QUESTION, NOT A CONTENT ONE.
--     The 2018 technical-services fee schedule contained a "Fee for approval for a licensed company
--     to launch promotional advertising campaigns for its services" — implying such campaigns
--     required the regulator's approval. Chairman's Resolution No. (18/Chairman) of 2026, Article
--     (3), **REPEALS that fee** (approved 09/06/2026).
--     Repealing a FEE does not tell us whether the APPROVAL REQUIREMENT survives: the approval may
--     now be free, or the requirement may have been removed elsewhere. Both readings fit the text
--     and this drafting will not guess between them.
--     WHY IT MATTERS: if pre-approval is still required, no content checker can substitute for it —
--     a piece could pass every rule here and still be unlawful to publish without CMA sign-off.
--     TO RESOLVE: confirm with the CMA whether promotional advertising by a licensed company still
--     requires prior approval. If it does, that is a workflow gate for this client, not a rule.
--
-- (3) THE MANUAL WAS NOT READ END TO END.
--     Chapter 5's general-obligations article was read verbatim from the regulator's PDF. The
--     Manual's other sections are published through a JavaScript-rendered listing that this drafting
--     could not enumerate, so a dedicated promotion/marketing chapter may exist and be unread.
--     TO RESOLVE: obtain the complete Regulations Manual as amended by Chairman Decisions
--     (11/Chairman) and (13/Chairman) of 2026, and re-verify every rule above against it.
--
-- ═══ APPROVAL (the operator action) ═══
--
--   UPDATE public.compliance_rulesets
--      SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--    WHERE id = 'e440ca01-0000-4000-a000-000000000001';
--
-- THEN remap the mainland client — see PREPARED_20260824_remap_freetext_jurisdictions.sql, whose
-- target is 'AE-CMA'. Its census query must return zero rows afterwards.
