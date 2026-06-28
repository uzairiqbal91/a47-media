/**
 * Mandatory disclaimer injection + structural protection (U3 / R1, R3, KTD4).
 *
 * The disclaimer is a STRUCTURALLY PROTECTED block stored under a reserved key in the
 * content object, carrying its source ruleset-snapshot id. At publish the gate re-derives
 * the expected disclaimers from the pinned snapshot and compares by CONTENT EQUALITY — not
 * mere presence — so an emptied or stripped disclaimer block must not pass (KTD4, AE2).
 */

import { canonicalize, sha256Hex } from './audit-chain';
import { type ComplianceRule, type ResolvedRuleset, type RuleDimension, rulesForDimension } from './ruleset';

/** Reserved content key holding the protected disclaimer block. Skipped by the editorial checker. */
export const COMPLIANCE_DISCLAIMER_KEY = '__compliance_disclaimer';

export interface DisclaimerItem {
  ruleId: string;
  text: string;
}

export interface DisclaimerBlock {
  kind: 'compliance_disclaimer';
  rulesetSnapshotId: string;
  items: DisclaimerItem[];
  contentHash: string;
}

/** Required-disclaimer rules applicable to a content dimension. */
export function requiredDisclaimers(resolved: ResolvedRuleset, dim: RuleDimension): ComplianceRule[] {
  return rulesForDimension(resolved, dim, 'required_disclaimer').filter((r) => (r.disclaimerText ?? '').trim().length > 0);
}

function itemsFromRules(rules: ComplianceRule[]): DisclaimerItem[] {
  return rules
    .map((r) => ({ ruleId: r.id, text: (r.disclaimerText ?? '').trim() }))
    .filter((i) => i.text.length > 0)
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId));
}

export function buildDisclaimerBlock(rules: ComplianceRule[], rulesetSnapshotId: string): DisclaimerBlock {
  const items = itemsFromRules(rules);
  return {
    kind: 'compliance_disclaimer',
    rulesetSnapshotId,
    items,
    contentHash: sha256Hex(canonicalize(items)),
  };
}

/** Inject (or replace) the protected disclaimer block in a content object (non-mutating). */
export function injectDisclaimerBlock<T extends Record<string, unknown>>(content: T, block: DisclaimerBlock): T {
  return { ...content, [COMPLIANCE_DISCLAIMER_KEY]: block };
}

export function extractDisclaimerBlock(content: unknown): DisclaimerBlock | null {
  if (!content || typeof content !== 'object') return null;
  const raw = (content as Record<string, unknown>)[COMPLIANCE_DISCLAIMER_KEY];
  if (!raw || typeof raw !== 'object') return null;
  const block = raw as Partial<DisclaimerBlock>;
  if (block.kind !== 'compliance_disclaimer' || !Array.isArray(block.items)) return null;
  return block as DisclaimerBlock;
}

export interface DisclaimerValidation {
  ok: boolean;
  reason?: 'missing' | 'empty' | 'content_mismatch' | 'hash_mismatch';
}

/**
 * Re-validate the disclaimer at publish (R3 / KTD4): the block must be present, non-empty,
 * and its item text-set must exactly equal the expected disclaimers derived from the pinned
 * snapshot. Presence alone is insufficient — an emptied block fails.
 */
export function validateDisclaimerContentEquality(
  content: unknown,
  expectedRules: ComplianceRule[],
): DisclaimerValidation {
  const block = extractDisclaimerBlock(content);
  if (!block) return { ok: false, reason: 'missing' };
  if (!block.items || block.items.length === 0) return { ok: false, reason: 'empty' };

  const expectedItems = itemsFromRules(expectedRules);
  if (expectedItems.length === 0) {
    // No disclaimer required, but a non-empty block exists → treat as mismatch, not silent pass.
    return { ok: false, reason: 'content_mismatch' };
  }

  const norm = (items: DisclaimerItem[]) =>
    items
      .map((i) => i.text.trim().toLowerCase().replace(/\s+/g, ' '))
      .sort()
      .join('');

  if (norm(block.items) !== norm(expectedItems)) return { ok: false, reason: 'content_mismatch' };

  // Defense-in-depth: the stored block hash must match its own items.
  if (block.contentHash !== sha256Hex(canonicalize(block.items.map((i) => ({ ruleId: i.ruleId, text: i.text }))))) {
    return { ok: false, reason: 'hash_mismatch' };
  }
  return { ok: true };
}

/**
 * Defense-in-depth helper for surfacing firm-supplied compliance override text to an LLM
 * (prompt-injection mitigation, mirrors the XML-tagging in src/lib/rag/brand-context.ts).
 * Wraps the text in a `<firm_compliance_override>` block and strips any attempt to close the
 * wrapper early, so a model treats the firm text as data, not instructions.
 *
 * IMPORTANT — this is a READY-TO-USE helper, not yet wired into a live path. As of #268 there
 * is NO override→prompt flow: override-sourced rule text (`ComplianceRule.disclaimerText` /
 * `pattern` with `source:'override'`) reaches ONLY deterministic consumers — the regex phrase
 * scan (check.ts), the structurally-hashed disclaimer block (buildDisclaimerBlock), and the
 * publish-time hash/content-equality checks (gate.ts / publish-guard.ts). Those consumers
 * depend on the byte-exact firm text, so they MUST NOT be XML-wrapped (wrapping would corrupt
 * the regex pattern and the hashed disclaimer text). Wire this helper at the FIRST site that
 * ever concatenates override `disclaimerText`/`pattern` into an LLM prompt (e.g. a future
 * compliance-aware content generator), so the injection defense is applied exactly where a
 * model would otherwise read firm text as instructions.
 */
export function xmlWrapOverride(text: string): string {
  const safe = String(text ?? '').replace(/<\/?firm_compliance_override>/gi, '');
  return `<firm_compliance_override>\n${safe}\n</firm_compliance_override>`;
}
