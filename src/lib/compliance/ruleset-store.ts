/**
 * Ruleset store (U3 / R3) — the thin DB layer over the pure resolver in ruleset.ts.
 *
 * Loads the A47 baseline + per-workspace override rulesets, resolves them (baseline-wins on
 * overridable:false), and snapshots the resolved set immutably so it can be pinned to an
 * approval and re-derived at publish for content-equality + hash checks.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { canonicalize, sha256Hex } from './audit-chain';
import {
  type ComplianceRule,
  type ResolvedRuleset,
  type RuleSource,
  resolveRuleset,
} from './ruleset';

type DbClient = SupabaseClient<any, any, any>;

interface RuleRow {
  id: string;
  jurisdiction: string;
  format: string | null;
  category: string | null;
  rule_type: 'prohibited_phrase' | 'required_disclaimer';
  pattern: string | null;
  disclaimer_text: string | null;
  severity: 'warn' | 'fail';
  overridable: boolean;
}

function mapRule(row: RuleRow, source: RuleSource): ComplianceRule {
  return {
    id: row.id,
    jurisdiction: row.jurisdiction,
    format: row.format,
    category: row.category,
    ruleType: row.rule_type,
    pattern: row.pattern,
    disclaimerText: row.disclaimer_text,
    severity: row.severity,
    overridable: row.overridable,
    source,
  };
}

async function loadRulesetWithRules(
  client: DbClient,
  jurisdiction: string,
  workspaceId: string | null,
): Promise<{ rulesetId: string; rules: RuleRow[] } | null> {
  let q = client
    .from('compliance_rulesets')
    .select('id')
    .eq('jurisdiction', jurisdiction)
    .eq('is_current', true);
  q = workspaceId === null ? q.is('client_workspace_id', null) : q.eq('client_workspace_id', workspaceId);

  const { data: rs, error } = await q.maybeSingle();
  if (error) throw new Error(`load ruleset failed: ${error.message}`);
  if (!rs) return null;

  const { data: rules, error: rulesErr } = await client
    .from('compliance_rules')
    .select('id, jurisdiction, format, category, rule_type, pattern, disclaimer_text, severity, overridable')
    .eq('ruleset_id', rs.id);
  if (rulesErr) throw new Error(`load rules failed: ${rulesErr.message}`);

  return { rulesetId: rs.id as string, rules: (rules ?? []) as RuleRow[] };
}

/**
 * No A47 baseline rulebook exists for the jurisdiction a workspace is configured with.
 *
 * ENG-404 U4 — typed rather than a bare `Error`, because this is an OPERATOR-actionable
 * configuration state, not an internal failure. It used to surface as a raw 500 at the gate: the
 * one regulated workspace in production had a hand-typed jurisdiction ("United Arab Emirates (UAE)
 * Mainland") that matched no rulebook, so every submit and approve for it 500'd with nothing to
 * read. Its own type lets the gate map it to a 409 with a message naming the jurisdiction and
 * pointing at the client's compliance settings.
 *
 * The dropdown introduced in the same unit makes this state unreachable for anything configured
 * from now on — a pair only appears once its approved baseline exists. This stays because a
 * rulebook can be superseded or un-approved AFTER a workspace is pointed at it.
 */
export class MissingBaselineRulesetError extends Error {
  jurisdiction: string;
  constructor(jurisdiction: string) {
    super(`no A47 baseline ruleset configured for jurisdiction ${jurisdiction}`);
    this.name = 'MissingBaselineRulesetError';
    this.jurisdiction = jurisdiction;
  }
}

/**
 * Resolve the effective ruleset for a workspace + jurisdiction: A47 baseline tightened by any
 * current per-workspace override. Throws ComplianceOverrideError if an override illegally
 * relaxes a non-overridable baseline rule, or MissingBaselineRulesetError when no baseline exists.
 */
export async function loadResolvedRuleset(
  client: DbClient,
  workspaceId: string,
  jurisdiction: string,
): Promise<ResolvedRuleset> {
  const baseline = await loadRulesetWithRules(client, jurisdiction, null);
  if (!baseline) {
    throw new MissingBaselineRulesetError(jurisdiction);
  }
  const override = await loadRulesetWithRules(client, jurisdiction, workspaceId);

  return resolveRuleset(
    baseline.rules.map((r) => mapRule(r, 'baseline')),
    (override?.rules ?? []).map((r) => mapRule(r, 'override')),
    {
      jurisdiction,
      baselineRulesetId: baseline.rulesetId,
      overrideRulesetId: override?.rulesetId ?? null,
    },
  );
}

/** Deterministic content hash over the resolved rules (id-sorted) — the snapshot fingerprint. */
export function hashResolvedRules(resolved: ResolvedRuleset): string {
  const sorted = [...resolved.rules].sort((a, b) => a.id.localeCompare(b.id));
  return sha256Hex(canonicalize(sorted));
}

/**
 * Persist an immutable snapshot of the resolved ruleset (pinned to an approval, R3) and return
 * its id. Idempotency is by the caller — pin the returned id on the piece/approval.
 */
export async function createRulesetSnapshot(
  client: DbClient,
  workspaceId: string,
  resolved: ResolvedRuleset,
): Promise<{ id: string; contentHash: string }> {
  const contentHash = hashResolvedRules(resolved);
  const { data, error } = await client
    .from('compliance_ruleset_snapshots')
    .insert({
      client_workspace_id: workspaceId,
      jurisdiction: resolved.jurisdiction,
      resolved_rules: resolved.rules,
      baseline_ruleset_id: resolved.baselineRulesetId,
      override_ruleset_id: resolved.overrideRulesetId,
      content_hash: contentHash,
    })
    .select('id')
    .single();
  if (error) throw new Error(`create ruleset snapshot failed: ${error.message}`);
  return { id: data.id as string, contentHash };
}
