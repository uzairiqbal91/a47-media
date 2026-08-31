-- ENG-404 U5 — A47 baseline rulebook: UAE / ADGM — Financial Services Regulatory Authority (AE-FSRA).
--
-- PENDING PROD APPLICATION AND PENDING ANDRE'S APPROVAL (KD10, KD15).
-- Lands `is_approved = false`; approving it is a separate, deliberate action at the foot of this file.
--
-- REQUIRES: PREPARED_20260824_compliance_ruleset_release_state.sql applied first.
--
-- ═══ SOURCES ═══
--
--   [COBS 3.2] ADGM FSRA Conduct of Business Rulebook, section 3.2 "Communication of Information and
--              Marketing Material". Full text read from COBS VER08.240220.
--              https://en.adgm.thomsonreuters.com/sites/default/files/net_file_store/COBS_VER08.240220.pdf
--              Current module at time of drafting: COBS VER20.311025.
--              ⚠ THE READ VERSION IS NOT THE CURRENT ONE — see NEEDS-LEGAL note (2) below.
--   [GEN 4.4]  ADGM FSRA General Rulebook, section 4.4 "Disclosure of regulatory status".
--              https://assets.adgm.com/download/assets/Appendix+5+Proposed+amendments+to+GEN.pdf/1704f700a0bf11ef8a3c2ac294876140
--              ⚠ PARTIAL — see NEEDS-LEGAL note (1) below.
--
-- ═══ WHY THIS IS NOT SIMPLY A COPY OF THE DFSA RULEBOOK ═══
--
-- ADGM COBS 3.2 and DIFC COB 3.2 are near-identical in structure, and it is tempting to clone one
-- from the other. They are NOT the same rule, and KD11 exists because of exactly this: a DIFC client
-- and an ADGM client answer to different rulebooks. One concrete difference is already visible —
-- ADGM COBS 3.2.6(c) additionally requires "comparable data for each year and at least 5 years' data
-- where available", which DIFC COB 3.2.6 does not. Each rulebook is drafted from its own source.

BEGIN;

UPDATE public.compliance_rulesets
   SET is_current = false
 WHERE jurisdiction = 'AE-FSRA'
   AND client_workspace_id IS NULL
   AND is_current
   AND id <> 'e4404f5a-0000-4000-a000-000000000001';

INSERT INTO public.compliance_rulesets
  (id, client_workspace_id, jurisdiction, version, label, is_current,
   is_approved, country_code, regulator_code, regulator_name)
VALUES (
  'e4404f5a-0000-4000-a000-000000000001', NULL, 'AE-FSRA', 1,
  'A47 baseline — UAE/ADGM, Financial Services Regulatory Authority (COBS 3.2) — PARTIAL, see NEEDS-LEGAL',
  true,
  false,
  'AE', 'FSRA', 'Financial Services Regulatory Authority (ADGM)'
)
ON CONFLICT (id) DO UPDATE
  SET is_current = true, label = EXCLUDED.label,
      country_code = EXCLUDED.country_code, regulator_code = EXCLUDED.regulator_code,
      regulator_name = EXCLUDED.regulator_name;

-- ═══ REQUIRED DISCLAIMERS ═══

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, disclaimer_text, severity, overridable)
VALUES
  -- COBS 3.2.6(d): a prominent past-performance warning, in the rule's own words.
  -- Source: [COBS 3.2] 3.2.6(d). GROUNDED. WORDING IS THE REGULATOR'S — quoted from the clause,
  -- which is what licenses 'fail' + non-overridable here.
  ('e4404f5a-0000-4000-a000-000000000003', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'required_disclaimer',
   'Past performance is not necessarily a reliable indicator of future results.',
   'fail', false)
ON CONFLICT (id) DO UPDATE
  SET disclaimer_text = EXCLUDED.disclaimer_text, severity = EXCLUDED.severity,
      overridable = EXCLUDED.overridable;

-- ═══ PROHIBITED PHRASES ═══
--
-- Advisory ('warn', overridable) for the same reason as the DFSA rulebook: a match is a prompt for a
-- human to look, not an automatic refusal — the phrase can appear inside a quotation or a warning.

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  -- COBS 3.2.1 requires every communication to be "clear, fair and not misleading"; COBS 3.2.6(a)
  -- requires a "fair, balanced and up-to-date view". A promise of outcome is neither.
  -- Source: [COBS 3.2] 3.2.1, 3.2.6(a). GROUNDED.
  ('e4404f5a-0000-4000-a000-000000000010', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'guaranteed return', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000011', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'guaranteed profit', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000012', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'guaranteed income', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000013', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'risk-free', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000014', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'no risk', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000015', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'zero risk', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000016', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'cannot lose', 'warn', true),

  -- Source: [COBS 3.2] 3.2.6(d). GROUNDED.
  ('e4404f5a-0000-4000-a000-000000000017', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'past performance guarantees', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000018', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'will continue to deliver', 'warn', true),

  -- GEN 4.4 opens: "Neither an Authorised Person nor a Recognised Body must misrepresent its status
  -- expressly or by implication." Claiming the regulator approved or endorsed the product is the
  -- canonical implication. Source: [GEN 4.4] opening sentence. GROUNDED.
  ('e4404f5a-0000-4000-a000-000000000019', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'approved by the FSRA', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000020', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'endorsed by the FSRA', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000021', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'FSRA approved', 'warn', true),
  ('e4404f5a-0000-4000-a000-000000000022', 'e4404f5a-0000-4000-a000-000000000001', 'AE-FSRA', NULL, NULL,
   'prohibited_phrase', 'approved by ADGM', 'warn', true)
ON CONFLICT (id) DO UPDATE
  SET pattern = EXCLUDED.pattern, severity = EXCLUDED.severity, overridable = EXCLUDED.overridable;

COMMIT;

-- ═══ !!! NEEDS-LEGAL — THIS RULEBOOK IS NOT APPROVABLE AS IT STANDS !!! ═══
--
-- (1) THE REGULATORY-STATUS DISCLOSURE IS MISSING.
--     COBS 3.2.4(a)(ii) requires marketing material to state "the Authorised Person's regulatory
--     status", and GEN 4.4(1) requires every key business document to carry "one of the disclosures
--     under this Rule". The accessible copy of GEN 4.4 elides the list of permitted disclosure
--     strings with "…", so the EXACT wording FSRA prescribes could not be read. DIFC's equivalent
--     (GEN 6.4.2(3)) prescribes two exact strings, so ADGM's almost certainly does too — but
--     "almost certainly" is not a source, and a mandated disclosure written from inference would be
--     wrong wording presented to a real regulator's licensee as correct.
--
--     TO RESOLVE: read ADGM GEN 4.4 in the current General Rulebook (VER12.311025 or later) and add
--     a `required_disclaimer` row with the verbatim permitted string, `severity='fail'`,
--     `overridable=false`, mirroring rule …0002 in the AE-DFSA rulebook.
--
-- (2) THE SOURCE READ IS NOT THE CURRENT VERSION.
--     COBS 3.2 was read in full from VER08.240220 (Feb 2020); the current module is VER20.311025.
--     The newer versions were behind an access control this drafting could not pass. The DFSA
--     equivalent was re-verified rule-by-rule against its current version and had changed only
--     cosmetically, which is a reason to expect stability here — not evidence of it.
--
--     TO RESOLVE: re-read COBS 3.2.1, 3.2.4 and 3.2.6 in the current module and confirm each rule
--     above still cites live text.
--
-- Until BOTH are resolved, do not approve. An unapproved rulebook is invisible to the dropdown, so
-- leaving it here is safe: no client can be pointed at it.
--
-- ═══ APPROVAL (only after (1) and (2) are resolved, and after reading the rules) ═══
--
--   UPDATE public.compliance_rulesets
--      SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--    WHERE id = 'e4404f5a-0000-4000-a000-000000000001';
