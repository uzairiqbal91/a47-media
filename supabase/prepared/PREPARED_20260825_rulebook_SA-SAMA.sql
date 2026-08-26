-- ENG-404 U5 — A47 baseline rulebook: SAUDI ARABIA — Saudi Central Bank (SA-SAMA).
--
-- PENDING PROD APPLICATION, AND PENDING ANDRE'S APPROVAL (KD10, KD15, KD24).
--
-- APPLIED IS NOT APPROVED. Every row lands `is_approved = false`.
--
-- REQUIRES: 20260824_02_compliance_ruleset_release_state.sql (applied to prod 2026-08-24).
--
-- ═══ SAUDI ARABIA'S OTHER REGULATOR ═══
--
-- The Saudi Central Bank (still abbreviated SAMA) supervises banking, insurance and finance
-- companies. The Capital Market Authority (`SA-CMA`) supervises the capital market. Both are federal
-- and there are no free zones between them — but they are separate regimes with separate advertising
-- rules, and a bank promoting a savings account answers here while the same group's brokerage
-- promoting a security answers to `SA-CMA`.
--
-- Note SAMA prohibits what the CMA requires. Under [ADV] Art. 5.3 a financial institution may not use
-- SAMA's name or logo in its advertisements, while [ADV] Art. 3.9 requires it to state that it is
-- subject to SAMA's supervision — and CMIR Annex 5.1 §5 requires a capital market institution to say
-- it is authorised by the CMA. Selecting the wrong rulebook for a Saudi client therefore does not
-- merely check the wrong rules; it can inject a line the correct regulator forbids.
--
-- ═══ SOURCES ═══
--
--   [ADV] Rules for Advertising Products and Services Provided by Financial Institutions.
--         Issued by SAMA under Circular No. 44064343, dated 13/8/1444H (5/3/2023G). Effective from
--         approval, with a 60-day grace period for institutions to develop their policies.
--         Read from SAMA's own rulebook site.
--         https://rulebook.sama.gov.sa/en/rules-advertising-products-and-services-provided-financial-institutions
--
--   ⚠ RETRIEVAL CAVEAT, AND IT IS WEAKER THAN THE OTHER RULEBOOKS IN THIS SET. The clauses below were
--     extracted from SAMA's HTML rulebook through a summarising fetch, NOT read end to end from the
--     source PDF the way [ADV] for Malaysia and [CMIR] for the Saudi CMA were. The article numbers and
--     quoted fragments are as returned by that extraction. Before this rulebook is approved, someone
--     should open the rules and confirm each citation against the text. See NEEDS-LEGAL (1).
--
-- ═══ SCOPE ═══
--
-- [ADV] governs advertising of products and services by SAMA-supervised financial institutions.
-- The rules below are the machine-checkable subset; Art. 1's governing duty — avoid "tempting,
-- misleading or inaccurate methods" and do not "exaggerate the advantages" — is not reducible to a
-- phrase list.

BEGIN;

UPDATE public.compliance_rulesets
   SET is_current = false
 WHERE jurisdiction = 'SA-SAMA'
   AND client_workspace_id IS NULL
   AND is_current
   AND id <> 'e44005a0-0000-4000-a000-000000000001';

INSERT INTO public.compliance_rulesets
  (id, client_workspace_id, jurisdiction, version, label, is_current,
   is_approved, country_code, regulator_code, regulator_name)
VALUES (
  'e44005a0-0000-4000-a000-000000000001', NULL, 'SA-SAMA', 1,
  'A47 baseline — Saudi Arabia, Saudi Central Bank (Advertising Rules, Circular 44064343, 2023) — SOURCE NOT READ IN FULL',
  true,
  false,
  'SA', 'SAMA', 'Saudi Central Bank'
)
ON CONFLICT (id) DO UPDATE
  SET is_current = true, label = EXCLUDED.label,
      country_code = EXCLUDED.country_code, regulator_code = EXCLUDED.regulator_code,
      regulator_name = EXCLUDED.regulator_name;

-- ═══ REQUIRED DISCLAIMER ═══

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, disclaimer_text, severity, overridable)
VALUES
  -- Art. 3.9: the advertisement "must state that the financial institution is subject to SAMA's
  -- supervision and control".
  --
  -- ⚠ Note what this is NOT: it is a statement of the institution's SUPERVISED STATUS, and Art. 5.3
  -- separately forbids using SAMA's name or logo in advertisements. The line below is deliberately
  -- worded as a status statement and uses the regulator's name in text only. A designer who turns it
  -- into a SAMA logo lockup would satisfy this rule and breach the other one.
  -- Source: [ADV] Art. 3.9, read with Art. 5.3. GROUNDED as to substance; WORDING IS OURS.
  ('e44005a0-0000-4000-a000-000000000002', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'required_disclaimer',
   'This financial institution is subject to the supervision and control of the Saudi Central Bank.',
   'warn', true)
ON CONFLICT (id) DO UPDATE
  SET disclaimer_text = EXCLUDED.disclaimer_text, severity = EXCLUDED.severity,
      overridable = EXCLUDED.overridable;

-- ═══ PROHIBITED PHRASES ═══

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  -- Art. 5.3 prohibits a financial institution from using "the name and/or logo of SAMA in its
  -- advertisements". This is a NAMED prohibition rather than an inference from a misleading-conduct
  -- standard, which makes it the best-grounded rule in this file — and it is broader than the
  -- endorsement rules in the other rulebooks: it bars the NAME, not merely a claim of approval.
  --
  -- ⚠ These patterns therefore deliberately include the plain regulator name. Expect false alarms on
  -- legitimate editorial mentions ("SAMA raised the benchmark rate"), which is precisely why this is
  -- 'warn' and overridable: for a news-style client the rule needs a human every time, and for a
  -- promotional piece it is close to decisive.
  -- Source: [ADV] Art. 5.3. GROUNDED.
  ('e44005a0-0000-4000-a000-000000000010', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'approved by SAMA', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000011', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'endorsed by SAMA', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000012', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'SAMA approved', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000013', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'licensed by the Saudi Central Bank', 'warn', true),

  -- Art. 5.1: a financial institution shall not "provide an offer, statement or claim that is false
  -- or expressed in a way that would directly or indirectly lead to deceiving or misleading the
  -- consumer". Art. 1 adds that institutions must "avoid using tempting, misleading or inaccurate
  -- methods, and not exaggerate the advantages". A promise of a specific outcome is the plainest
  -- exaggerated advantage.
  -- Source: [ADV] Art. 5.1, Art. 1. GROUNDED.
  ('e44005a0-0000-4000-a000-000000000014', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'guaranteed return', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000015', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'guaranteed profit', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000016', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'assured returns', 'warn', true),

  -- Denying risk outright is a claim "expressed in a way that would directly or indirectly lead to
  -- deceiving or misleading the consumer" on its face.
  -- Source: [ADV] Art. 5.1. GROUNDED.
  ('e44005a0-0000-4000-a000-000000000017', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'risk-free', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000018', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'no risk', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000019', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'zero risk', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000020', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'cannot lose', 'warn', true),

  -- Art. 3.5 requires "all related fees and commissions for using a product or service, including
  -- VAT" to be disclosed, and Art. 1 requires all terms and numbers to be clear. A cost-free claim
  -- sits directly against a rule whose whole subject is the disclosure of cost.
  -- Source: [ADV] Art. 3.5, Art. 1. GROUNDED, conditional — a genuinely free service may be described
  -- as free, provided the fee disclosure is present.
  ('e44005a0-0000-4000-a000-000000000021', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'no fees', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000022', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'completely free', 'warn', true),
  ('e44005a0-0000-4000-a000-000000000023', 'e44005a0-0000-4000-a000-000000000001', 'SA-SAMA', NULL, NULL,
   'prohibited_phrase', 'no hidden charges', 'warn', true)
ON CONFLICT (id) DO UPDATE
  SET pattern = EXCLUDED.pattern, severity = EXCLUDED.severity, overridable = EXCLUDED.overridable;

COMMIT;

-- ═══ !!! NEEDS-LEGAL — READ BEFORE APPROVING !!! ═══
--
-- (1) THE SOURCE WAS NOT READ END TO END. THIS IS THE WEAKEST RULEBOOK IN THE SET.
--     Every other rulebook here was extracted from the regulator's own PDF and read clause by clause.
--     This one was assembled from a summarising fetch of SAMA's HTML rulebook, so the article numbers
--     (1, 3.5, 3.9, 5.1, 5.3, 6) and the quoted fragments are second-hand. They are internally
--     consistent and match how SAMA's rules are structured, but NOT ONE OF THEM HAS BEEN READ IN
--     SOURCE by this drafting. The ruleset label carries "SOURCE NOT READ IN FULL" so the provenance
--     travels with the row rather than living only in this comment.
--     TO RESOLVE: before approval, open
--     https://rulebook.sama.gov.sa/sites/default/files/en_net_file_store/SAMA_EN_1715_VER1.pdf
--     and verify each citation. If an article number is wrong, the rule may still be right — re-cite
--     it rather than deleting it.
--
-- (2) ARABIC GOVERNS, AND THE RULES MAY REQUIRE ARABIC ADVERTISEMENTS.
--     SAMA's rules are issued in Arabic. Beyond translation risk, SAMA has language requirements for
--     consumer-facing material in other instruments, and nothing was checked here about whether an
--     English-only advertisement is permitted at all. For a Saudi retail-banking client that is a
--     threshold question this rulebook does not answer.
--     TO RESOLVE: confirm whether SAMA requires Arabic advertising for this client's products, and
--     whether English-only content is permitted at all.
--
-- (3) THE ART. 5.3 PATTERNS WILL FIRE ON ORDINARY NEWS SENTENCES.
--     A prohibition on using the regulator's NAME is unusual and, expressed as a phrase list, it
--     collides with normal financial journalism. If a SAMA-supervised client publishes news as well as
--     promotion, expect these four rules to need an override often — and consider whether the
--     workspace should carry a narrower firm-level override rather than an operator clearing the same
--     alarm weekly.
--     TO RESOLVE: if the client publishes news, narrow these four to promotional formats or replace
--     them with a judged check for claimed endorsement.
--
-- (4) CONSENT AND CHANNEL RULES ARE OUT OF SCOPE.
--     SAMA requires a customer's written or electronic consent to receive advertisements, and an easy
--     permanent opt-out. That is a distribution and consent obligation with no content component, and
--     nothing here touches it.
--     TO RESOLVE: treat consent and opt-out as a CRM obligation on the client's side; it is out of
--     scope for any content rulebook.
--
-- (5) NO FORECAST, PAST-PERFORMANCE OR COMPARISON RULE WAS FOUND.
--     Unlike [CMIR] Annex 5.1 §9 and §3, no past-performance warning or price-forecast prohibition
--     surfaced for SAMA. That may be because none exists (SAMA's perimeter is banking and insurance
--     rather than securities) or because the extraction missed it. This rulebook enforces NEITHER, and
--     a SAMA-supervised client publishing investment performance figures is unchecked on that point.
--     TO RESOLVE: when the source is read in full (note 1), settle whether SAMA has a past-performance
--     or forecast rule; if it does not, say so here explicitly so the absence stops looking like a gap.
--
-- ═══ APPROVAL (the operator action) ═══
--
--   UPDATE public.compliance_rulesets
--      SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--    WHERE id = 'e44005a0-0000-4000-a000-000000000001';
