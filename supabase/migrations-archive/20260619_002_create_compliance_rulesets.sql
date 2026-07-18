-- ============================================================================
-- Phase A / U1 — versioned ruleset + disclaimer store (engine logic lands in U3).
-- Date: 2026-06-19
-- Plan: docs/plans/2026-06-19-001-feat-gcc-finance-content-platform-plan.md (U1, U3)
--
-- A47 baseline (regulatory minima, overridable=false) + per-workspace overrides,
-- dimension-keyed jurisdiction × format × category. The effective resolved set is
-- snapshotted (compliance_ruleset_snapshots) and pinned to each approval (R3) so a
-- later ruleset edit can never retroactively change an approved record.
-- All net-new objects. Idempotent.
-- ============================================================================

-- Versioned ruleset container: A47 baseline (client_workspace_id NULL) OR a
-- per-workspace override set.
CREATE TABLE IF NOT EXISTS compliance_rulesets (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id  uuid REFERENCES client_workspaces(id) ON DELETE CASCADE, -- NULL ⇒ A47 baseline
  jurisdiction         text NOT NULL,
  version              integer NOT NULL DEFAULT 1,
  label                text,
  is_current           boolean NOT NULL DEFAULT true,
  created_by           uuid REFERENCES publishers(id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now()
);

-- One current ruleset per (scope, jurisdiction). Baseline scope (NULL workspace)
-- maps to the nil uuid so the partial-unique still dedupes baselines.
CREATE UNIQUE INDEX IF NOT EXISTS uq_current_ruleset_scope_jurisdiction
  ON compliance_rulesets (
    COALESCE(client_workspace_id, '00000000-0000-0000-0000-000000000000'::uuid),
    jurisdiction
  )
  WHERE is_current;

COMMENT ON TABLE compliance_rulesets IS
  'Versioned ruleset container. client_workspace_id NULL ⇒ A47 baseline (regulatory '
  'minima). Per-workspace rows tighten/add but never relax baseline rules flagged '
  'overridable=false (enforced in the resolver, U3).';

-- Individual rules under a ruleset, dimension-keyed.
CREATE TABLE IF NOT EXISTS compliance_rules (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ruleset_id      uuid NOT NULL REFERENCES compliance_rulesets(id) ON DELETE CASCADE,
  jurisdiction    text NOT NULL,
  format          text,        -- NULL ⇒ applies to all formats
  category        text,        -- NULL ⇒ applies to all categories
  rule_type       text NOT NULL CHECK (rule_type IN ('prohibited_phrase','required_disclaimer')),
  pattern         text,        -- for prohibited_phrase (word-boundary/variant matched in U3)
  disclaimer_text text,        -- for required_disclaimer
  severity        text NOT NULL DEFAULT 'warn' CHECK (severity IN ('warn','fail')),
  overridable     boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT compliance_rules_payload_chk CHECK (
    (rule_type = 'prohibited_phrase'   AND pattern IS NOT NULL) OR
    (rule_type = 'required_disclaimer' AND disclaimer_text IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_compliance_rules_lookup
  ON compliance_rules (ruleset_id, jurisdiction, format, category);

COMMENT ON TABLE compliance_rules IS
  'Dimension-keyed rules (jurisdiction × format × category). format/category NULL ⇒ '
  'applies to all. rule_type prohibited_phrase (advisory flag, never auto-blocks) or '
  'required_disclaimer (injected as a structurally protected block, U3).';

-- Immutable point-in-time snapshot of the fully-resolved (baseline+override) rule set,
-- pinned to an approval (R3). content_hash is the sha256 of the canonical resolved set.
CREATE TABLE IF NOT EXISTS compliance_ruleset_snapshots (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_workspace_id  uuid NOT NULL REFERENCES client_workspaces(id) ON DELETE RESTRICT,
  jurisdiction         text NOT NULL,
  resolved_rules       jsonb NOT NULL,
  baseline_ruleset_id  uuid REFERENCES compliance_rulesets(id) ON DELETE SET NULL,
  override_ruleset_id  uuid REFERENCES compliance_rulesets(id) ON DELETE SET NULL,
  content_hash         text NOT NULL,
  created_at           timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE compliance_ruleset_snapshots IS
  'Immutable resolved-ruleset snapshot pinned to a compliance approval (R3). Captures '
  'exactly which rules + disclaimers were in force at approval, so a later ruleset edit '
  'cannot change an approved record. ON DELETE RESTRICT — retained for the regulatory window.';

-- RLS: baseline rulesets are non-secret (any authenticated may read); override rulesets,
-- rules, and snapshots are staff-readable. All writes go through service-role paths.
ALTER TABLE compliance_rulesets          ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_rules             ENABLE ROW LEVEL SECURITY;
ALTER TABLE compliance_ruleset_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read baseline or staff rulesets" ON compliance_rulesets;
CREATE POLICY "read baseline or staff rulesets" ON compliance_rulesets
  FOR SELECT TO authenticated
  USING (client_workspace_id IS NULL OR is_staff(auth.uid()));

DROP POLICY IF EXISTS "staff read rules" ON compliance_rules;
CREATE POLICY "staff read rules" ON compliance_rules
  FOR SELECT TO authenticated USING (is_staff(auth.uid()));

DROP POLICY IF EXISTS "staff read snapshots" ON compliance_ruleset_snapshots;
CREATE POLICY "staff read snapshots" ON compliance_ruleset_snapshots
  FOR SELECT TO authenticated USING (is_staff(auth.uid()));
