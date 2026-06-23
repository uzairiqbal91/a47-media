/**
 * Compliance ruleset resolution (U3 / R3, KTD4).
 *
 * A47 baseline (regulatory minima) + per-workspace overrides, dimension-keyed
 * jurisdiction × format × category. Overrides may TIGHTEN/ADD but never RELAX a
 * baseline rule flagged `overridable: false`. The resolved set is what the checker
 * (check.ts) and disclaimer injector (disclaimers.ts) consume, and what gets
 * snapshotted + hashed + pinned to an approval (R3).
 *
 * This module is pure logic — no DB. The fetch layer lives in ruleset-store.ts.
 */

export type RuleType = 'prohibited_phrase' | 'required_disclaimer';
export type RuleSeverity = 'warn' | 'fail';
export type RuleSource = 'baseline' | 'override';

export interface ComplianceRule {
  id: string;
  jurisdiction: string;
  format: string | null; // null ⇒ applies to all formats
  category: string | null; // null ⇒ applies to all categories
  ruleType: RuleType;
  pattern: string | null; // prohibited_phrase
  disclaimerText: string | null; // required_disclaimer
  severity: RuleSeverity;
  overridable: boolean;
  source: RuleSource;
}

export interface RuleDimension {
  jurisdiction: string;
  format?: string | null;
  category?: string | null;
}

export interface ResolvedRuleset {
  jurisdiction: string;
  rules: ComplianceRule[];
  baselineRulesetId: string | null;
  overrideRulesetId: string | null;
}

export class ComplianceOverrideError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComplianceOverrideError';
  }
}

const SEVERITY_RANK: Record<RuleSeverity, number> = { warn: 1, fail: 2 };

/** Logical identity of a rule for baseline↔override matching. */
function ruleKey(rule: ComplianceRule): string {
  const dim = `${rule.ruleType}|${rule.format ?? '*'}|${rule.category ?? '*'}`;
  if (rule.ruleType === 'prohibited_phrase') {
    return `${dim}|${normalizePattern(rule.pattern ?? '')}`;
  }
  // One required_disclaimer per dimension in v1.0 — the text is the thing being tightened.
  return `${dim}|disclaimer`;
}

export function normalizePattern(pattern: string): string {
  return pattern.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Merge baseline + override rules. Baseline wins for `overridable: false`:
 *   - severity may only be RAISED or kept (a downgrade is a relax → reject);
 *   - a required disclaimer's text may be EXTENDED (override must contain the baseline
 *     text as a substring) but never shortened/dropped.
 * Overridable baseline rules are fully replaced by a matching override. Override-only
 * rules (no baseline counterpart) are added.
 */
export function resolveRuleset(
  baselineRules: ComplianceRule[],
  overrideRules: ComplianceRule[],
  meta: { jurisdiction: string; baselineRulesetId: string | null; overrideRulesetId: string | null },
): ResolvedRuleset {
  const byKey = new Map<string, ComplianceRule>();
  for (const r of baselineRules) byKey.set(ruleKey(r), { ...r, source: 'baseline' });

  for (const ov of overrideRules) {
    const key = ruleKey(ov);
    const base = byKey.get(key);
    const override: ComplianceRule = { ...ov, source: 'override' };

    if (!base) {
      byKey.set(key, override); // additive — always allowed
      continue;
    }

    if (!base.overridable) {
      assertNotRelaxed(base, override);
      // Allowed tightening of a non-overridable rule: keep the override (it is a superset).
      byKey.set(key, override);
      continue;
    }

    byKey.set(key, override); // overridable ⇒ override wins outright
  }

  return {
    jurisdiction: meta.jurisdiction,
    rules: Array.from(byKey.values()),
    baselineRulesetId: meta.baselineRulesetId,
    overrideRulesetId: meta.overrideRulesetId,
  };
}

function assertNotRelaxed(base: ComplianceRule, override: ComplianceRule): void {
  if (SEVERITY_RANK[override.severity] < SEVERITY_RANK[base.severity]) {
    throw new ComplianceOverrideError(
      `Override may not lower severity of non-overridable baseline rule ${base.id} ` +
        `(${base.severity} → ${override.severity})`,
    );
  }
  if (base.ruleType === 'required_disclaimer') {
    const baseText = (base.disclaimerText ?? '').trim();
    const ovText = (override.disclaimerText ?? '').trim();
    if (ovText.length === 0 || !normalizeWs(ovText).includes(normalizeWs(baseText))) {
      throw new ComplianceOverrideError(
        `Override may not drop/shorten a non-overridable baseline disclaimer (rule ${base.id})`,
      );
    }
  }
  if (base.ruleType === 'prohibited_phrase' && (override.pattern ?? '').trim().length === 0) {
    throw new ComplianceOverrideError(
      `Override may not remove a non-overridable prohibited phrase (rule ${base.id})`,
    );
  }
}

function normalizeWs(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** True iff a rule applies to a content dimension (null format/category = wildcard). */
export function ruleAppliesTo(rule: ComplianceRule, dim: RuleDimension): boolean {
  if (rule.jurisdiction !== dim.jurisdiction) return false;
  if (rule.format !== null && dim.format != null && rule.format !== dim.format) return false;
  if (rule.category !== null && dim.category != null && rule.category !== dim.category) return false;
  return true;
}

export function rulesForDimension(resolved: ResolvedRuleset, dim: RuleDimension, type?: RuleType): ComplianceRule[] {
  return resolved.rules.filter((r) => (type ? r.ruleType === type : true) && ruleAppliesTo(r, dim));
}
