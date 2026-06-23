/**
 * Advisory compliance checker (U3 / R2, KTD2).
 *
 * Flags prohibited phrases (variant-aware, word-boundary) and reports pass/warn/fail.
 * ADVISORY ONLY — it never auto-blocks and never auto-passes. The binding control is the
 * forced human approval gate (U4). The report is surfaced to the approver and recorded.
 */

import {
  type ComplianceRule,
  type ResolvedRuleset,
  type RuleDimension,
  type RuleSeverity,
  normalizePattern,
  rulesForDimension,
} from './ruleset';

export interface ComplianceFlag {
  ruleId: string;
  severity: RuleSeverity;
  phrase: string; // the rule's configured pattern
  match: string; // the offending substring as it appears in the content
  start: number;
  end: number;
}

export interface AdvisoryReport {
  status: 'pass' | 'warn' | 'fail';
  flags: ComplianceFlag[];
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Word-boundary, case-insensitive, whitespace-flexible regex with an optional plural on the
 * final word, so a pattern matches both singular and plural ("guaranteed returns" also matches
 * "guaranteed return"). Pluralization is applied to the raw word BEFORE escaping so it never
 * splits an escape sequence.
 */
export function buildPhraseRegex(pattern: string): RegExp {
  const raw = normalizePattern(pattern).split(' ').filter(Boolean);
  if (raw.length === 0) return /(?!)/g; // matches nothing
  const parts = raw.map((word, i) => {
    if (i === raw.length - 1) {
      const base = word.endsWith('s') ? word.slice(0, -1) : word;
      return `${escapeRegex(base)}s?`;
    }
    return escapeRegex(word);
  });
  return new RegExp(`\\b${parts.join('\\s+')}\\b`, 'gi');
}

/** Scan a single string against the resolved prohibited-phrase rules for a dimension. */
export function scanText(text: string, resolved: ResolvedRuleset, dim: RuleDimension): ComplianceFlag[] {
  const flags: ComplianceFlag[] = [];
  const rules = rulesForDimension(resolved, dim, 'prohibited_phrase');
  for (const rule of rules) {
    if (!rule.pattern) continue;
    const re = buildPhraseRegex(rule.pattern);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      flags.push({
        ruleId: rule.id,
        severity: rule.severity,
        phrase: rule.pattern,
        match: m[0],
        start: m.index,
        end: m.index + m[0].length,
      });
      if (m.index === re.lastIndex) re.lastIndex++; // guard against zero-width loops
    }
  }
  return flags;
}

function worstStatus(flags: ComplianceFlag[]): AdvisoryReport['status'] {
  if (flags.some((f) => f.severity === 'fail')) return 'fail';
  if (flags.some((f) => f.severity === 'warn')) return 'warn';
  return 'pass';
}

/** Run the advisory check over a string. Never throws on flags; advisory only. */
export function runAdvisoryCheck(text: string, resolved: ResolvedRuleset, dim: RuleDimension): AdvisoryReport {
  const flags = scanText(text, resolved, dim);
  return { status: worstStatus(flags), flags };
}

/**
 * Collect all human-visible string content from a content_outputs.content-shaped object,
 * skipping the reserved compliance keys so the checker scans the editorial copy, not its own
 * injected disclaimer block. Order-stable for deterministic spans.
 */
export function collectScannableText(value: unknown, skipKeys: Set<string> = new Set()): string {
  const parts: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      parts.push(v);
    } else if (Array.isArray(v)) {
      for (const item of v) walk(item);
    } else if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (skipKeys.has(k)) continue;
        walk(val);
      }
    }
  };
  walk(value);
  return parts.join('\n');
}
