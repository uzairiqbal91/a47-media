-- ENG-404 U5 — A47 baseline rulebook: UAE / DIFC — Dubai Financial Services Authority (AE-DFSA).
--
-- APPLIED TO PROD 2026-08-24. APPROVED BY ANDRE TEOW 2026-08-24 (KD10, KD15) — DFSA is LIVE in the
-- jurisdiction dropdown, and a DIFC client can now be configured against it.
--
-- The approval is recorded on the row (`is_approved`, `approved_at`, `approved_by`), not merely in
-- this comment. To pull the regime back out of the dropdown, set `is_approved = false`; nothing else
-- changes and no client's stored jurisdiction is touched.
--
-- Graduated from supabase/prepared/ on the day it was applied; the replay tooling must apply it too,
-- or the test schemas silently diverge from prod.

--
-- REQUIRES: PREPARED_20260824_compliance_ruleset_release_state.sql applied first (this file sets
-- country_code / regulator_code / regulator_name / is_approved).
--
-- ═══ WHAT THIS REPLACES ═══
--
-- The existing `AE-DFSA` baseline (seeded 2026-06-19, ruleset d5a7c100-…-0001) is explicitly
-- labelled "PENDING LEGAL VALIDATION"; its four prohibited phrases were placeholders "to exercise
-- the engine" and its disclaimer text literally reads "[PENDING DFSA-VALIDATED WORDING]". This file
-- supersedes it with rules drawn from the DFSA Rulebook itself, and marks the old version
-- `is_current = false` in the same transaction (the partial unique index permits exactly one current
-- baseline per jurisdiction, so the flip and the insert cannot be separated).
--
-- ═══ SOURCES (every rule below cites one; see supabase/prepared/compliance-rulebooks.md) ═══
--
--   [COB 3.2]  DFSA Rulebook, Conduct of Business Module, section 3.2 "Communication of information
--              and marketing material". Read from COB/VER22/07-13 (full text) and re-verified
--              against the current module (COB VER48/03-25) rule-by-rule on 2026-08-24; the only
--              substantive change to the rules used here is that 3.2.4(1)(c) now also names Market
--              Counterparties. https://dfsaen.thomsonreuters.com/rulebook/cob-32-communication-information-and-marketing-material
--   [GEN 6.4]  DFSA Rulebook, General Module, section 6.4 "Disclosure of regulatory status",
--              GEN/VER66/01-25. https://dfsaen.thomsonreuters.com/sites/default/files/net_file_store/DFSA1547_1843_VER660125.pdf
--
-- ═══ SCOPE OF WHAT A CONTENT CHECKER CAN ENFORCE ═══
--
-- These rules are the machine-checkable SUBSET of the two sections above: phrases that contradict a
-- rule on their face, and disclosures the rule requires to be present. "Clear, fair and not
-- misleading" (COB 3.2.1) is the governing duty and is NOT reducible to a phrase list — the phrase
-- rules below are evidence of a breach of it, never a definition of compliance. Nothing here makes a
-- piece compliant; it makes specific, named failures visible.

BEGIN;

-- ─── Supersede the placeholder baseline ───
UPDATE public.compliance_rulesets
   SET is_current = false
 WHERE jurisdiction = 'AE-DFSA'
   AND client_workspace_id IS NULL
   AND is_current
   AND id <> 'e4404dfa-0000-4000-a000-000000000001';

INSERT INTO public.compliance_rulesets
  (id, client_workspace_id, jurisdiction, version, label, is_current,
   is_approved, country_code, regulator_code, regulator_name)
VALUES (
  'e4404dfa-0000-4000-a000-000000000001', NULL, 'AE-DFSA', 2,
  'A47 baseline — UAE/DIFC, Dubai Financial Services Authority (DFSA COB 3.2 + GEN 6.4)',
  true,
  false,                                  -- release state: NOT approved. Andre approves separately.
  'AE', 'DFSA', 'Dubai Financial Services Authority'
)
ON CONFLICT (id) DO UPDATE
  SET is_current = true, version = EXCLUDED.version, label = EXCLUDED.label,
      country_code = EXCLUDED.country_code, regulator_code = EXCLUDED.regulator_code,
      regulator_name = EXCLUDED.regulator_name;

-- ═══ REQUIRED DISCLAIMERS ═══
--
-- `overridable = false` on both: a firm may EXTEND a required disclosure but never drop or shorten
-- one the regulator mandates. `severity = 'fail'` because absence is a rule breach, not a matter of
-- taste.

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, disclaimer_text, severity, overridable)
VALUES
  -- GEN 6.4.2(3): the disclosure is prescribed VERBATIM as one of two exact strings. Written here as
  -- the longer form; GEN 6.4.2(3)(b) permits "Regulated by the DFSA" instead, so a firm override
  -- substituting that exact alternative is legitimate — but it is still not "overridable" in the
  -- sense this column means (dropping it), hence false.
  -- Source: [GEN 6.4] 6.4.2(1)-(3). WORDING IS THE REGULATOR'S — 6.4.2(3) prescribes it verbatim,
  -- which is what licenses 'fail' + non-overridable here. "written promotional materials" and "websites" are named in
  -- 6.4.2(2) as key business documents, which is what makes this bite on marketing content.
  ('e4404dfa-0000-4000-a000-000000000002', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'required_disclaimer',
   'Regulated by the Dubai Financial Services Authority',
   'fail', false),

  -- COB 3.2.6(c): a PROMINENT warning, required whenever the piece touches past performance or a
  -- forecast built on it, for Retail Clients. The rule prescribes the substance, not a verbatim
  -- string; the wording below is the rule's own phrasing quoted directly from COB 3.2.6(c).
  -- Source: [COB 3.2] 3.2.6(c). WORDING IS THE REGULATOR'S — quoted from the clause itself.
  ('e4404dfa-0000-4000-a000-000000000003', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'required_disclaimer',
   'Past performance is not necessarily a reliable indicator of future results.',
   'fail', false)
ON CONFLICT (id) DO UPDATE
  SET disclaimer_text = EXCLUDED.disclaimer_text, severity = EXCLUDED.severity,
      overridable = EXCLUDED.overridable;

-- ═══ PROHIBITED PHRASES ═══
--
-- Every one of these is a phrase that, on its face, asserts something COB 3.2.1's "clear, fair and
-- not misleading" duty or COB 3.2.6's past-performance rule does not permit in marketing material.
-- `severity = 'warn'` and `overridable = true`: these are ADVISORY. A phrase can appear legitimately
-- inside a quotation, a warning ("we never promise guaranteed returns"), or a product name, so a
-- match is a prompt for a human to look — never an automatic refusal. A firm may raise any of them
-- to 'fail' for itself; it may not lower one.

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  -- A promise of a specific outcome is the clearest case of a communication that is not fair and not
  -- balanced, and it also collides directly with the past-performance rule when it is built on
  -- historic returns. Source: [COB 3.2] 3.2.1, 3.2.6(a).
  ('e4404dfa-0000-4000-a000-000000000010', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'guaranteed return', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000011', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'guaranteed profit', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000012', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'guaranteed income', 'warn', true),

  -- Denying risk outright cannot present "a fair and balanced view". Source: [COB 3.2] 3.2.1, 3.2.6(a).
  ('e4404dfa-0000-4000-a000-000000000013', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'risk-free', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000014', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'no risk', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000015', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'zero risk', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000016', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'cannot lose', 'warn', true),

  -- Presenting past performance AS a forecast is exactly what 3.2.6 exists to stop; these phrases
  -- assert the equivalence the required warning must contradict. Source: [COB 3.2] 3.2.6(c).
  ('e4404dfa-0000-4000-a000-000000000017', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'past performance guarantees', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000018', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'will continue to deliver', 'warn', true),

  -- Misrepresenting regulatory status — including implying the regulator endorses the firm or its
  -- product — is prohibited expressly and BY IMPLICATION. "Approved by the DFSA" is the canonical
  -- form of the implication. Source: [GEN 6.4] 6.4.1.
  ('e4404dfa-0000-4000-a000-000000000019', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'approved by the DFSA', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000020', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'endorsed by the DFSA', 'warn', true),
  ('e4404dfa-0000-4000-a000-000000000021', 'e4404dfa-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
   'prohibited_phrase', 'DFSA approved', 'warn', true)
ON CONFLICT (id) DO UPDATE
  SET pattern = EXCLUDED.pattern, severity = EXCLUDED.severity, overridable = EXCLUDED.overridable;

COMMIT;

-- ═══ NOT ENCODED HERE, AND WHY ═══
--
-- Three COB 3.2.4(1) requirements are structural rather than textual, and this engine checks text:
--
--   (a) the firm's NAME must appear — the checker cannot know a given workspace's licensed entity
--       name, so this belongs to a per-workspace override, not the A47 baseline.
--   (c) a Professional-Clients-only statement, when the material is so intended — the checker cannot
--       know the intended audience of a piece.
--   COB 3.2.6(b) — identifying the SOURCE of past-performance data. A presence check for a citation
--       is plausible future work; a phrase list cannot do it.
--
-- These are listed so a reader of this file knows they were considered and left out deliberately,
-- rather than missed. They remain the firm's obligation regardless of what this rulebook checks.
--
-- ═══ APPROVAL (the operator action — only after reading the rules above) ═══
--
--   UPDATE public.compliance_rulesets
--      SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--    WHERE id = 'e4404dfa-0000-4000-a000-000000000001';
--
-- To pull it back out of the dropdown: set is_approved = false. Nothing else changes.
