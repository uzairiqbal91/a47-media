-- ENG-404 U5 — A47 baseline rulebook: MALAYSIA — Securities Commission Malaysia (MY-SC).
--
-- APPLIED TO PROD 2026-08-25, AND **APPROVED BY ANDRE TEOW** (`pengu`,
-- 3fdec07a-342e-4511-9313-e7c268d7ec7c) the same day. Malaysia · Securities Commission is live in the operator
-- dropdown alongside AE-CMA and AE-DFSA.
--
-- The INSERT below still writes `is_approved = false`, which is correct and deliberate: a replay of
-- this file must not silently re-approve a regime. Approval is the separate UPDATE at the foot, and
-- it has already been run against prod — re-running this file leaves the existing row approved
-- because the ON CONFLICT clause does not touch `is_approved`.
--
-- Landed: 1 ruleset, 2 required disclaimers, 17 prohibited phrases (19 rules).
--
-- ⚠ DATE NOTE: `approved_at` records **2026-08-24** because the database stamps UTC, while this
-- header uses Andre's local date. Both are the same moment; they are not a discrepancy.
--
-- REQUIRES: 20260824_02_compliance_ruleset_release_state.sql (applied to prod 2026-08-24).
--
-- ═══ THE REGULATOR ═══
--
-- The Securities Commission Malaysia (SC) regulates the Malaysian capital market under the Capital
-- Markets and Services Act 2007 (CMSA). It is the capital-market regulator only: banking, insurance
-- and consumer credit conduct sit with Bank Negara Malaysia, whose separate rulebook is `MY-BNM`.
-- A Malaysian client that publishes about BOTH will need both, and this rulebook does not cover
-- deposit or financing products.
--
-- ═══ SOURCES ═══
--
--   [ADV] Guidelines on Advertising for Capital Market Products and Related Services,
--         SC-GL/ADV-2020 (R1-2025). Issued 4 May 2020; 1st Revision 27 March 2025; **revision
--         EFFECTIVE 1 NOVEMBER 2025**, superseding the 4 May 2020 text.
--         Read in full from the regulator's own PDF.
--         https://www.sc.com.my/api/documentms/download.ashx?id=eed9034a-03f2-4df3-8b9c-64261bcba687
--         Issued under s.377 CMSA [ADV 1.01].
--
--   ⚠ THE 2020 TEXT IS STILL SERVED FROM THE SC's SITE under a different document id and is easy to
--     retrieve by mistake. It renumbered substantially at the revision — the 2020 Chapter 5 held the
--     general requirements that the R1-2025 text splits across Chapters 5 to 8 — so a citation of
--     "paragraph 5.06" means different things in the two versions. Every clause below is from
--     R1-2025.
--
-- ═══ SCOPE ═══
--
-- [ADV] binds "advertisements", defined at 4.01 to include webpages, social networking platforms,
-- advertorials and "any dissemination of information, other than a disclosure document, that seeks
-- to promote a capital market product or capital market-related service". Client content produced by
-- this platform is squarely inside that definition when it promotes the client's own products or
-- services.
--
-- The rules below are the machine-checkable subset. The governing duties — 5.01(a) "clear, relevant
-- and balanced", 5.02 not misleading — are NOT reducible to a phrase list. A match is EVIDENCE of a
-- possible breach, never a definition of compliance, and a clean scan does not make a piece
-- compliant.

BEGIN;

UPDATE public.compliance_rulesets
   SET is_current = false
 WHERE jurisdiction = 'MY-SC'
   AND client_workspace_id IS NULL
   AND is_current
   AND id <> 'e44004c0-0000-4000-a000-000000000001';

INSERT INTO public.compliance_rulesets
  (id, client_workspace_id, jurisdiction, version, label, is_current,
   is_approved, country_code, regulator_code, regulator_name)
VALUES (
  'e44004c0-0000-4000-a000-000000000001', NULL, 'MY-SC', 1,
  'A47 baseline — Malaysia, Securities Commission (SC-GL/ADV-2020 R1-2025, eff. 1 Nov 2025)',
  true,
  false,
  'MY', 'SC', 'Securities Commission Malaysia'
)
ON CONFLICT (id) DO UPDATE
  SET is_current = true, label = EXCLUDED.label,
      country_code = EXCLUDED.country_code, regulator_code = EXCLUDED.regulator_code,
      regulator_name = EXCLUDED.regulator_name;

-- ═══ REQUIRED DISCLAIMERS ═══
--
-- ⚠ READ THIS BEFORE APPROVING. A `required_disclaimer` row is INJECTED into the client's published
-- piece as a protected block — its text is not a pattern to search for, it is wording that will
-- appear verbatim in a Malaysian financial promotion.
--
-- Unlike the DFSA, which prescribes two exact strings, the SC prescribes the SUBSTANCE and leaves
-- the wording open. So the text below is DRAFTED BY US to satisfy the clause, not quoted from the
-- regulator. That is the single most important thing for a reviewer to check, and it is why both
-- rows ship `severity = 'warn'` rather than 'fail': our wording should prompt a human, not be
-- enforced as though the regulator had written it. See NEEDS-LEGAL (1).

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, disclaimer_text, severity, overridable)
VALUES
  -- 8.16: "An advertiser must clearly state that an advertisement has not been reviewed by the SC."
  -- A flat requirement with no stated exception, so it applies to every promotional piece.
  -- Source: [ADV] 8.16. GROUNDED as to substance; WORDING IS OURS.
  ('e44004c0-0000-4000-a000-000000000002', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'required_disclaimer',
   'This advertisement has not been reviewed by the Securities Commission Malaysia.',
   'warn', true),

  -- H1 (Appendix 1 guidance to 5.01(a) and 5.02): an advertisement carrying past-performance
  -- information "should draw attention to the fact that the past performance is not indicative of
  -- future performance". Guidance, not a Chapter requirement — but 2.02 provides that "Any departure
  -- from the Guidance will be taken into consideration in the SC's assessment on whether a breach of
  -- these Guidelines had occurred", which is why it is here at all.
  -- Source: [ADV] Appendix 1 H1, with 2.02. GROUNDED as to substance; WORDING IS OURS.
  ('e44004c0-0000-4000-a000-000000000003', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'required_disclaimer',
   'Past performance is not indicative of future performance.',
   'warn', true)
ON CONFLICT (id) DO UPDATE
  SET disclaimer_text = EXCLUDED.disclaimer_text, severity = EXCLUDED.severity,
      overridable = EXCLUDED.overridable;

-- ═══ PROHIBITED PHRASES ═══
--
-- Advisory ('warn', overridable) as in every rulebook here: a phrase can appear legitimately inside
-- a quotation, a denial ("we never promise guaranteed returns"), or a product name, so a match
-- prompts a human to look rather than refusing the piece. A firm may raise any of these to 'fail'
-- for itself; it may not lower one.

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  -- 8.08 is unusually direct and is the strongest grounding in this rulebook. Where the principal or
  -- rate of return is not guaranteed, the advertisement "must not state that— (a) the risk of
  -- investors losing their principal sum invested is low or nil; or (b) the risk of investors not
  -- achieving the stated, target or expected rate of returns is low or nil."
  -- Source: [ADV] 8.08. GROUNDED.
  ('e44004c0-0000-4000-a000-000000000010', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'risk-free', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000011', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'no risk', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000012', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'zero risk', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000013', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'cannot lose', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000014', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'capital is safe', 'warn', true),

  -- A promise of a specific outcome states the same thing 8.08 forbids, from the other side, and is
  -- also "exaggerated, flamboyant, overstated, or over-zealous messaging" under 5.02.
  -- Source: [ADV] 8.08, 5.02. GROUNDED.
  ('e44004c0-0000-4000-a000-000000000015', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'guaranteed return', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000016', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'guaranteed profit', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000017', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'guaranteed income', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000018', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'assured returns', 'warn', true),

  -- Presenting past results as a forecast contradicts the H1 warning this rulebook injects, and
  -- 8.14 permits a forecast only where "there is reasonable basis for its inclusion".
  -- Source: [ADV] Appendix 1 H1; 8.14. GROUNDED.
  ('e44004c0-0000-4000-a000-000000000019', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'past performance guarantees', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000020', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'will continue to deliver', 'warn', true),

  -- 8.17: an advertiser "must not use the name or logo of the SC or include any such information or
  -- presentation in an advertisement that may give the impression or imply that the SC recommends,
  -- endorses or is in any way associated with the product, service or the advertiser". 8.18 goes
  -- further: even a TRUE statement that the SC approved something must be accompanied by a statement
  -- that approval is not a recommendation or endorsement — which is why "approved by the SC" is
  -- flagged for a human rather than assumed false.
  -- Source: [ADV] 8.17, 8.18. GROUNDED.
  ('e44004c0-0000-4000-a000-000000000021', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'approved by the SC', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000022', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'endorsed by the SC', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000023', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'SC-approved', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000024', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'recommended by the Securities Commission', 'warn', true),

  -- 8.11(d): an advertisement "does not suggest a product or service is 'free' or 'low cost' if, in
  -- fact, investors would pay indirectly through other ancillary fees, charges or costs".
  -- CONDITIONAL, not absolute — "free" is perfectly lawful when it is true. Flagged at 'warn' for
  -- exactly that reason: this one needs a human who knows the fee schedule, which no scanner does.
  -- Source: [ADV] 8.11(d). GROUNDED, conditional.
  ('e44004c0-0000-4000-a000-000000000025', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'completely free', 'warn', true),
  ('e44004c0-0000-4000-a000-000000000026', 'e44004c0-0000-4000-a000-000000000001', 'MY-SC', NULL, NULL,
   'prohibited_phrase', 'no fees', 'warn', true)
ON CONFLICT (id) DO UPDATE
  SET pattern = EXCLUDED.pattern, severity = EXCLUDED.severity, overridable = EXCLUDED.overridable;

COMMIT;

-- ═══ !!! NEEDS-LEGAL — READ BEFORE APPROVING !!! ═══
--
-- (1) BOTH DISCLAIMER WORDINGS ARE OURS, NOT THE SC's.
--     8.16 and Appendix 1 H1 prescribe substance, not text. We wrote the strings that will be
--     injected into a client's published piece. They read naturally and track the clauses closely,
--     but a Malaysian capital-markets lawyer should confirm them before either is raised above
--     'warn'. DO NOT copy the DFSA's prescribed wording here — that names a different regulator.
--     TO RESOLVE: have a Malaysian capital-markets lawyer settle both strings, then raise each row to
--     'fail' + non-overridable and record the sign-off in this header.
--
-- (2) NO PRE-VETTING REQUIREMENT WAS FOUND, AND THAT IS A FINDING WORTH CHECKING.
--     Nothing in [ADV] requires SC pre-approval of an advertisement; 8.16's "has not been reviewed
--     by the SC" implies the opposite. But [ADV] 3.02 preserves every other requirement under
--     securities laws, and product-specific guidelines (unit trusts, PRS, structured products) may
--     impose their own vetting. If a client's product falls under one, no content checker substitutes
--     for it — a piece could pass every rule here and still need clearance before publication.
--     TO RESOLVE: for each product the client promotes, check the product-specific SC guidelines for a
--     vetting requirement. If one applies, it is a workflow gate on that client, not a rule here.
--
-- (3) SECTION 8.01 (TARGET AUDIENCE) IS NOT MACHINE-CHECKABLE AND IS NOT COVERED.
--     Where a product is for a particular investor group, the advertisement must say so and the
--     advertiser must use best endeavours to keep it from everyone else — Appendix 1 A1(c) names
--     social media as the hard case. That is a DISTRIBUTION control, not a content rule, and nothing
--     in this rulebook checks it. A sophisticated-investor product promoted on an open feed can pass
--     every rule above and still breach 8.01.
--     TO RESOLVE: decide whether the platform records a client's target-investor class and refuses
--     open-channel publishing for restricted products, or whether this stays an operator duty.
--
-- (4) FINFLUENCER / THIRD-PARTY RULES ARE OUT OF SCOPE HERE.
--     Chapter 7 makes an advertiser responsible for third-party providers, and 8.05-8.07 require
--     disclosure of compensation behind a testimonial or endorsement. If the client uses paid
--     creators, that is a workflow obligation this rulebook does not touch.
--     TO RESOLVE: confirm whether the client engages paid creators; if so, the compensation disclosure
--     under 8.05-8.07 belongs in their editorial guideline, not in a phrase list.
--
-- ═══ APPROVAL (the operator action) ═══
--
--   UPDATE public.compliance_rulesets
--      SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--    WHERE id = 'e44004c0-0000-4000-a000-000000000001';
