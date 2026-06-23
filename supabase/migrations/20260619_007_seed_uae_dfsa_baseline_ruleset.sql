-- ============================================================================
-- Phase A / U3 — A47 baseline ruleset seed: UAE / DFSA (v1.0 hero jurisdiction).
-- Date: 2026-06-19
-- Plan: docs/plans/...gcc-finance-content-platform-plan.md (U3, R1, R3)
--
-- !!! PENDING LEGAL VALIDATION !!!
-- These prohibited phrases and the disclaimer wording are PLACEHOLDERS to exercise the
-- engine. They MUST be replaced with legally-validated DFSA/SCA wording (named-owner
-- legal-ops deliverable) before any regulated content ships. The plan explicitly allows
-- the engine to ship before the rule content is final. Fixed UUIDs ⇒ idempotent seed.
-- ============================================================================

INSERT INTO compliance_rulesets (id, client_workspace_id, jurisdiction, version, label, is_current)
VALUES (
  'd5a7c100-0000-4000-a000-000000000001', NULL, 'AE-DFSA', 1,
  'A47 baseline UAE/DFSA (PENDING LEGAL VALIDATION)', true
)
ON CONFLICT (id) DO NOTHING;

-- Prohibited phrases (advisory warnings — never auto-block; overridable by a firm only to TIGHTEN).
INSERT INTO compliance_rules (id, ruleset_id, jurisdiction, format, category, rule_type, pattern, severity, overridable)
VALUES
  ('d5a7c100-0000-4000-a000-000000000002', 'd5a7c100-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL, 'prohibited_phrase', 'guaranteed returns', 'warn', true),
  ('d5a7c100-0000-4000-a000-000000000003', 'd5a7c100-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL, 'prohibited_phrase', 'guaranteed profit',  'warn', true),
  ('d5a7c100-0000-4000-a000-000000000004', 'd5a7c100-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL, 'prohibited_phrase', 'risk-free',          'warn', true),
  ('d5a7c100-0000-4000-a000-000000000005', 'd5a7c100-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL, 'prohibited_phrase', 'no risk',            'warn', true)
ON CONFLICT (id) DO NOTHING;

-- Mandatory disclaimer (regulatory minimum — overridable=false so a firm may EXTEND but never
-- drop/shorten it). PLACEHOLDER wording — replace with DFSA-validated text before launch.
INSERT INTO compliance_rules (id, ruleset_id, jurisdiction, format, category, rule_type, disclaimer_text, severity, overridable)
VALUES (
  'd5a7c100-0000-4000-a000-000000000006', 'd5a7c100-0000-4000-a000-000000000001', 'AE-DFSA', NULL, NULL,
  'required_disclaimer',
  'Capital at risk. This is marketing material and not financial advice. [PENDING DFSA-VALIDATED WORDING]',
  'fail', false
)
ON CONFLICT (id) DO NOTHING;
