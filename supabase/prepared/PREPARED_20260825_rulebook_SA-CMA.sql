-- ENG-404 U5 — A47 baseline rulebook: SAUDI ARABIA — Capital Market Authority (SA-CMA).
--
-- PENDING PROD APPLICATION, AND PENDING ANDRE'S APPROVAL (KD10, KD15, KD24).
--
-- APPLIED IS NOT APPROVED. Every row lands `is_approved = false`.
--
-- REQUIRES: 20260824_02_compliance_ruleset_release_state.sql (applied to prod 2026-08-24).
--
-- ═══ ⚠ TWO DIFFERENT REGULATORS SHARE THE ACRONYM "CMA" ═══
--
--   `SA-CMA` — Saudi Arabia's Capital Market Authority, established under the Capital Market Law
--              (Royal Decree M/30, 2/6/1424H). THIS FILE.
--   `AE-CMA` — the UAE's federal Capital Market Authority, which replaced the dissolved SCA on
--              1 January 2026. A DIFFERENT AUTHORITY IN A DIFFERENT COUNTRY.
--
-- The country prefix is the only thing separating them, and a rulebook selected by the bare
-- regulator code would silently apply one country's rules to the other's client. Never key on 'CMA'.
--
-- ═══ SAUDI ARABIA IS A UNIFIED JURISDICTION ═══
--
-- Unlike the UAE, Saudi Arabia has no financial free zones with their own legal codes — there is no
-- DIFC or ADGM equivalent. Every financial institution in the Kingdom answers to one of two federal
-- regulators: the Saudi Central Bank (SAMA — banking, insurance, finance companies; rulebook
-- `SA-SAMA`) and this one (capital markets). So a Saudi client needs no zone question asked, only
-- the sector one.
--
-- ═══ SOURCES ═══
--
--   [CMIR]  Capital Market Institutions Regulations, issued by CMA Board Resolution 1-83-2005 dated
--           21/05/1426H (28/06/2005G), **as amended by Resolution 4-122-2024 dated 13/04/1446H
--           (16/10/2024G)**. English translation of the official Arabic text. Read from the
--           regulator's own PDF.
--           https://cma.gov.sa/en/RulesRegulations/Regulations/Documents/Capital_Market_Institutions_Regulations_EN_V2.pdf
--           Operative parts: Article 33 (Prepared Securities Advertisements) and **Annex 5.1
--           (Contents Requirements for Securities Advertisements)**, which is where nearly every rule
--           below comes from.
--
--   [OSCO]  Rules on the Offer of Securities and Continuing Obligations, Resolution 3-123-2017 dated
--           9/4/1439H (27/12/2017G), as amended by Resolution 3-6-2024 dated 5/7/1445H (17/1/2024G).
--           https://cma.gov.sa/en/RulesRegulations/Regulations/Documents/RULES_ON_THE_OFFER_OF_SECURITIES_AND_CONTINUING_OBLIGATIONS.PDF
--           Cited only for Article 12(a) and Article 78(a) — the "complete, clear, correct/accurate
--           and not misleading" duties on offerors and issuers. NOT the source of any phrase rule
--           here: those duties bind offer documents and issuer disclosures, not a firm's marketing.
--
--   ⚠ ARABIC IS THE OFFICIAL LANGUAGE. [CMIR] states this on its own cover page: the English text is
--     a translation. Every quotation below is from the English translation, and where a rule turns on
--     exact wording the Arabic governs.
--
-- ═══ SCOPE ═══
--
-- [CMIR] Article 33 binds a "prepared securities advertisement" — an advertisement for securities or
-- securities activity prepared for communication. Annex 5.1 Part I applies to ALL securities
-- advertisements; Part II adds requirements when a specific security or service is promoted; Part III
-- adds risk warnings for specific securities.
--
-- The rules below are the machine-checkable subset. Article 33(b)(2)'s governing duty — the
-- advertisement must be "clear, fair and not misleading" — is not reducible to a phrase list.

BEGIN;

UPDATE public.compliance_rulesets
   SET is_current = false
 WHERE jurisdiction = 'SA-CMA'
   AND client_workspace_id IS NULL
   AND is_current
   AND id <> 'e44005ca-0000-4000-a000-000000000001';

INSERT INTO public.compliance_rulesets
  (id, client_workspace_id, jurisdiction, version, label, is_current,
   is_approved, country_code, regulator_code, regulator_name)
VALUES (
  'e44005ca-0000-4000-a000-000000000001', NULL, 'SA-CMA', 1,
  'A47 baseline — Saudi Arabia, Capital Market Authority (CMIR Annex 5.1, as amended 16 Oct 2024)',
  true,
  false,
  'SA', 'CMA', 'Capital Market Authority (Saudi Arabia)'
)
ON CONFLICT (id) DO UPDATE
  SET is_current = true, label = EXCLUDED.label,
      country_code = EXCLUDED.country_code, regulator_code = EXCLUDED.regulator_code,
      regulator_name = EXCLUDED.regulator_name;

-- ═══ REQUIRED DISCLAIMERS ═══
--
-- These two are better grounded than most in this system: Annex 5.1 §9(5) states the substance of the
-- past-performance warning in words close enough to quote, and §5 names exactly what the regulatory
-- status line must say. Both still ship 'warn' — see NEEDS-LEGAL (1) on the authorisation line, which
-- is only true of some clients.

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, disclaimer_text, severity, overridable)
VALUES
  -- Annex 5.1 §9(5): any past-performance information must "warn that past performance is not
  -- necessarily a guide to future performance". The injected wording is that clause's own phrasing.
  -- Source: [CMIR] Annex 5.1 §9(5). GROUNDED. WORDING IS THE REGULATOR'S (the clause's own
  -- phrasing), but shipped 'warn' anyway — see NEEDS-LEGAL (6).
  ('e44005ca-0000-4000-a000-000000000002', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'required_disclaimer',
   'Past performance is not necessarily a guide to future performance.',
   'warn', true),

  -- Annex 5.1 §5: the advertisement "must state the name and address of the capital market
  -- institution, and that the capital market institution is authorised by the Authority."
  -- Source: [CMIR] Annex 5.1 §5. GROUNDED as to substance; WORDING IS OURS; TRUE ONLY FOR AN
  -- AUTHORISED CAPITAL MARKET INSTITUTION — see NEEDS-LEGAL (1).
  ('e44005ca-0000-4000-a000-000000000003', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'required_disclaimer',
   'Authorised by the Capital Market Authority of Saudi Arabia.',
   'warn', true)
ON CONFLICT (id) DO UPDATE
  SET disclaimer_text = EXCLUDED.disclaimer_text, severity = EXCLUDED.severity,
      overridable = EXCLUDED.overridable;

-- ═══ PROHIBITED PHRASES ═══

INSERT INTO public.compliance_rules
  (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  -- Annex 5.1 §3 carries the sharpest prohibition in any rulebook in this system, and it is
  -- ABSOLUTE rather than conditional: "An advertisement must not forecast the possible future price
  -- of securities." Not "unless reasonable", not "with assumptions stated" — the sentence before it
  -- allows forecasts generally and requires assumptions to be stated; this one carves out price
  -- forecasts entirely.
  -- Source: [CMIR] Annex 5.1 §3. GROUNDED, absolute.
  ('e44005ca-0000-4000-a000-000000000010', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'price target', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000011', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'will reach', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000012', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'expected to rise to', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000013', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'share price forecast', 'warn', true),

  -- Annex 5.1 §6: an advertisement "must not describe a security as guaranteed unless there is a
  -- legally enforceable arrangement with a third party who undertakes to meet in full an investor's
  -- claim under the guarantee." CONDITIONAL — a real third-party guarantee may be described, and must
  -- then carry details of the guarantor.
  -- Source: [CMIR] Annex 5.1 §6. GROUNDED, conditional.
  ('e44005ca-0000-4000-a000-000000000014', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'guaranteed return', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000015', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'guaranteed profit', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000016', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'capital guaranteed', 'warn', true),

  -- Annex 5.1 §4: "The advertisement must not include false or misleading statements relating to the
  -- securities business, size or resources of the capital market institution or any type of
  -- securities." Read with Part III §13, which requires a statement that prices, values or income may
  -- fall where they can fluctuate: denying that outright is the direct contradiction.
  -- Source: [CMIR] Annex 5.1 §4, §13. GROUNDED.
  ('e44005ca-0000-4000-a000-000000000017', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'risk-free', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000018', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'no risk', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000019', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'zero risk', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000020', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'cannot lose', 'warn', true),

  -- Annex 5.1 §9(2): past-performance information must "not be selected so as to exaggerate the
  -- performance", and §9(1) requires a fair representation. Presenting past results as a forward
  -- promise also collides with the §9(5) warning this rulebook injects.
  -- Source: [CMIR] Annex 5.1 §9(1), §9(2), §9(5). GROUNDED.
  ('e44005ca-0000-4000-a000-000000000021', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'past performance guarantees', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000022', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'will continue to deliver', 'warn', true),

  -- Annex 5.1 §5 requires the advertisement to state that the institution is AUTHORISED by the
  -- Authority. Authorisation is not endorsement, and §4 forbids false or misleading statements about
  -- the securities business. A claim that the CMA approves or recommends a product goes beyond the
  -- status §5 permits.
  -- Source: [CMIR] Annex 5.1 §4 with §5. GROUNDED.
  ('e44005ca-0000-4000-a000-000000000023', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'approved by the CMA', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000024', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'endorsed by the CMA', 'warn', true),
  ('e44005ca-0000-4000-a000-000000000025', 'e44005ca-0000-4000-a000-000000000001', 'SA-CMA', NULL, NULL,
   'prohibited_phrase', 'CMA recommends', 'warn', true)
ON CONFLICT (id) DO UPDATE
  SET pattern = EXCLUDED.pattern, severity = EXCLUDED.severity, overridable = EXCLUDED.overridable;

COMMIT;

-- ═══ !!! NEEDS-LEGAL — READ BEFORE APPROVING !!! ═══
--
-- (1) THE AUTHORISATION DISCLAIMER IS ONLY TRUE OF SOME CLIENTS, AND IS FALSE OF THE REST.
--     Annex 5.1 §5 requires a CAPITAL MARKET INSTITUTION to say it is authorised by the Authority. A
--     client that is NOT an authorised capital market institution must not carry that line — injecting
--     it would put a false claim of regulatory status into their published work, which is a worse
--     outcome than omitting a required disclosure.
--     THIS IS THE MOST DANGEROUS ROW IN THIS FILE. It is 'warn' and overridable so a non-authorised
--     client can turn it off, but nothing here KNOWS which kind of client it is.
--     TO RESOLVE: gate this row on a per-workspace flag recording whether the client is a licensed
--     capital market institution, and default it OFF.
--     TO RESOLVE: add that flag before this rulebook is approved for any client, or approve it only
--     for clients confirmed to be authorised capital market institutions.
--
-- (2) THE PRICE-FORECAST PATTERNS ARE OURS AND WILL BOTH OVER- AND UNDER-MATCH.
--     Annex 5.1 §3's prohibition is unusually clean as a legal rule and unusually hard as a text
--     rule. "will reach" and "price target" catch common phrasings and will also fire on innocent
--     sentences ("the fund will reach its first close"), while a forecast written as a chart, a
--     table or an analyst's number in prose will not be caught at all. For a Saudi capital-markets
--     client this is the rule most worth a judged check rather than a phrase list.
--     TO RESOLVE: consider a judged red-line check for "forecasts a future price of a security"
--     instead of, or alongside, these four patterns.
--
-- (3) ARTICLE 33 REQUIRES INTERNAL PRE-APPROVAL, WHICH IS A WORKFLOW GATE THIS DOES NOT PROVIDE.
--     33(b) requires the capital market institution to confirm, BEFORE communicating a prepared
--     securities advertisement, that it complies and is "clear, fair and not misleading"; 33(f)
--     requires a complete record of every advertisement it approved. That is sign-off and
--     record-keeping, not content scanning. A piece can pass every rule above and still breach
--     Article 33 if nobody at the institution approved it.
--     TO RESOLVE: confirm the client's internal advertisement sign-off and record-keeping process
--     exists; it is theirs to run, not ours, but it should be known before go-live.
--
-- (4) MOST OF ANNEX 5.1 PART III IS CONDITIONAL AND UNIMPLEMENTED.
--     §13 (fluctuation), §14 (suitability), §15 (geared/contingent-liability securities), §16 (income),
--     §17 (foreign currency), §18 (illiquid securities) and §19 (charges and performance fees) each
--     require a warning WHEN a condition holds. Nothing here knows whether a security is geared,
--     illiquid or foreign-denominated, so none of them is enforced. A specific-security promotion for
--     a Saudi client needs a human against Part III.
--     TO RESOLVE: if the client promotes specific securities, walk Part III by hand per product and
--     carry the applicable warnings as client-level required disclaimers.
--
-- (5) THE SECURITIES BUSINESS REGULATIONS WERE NOT READ.
--     [CMIR] Article 33 and [OSCO] Article 12(c) both defer to the Securities Business Regulations for
--     what counts as a securities advertisement and which are excluded. That document was not
--     retrieved for this drafting, so the SCOPE of everything above rests on [CMIR]'s own framing
--     rather than on the definition it points to.
--     TO RESOLVE: retrieve the Securities Business Regulations and confirm the definition of, and
--     exclusions from, "securities advertisement".
--
-- (6) EVEN THE ONE REGULATOR-WORDED DISCLAIMER SHIPS 'warn'.
--     Annex 5.1 §9(5)'s past-performance warning is the only string in this batch taken from the
--     regulator's own phrasing, so by the convention used for the DFSA it would be 'fail' and
--     non-overridable. It is not, for one reason: §9 applies only WHERE the advertisement carries
--     past-performance information, and nothing here detects that condition. Enforcing it
--     unconditionally would refuse pieces that never mentioned performance at all.
--     TO RESOLVE: make the row conditional on a past-performance signal in the piece, then raise it to
--     'fail' + non-overridable. Until then 'warn' is the honest severity.
--
-- ═══ APPROVAL (the operator action) ═══
--
--   UPDATE public.compliance_rulesets
--      SET is_approved = true, approved_at = now(), approved_by = '<publisher-uuid>'
--    WHERE id = 'e44005ca-0000-4000-a000-000000000001';
