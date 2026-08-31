-- ENG-404 U5 — A47 baseline rulebook: MALAYSIA — Bank Negara Malaysia (MY-BNM).
--
-- APPLIED TO PROD 2026-08-25, AND **APPROVED BY ANDRE TEOW** (`pengu`,
-- 3fdec07a-342e-4511-9313-e7c268d7ec7c) the same day, immediately after MY-SC.
--
-- Landed: 1 ruleset, 1 required disclaimer, 16 prohibited phrases (17 rules).
--
-- The INSERT below still writes `is_approved = false`, deliberately: a replay must never silently
-- re-approve a regime. Approval is the separate UPDATE at the foot, already run, and the ON CONFLICT
-- clause does not touch the column.
--
-- ⚠ APPROVING THIS MADE THE MALAYSIA-PICKS-TWO RISK REAL, which was flagged before approval and is
-- now live: the dropdown offers "Securities Commission Malaysia" and "Bank Negara Malaysia" as two
-- MY entries, and NOTHING VALIDATES THAT THE OPERATOR PICKED THE RIGHT ONE FOR THE PIECE. The
-- regulator names are the only thing distinguishing them. A wrong pick scans cleanly against rules
-- that do not apply, which reads as reassurance rather than as a miss.
--
-- ⚠ DATE NOTE: `approved_at` records 2026-08-24 because the database stamps UTC while this header
-- uses Andre's local date. Same moment, not a discrepancy.
--
-- REQUIRES: 20260824_02_compliance_ruleset_release_state.sql (applied to prod 2026-08-24).
--
-- ═══ MALAYSIA HAS TWO FINANCIAL REGULATORS, AND THIS IS THE OTHER ONE ═══
--
-- Bank Negara Malaysia (BNM) is the central bank and regulates banking, insurance/takaful and
-- consumer credit conduct. The Securities Commission (`MY-SC`) regulates the capital market. They
-- are not tiers of one regime and neither defers to the other: a bank promoting a deposit product
-- answers to BNM, the same bank's asset-management arm promoting a unit trust answers to the SC, and
-- a client doing both needs both rulebooks selected on different pieces.
--
-- Choosing MY-BNM for capital-market content, or MY-SC for deposit content, produces a scan that
-- passes cleanly against rules that do not apply. That is worse than no scan, because it reports
-- reassurance.
--
-- ═══ SOURCES ═══
--
--   [PTD] Policy Document: Product Transparency and Disclosure, BNM/RH/PD 028-136.
--         Issued 2 December 2024. Read in full from the regulator's own PDF.
--         https://www.bnm.gov.my/documents/20124/938039/pd_product_transparency_and_disclosure_dec2024.pdf
--         Paragraph 13 ("Disclosure for advertisements") is the operative chapter and is the source
--         of every rule below.
--
--   ⚠ "S" VERSUS "G" IN THIS DOCUMENT. BNM marks each paragraph: **S = Standard**, which a financial
--     service provider MUST comply with, and **G = Guidance**, which is explanatory. Every rule below
--     rests on an S paragraph except where noted; 13.2.5 is G and is used only to interpret 13.2.4's
--     "misleading". Anyone revising this file must preserve that distinction — treating a G as an S
--     would enforce something BNM did not impose.
--
-- ═══ SCOPE ═══
--
-- [PTD] 13.1 binds "all advertisements and promotion of its financial products, including
-- advertisements via digital channels". Client content promoting a BNM-regulated product is inside
-- that. The rules below are the machine-checkable subset of 13.2 and 13.3; the governing standards —
-- 13.2.4 (not misleading), 13.3.4 (balanced view of risks) — are not reducible to a phrase list.

BEGIN;

UPDATE public.compliance_rulesets
   SET is_current = false
 WHERE jurisdiction = 'MY-BNM'
   AND client_workspace_id IS NULL
   AND is_current
   AND id <> 'e44004b1-0000-4000-a000-000000000001';

INSERT INTO public.compliance_rulesets
  (id, client_workspace_id, jurisdiction, version, label, is_current,
   is_approved, country_code, regulator_code, regulator_name)
VALUES (
  'e44004b1-0000-4000-a000-000000000001', NULL, 'MY-BNM', 1,
  'A47 baseline — Malaysia, Bank Negara Malaysia (PTD, BNM/RH/PD 028-136, issued 2 Dec 2024)',
  true,
  false,
  'MY', 'BNM', 'Bank Negara Malaysia'
)
ON CONFLICT (id) DO UPDATE
  SET is_current = true, label = EXCLUDED.label,
      country_code = EXCLUDED.country_code, regulator_code = EXCLUDED.regulator_code,
      regulator_name = EXCLUDED.regulator_name;

-- ═══ REQUIRED DISCLAIMER ═══
--
-- ⚠ The injected text is OURS, not BNM's. 13.3.3 prescribes that a projected return be "accompanied
-- by unambiguous statements indicating that the information is predictive in nature and may be
-- affected by the underlying assumptions" — it describes what the statement must convey and leaves
-- the words to the FSP. The string below is our attempt at those words. 'warn', not 'fail', for that
-- reason. See NEEDS-LEGAL (1).

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, disclaimer_text, severity, overridable)
VALUES
  -- 13.3.3 (S): "A FSP must ensure that the benefits of a financial product shall not be exaggerated
  -- and any benefit, such as projected future returns, is accompanied by unambiguous statements
  -- indicating that the information is predictive in nature and may be affected by the underlying
  -- assumptions."
  -- Source: [PTD] 13.3.3. GROUNDED as to substance; WORDING IS OURS.
  ('e44004b1-0000-4000-a000-000000000002', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'required_disclaimer',
   'Any projected returns shown are predictive in nature and may be affected by the underlying assumptions.',
   'warn', true)
ON CONFLICT (id) DO UPDATE
  SET disclaimer_text = EXCLUDED.disclaimer_text, severity = EXCLUDED.severity,
      overridable = EXCLUDED.overridable;

-- ═══ PROHIBITED PHRASES ═══

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  -- 13.2.6 (S) is the most literal rule BNM gives and the only one here that names a WORD: "A FSP
  -- shall not describe a financial product as 'free' or 'at no cost' in an advertisement if any
  -- charge or condition may be imposed during the term of the contract." 13.2.7 (S) applies the same
  -- to a promotional gift.
  --
  -- CONDITIONAL. "Free" is lawful when nothing is charged and no condition attaches — which is why
  -- this is 'warn'. The check a human must make is whether a charge or condition exists, and no
  -- scanner can see the contract.
  -- Source: [PTD] 13.2.6, 13.2.7. GROUNDED, conditional.
  ('e44004b1-0000-4000-a000-000000000010', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'at no cost', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000011', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'completely free', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000012', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'free of charge', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000013', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'no hidden fees', 'warn', true),

  -- 13.3.3 (S): benefits "shall not be exaggerated". A promise of a specific outcome is the plainest
  -- exaggeration of a benefit, and under 13.2.4 (S) an advertisement must not be misleading — 13.2.5
  -- (G) reads that as including "a false statement of fact" or one that "create[s] a false
  -- impression".
  -- Source: [PTD] 13.3.3, 13.2.4, interpreted by 13.2.5 (G). GROUNDED.
  ('e44004b1-0000-4000-a000-000000000014', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'guaranteed return', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000015', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'guaranteed profit', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000016', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'assured returns', 'warn', true),

  -- 13.3.4 (S): an advertisement must not "focus only on the benefits without providing a balanced
  -- view of the risks", and risks must not be "disguised or understated". Denying risk outright is
  -- the limiting case of understating it.
  -- Source: [PTD] 13.3.4. GROUNDED.
  ('e44004b1-0000-4000-a000-000000000017', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'risk-free', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000018', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'no risk', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000019', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'zero risk', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000020', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'cannot lose', 'warn', true),

  -- 13.3.5 (S): "A FSP shall not claim in an advertisement its intention to offer a financial product
  -- at a promotional price, when in fact, the FSP does not intend to offer the financial product at
  -- that advertised price." Urgency language is where that claim usually lives, and 13.3.6 (S)
  -- requires the duration and key terms of any promotion to be disclosed.
  -- Source: [PTD] 13.3.5, 13.3.6. GROUNDED, conditional — a real limited offer is lawful and must
  -- simply carry its period and terms.
  ('e44004b1-0000-4000-a000-000000000021', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'limited time only', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000022', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'while stocks last', 'warn', true),

  -- 13.2.4 (S) again, on regulatory status. BNM's own rule 13.2.1 (S) requires the FSP's NAME on the
  -- advertisement; it does not authorise claiming BNM's endorsement, and a claim that the central
  -- bank recommends a product "create[s] a false impression" under 13.2.5 (G).
  -- Source: [PTD] 13.2.4 with 13.2.5 (G). GROUNDED — but note this is inferred from the general
  -- misleading standard, NOT from a named prohibition like SAMA's. See NEEDS-LEGAL (2).
  ('e44004b1-0000-4000-a000-000000000023', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'approved by Bank Negara', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000024', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'endorsed by Bank Negara', 'warn', true),
  ('e44004b1-0000-4000-a000-000000000025', 'e44004b1-0000-4000-a000-000000000001', 'MY-BNM', NULL, NULL,
   'prohibited_phrase', 'BNM approved', 'warn', true)
ON CONFLICT (id) DO UPDATE
  SET pattern = EXCLUDED.pattern, severity = EXCLUDED.severity, overridable = EXCLUDED.overridable;

COMMIT;

-- ═══ !!! NEEDS-LEGAL — READ BEFORE APPROVING !!! ═══
--
-- (1) THE DISCLAIMER WORDING IS OURS.
--     13.3.3 describes what a projected-return statement must convey and does not prescribe text. The
--     injected string is our drafting. Confirm before raising it above 'warn'.
--     TO RESOLVE: have a Malaysian counsel settle the wording, then raise the row to 'fail' +
--     non-overridable.
--
-- (2) THE BNM-ENDORSEMENT RULES ARE INFERRED, NOT NAMED.
--     SAMA prohibits using its name or logo in an advertisement in so many words (its Art. 5.3).
--     Nothing equivalent was found in [PTD] — the three rules above rest on the general
--     "not misleading" standard at 13.2.4. That is a defensible reading and a weaker citation than
--     everything else in this file. TO RESOLVE: check the Financial Services Act 2013 (Schedule 7,
--     prohibited business conduct) and the Islamic Financial Services Act 2013 for an express
--     provision, and cite that instead if it exists.
--
-- (3) ONLY ONE OF BNM's CONDUCT DOCUMENTS WAS READ.
--     [PTD] is the disclosure policy. BNM also issues **Fair Treatment of Financial Consumers**
--     (BNM/RH/PD 028-103) and rules on prohibited business conduct under the FSA 2013, neither of
--     which was retrieved for this drafting. A marketing obligation may live there and be unrepresented
--     here.
--     TO RESOLVE: retrieve BNM/RH/PD 028-103 and the FSA 2013 conduct provisions and re-verify this
--     rulebook against both.
--
-- (4) SHARIAH REQUIREMENTS ARE ENTIRELY ABSENT.
--     Malaysia runs a dual banking system and a takaful/Islamic-finance client carries Shariah
--     governance obligations on top of everything above. Nothing in this rulebook addresses them, and
--     a piece that passes every rule here may still be non-compliant for an Islamic product.
--     TO RESOLVE: if the client offers Islamic products, obtain their Shariah committee's marketing
--     requirements and carry them as client-level rules rather than in this baseline.
--
-- (5) 13.2.8-13.2.10 ARE ABOUT PRESENTATION AND CANNOT BE CHECKED HERE.
--     Font legibility, colour contrast, footnote proportionality and boxed warnings (13.3.8) are all
--     Standards, and all of them are properties of the RENDERED artwork rather than the text. Nothing
--     in this rulebook sees them.
--     TO RESOLVE: treat these as design-review items on the rendered artwork; they are out of scope
--     for any text checker and should not be faked with a phrase rule.
--
-- ═══ APPROVAL (the operator action) ═══
--
--   UPDATE public.compliance_rulesets
--      SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--    WHERE id = 'e44004b1-0000-4000-a000-000000000001';
