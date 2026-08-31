/**
 * ENG-126 U4 — the House Lens style declaration, its loader, and the workspace kill switch
 * (R10, R11, R12, R13, R27, KTD7).
 *
 * WHY THE DECLARATION LIVES ON THE EDITORIAL GUIDELINE AND NOT ON THE LENS PAYLOAD (KTD7)
 * ---------------------------------------------------------------------------------------
 * The guideline surface is the client's own rulebook, which is where a house-style declaration
 * belongs: it is an editorial statement, not an engine config.
 *
 * ⚠ THIS PARAGRAPH USED TO SAY SOMETHING ELSE, AND THE CHANGE IS DELIBERATE (ENG-404 U9 · KD7).
 * It read: "the guideline surface already carries an approval workflow, which makes declaring a
 * house style an APPROVED act rather than a config edit. A draft's declaration counts for nothing —
 * the same rule the writer agent lives under." That rule is gone. The writer now reads the latest
 * SAVED guideline version, and so does this declaration. An operator who edited a declaration and
 * did not re-approve used to get no effect and no signal; that silence is the whole reason U9
 * exists. The reasoning is recorded rather than deleted so a future reader can see that the
 * approval coupling was removed on purpose, not overlooked.
 *
 * What did NOT change: a workspace that has confirmed nothing still gets `HOUSE_DEFAULT_CONSTRAINTS`
 * (both `forbid*` FALSE). Liveness moves what a client's OWN declaration says; it never holds a
 * client to a rule it never agreed to.
 *
 * The trade is that no generation seam reads the guideline's structured payload today — the one
 * existing loader (`loadApprovedEditorialGuideline`) selects only the rendered snapshots
 * (`rendered_generation_markdown`, falling back to `rendered_markdown` for pre-U16 approvals),
 * which cannot carry a structured declaration. So this loader is net-new and each seam gains a
 * query.
 *
 * OQ3, RESOLVED: THE KEY NAMES THE PATTERN, NEVER A RATE
 * -----------------------------------------------------
 * The question was whether a declaration should be able to say "em dashes, but at most N per 1,000
 * words". It cannot, and the reason is a Key Decision rather than a mechanism: the declared-style
 * decision was taken "over an unconditional ban AND over a rate cap", so a per-client rate is out of
 * scope by construction. Em dashes still need a rate — the rule carries one GLOBALLY (a lone dash is
 * punctuation, clusters are the tell), which is a property of the rule, not of the client.
 *
 * R27 AND R11 ARE DIFFERENT CONTROLS AND ONLY ONE IS AN APPROVED ACT
 * ------------------------------------------------------------------
 * The kill switch answers a masthead complaint in ONE action, on the next generation, with no
 * approval cycle. The per-pattern declaration is the durable follow-up. They live in the same
 * payload because that is where the workspace's editorial state is; they are read separately
 * because a disabled filter must not require anyone to know which pattern caused the complaint.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { getCurrentLiveVersion } from '../../clients/editorial-guideline-persistence'
import { PATTERN_IDS, isPatternId, patternById, type PatternId, type Surface } from './catalogue'
import { SHIPPED_SLOP_CONFIG, patternIdsFor, type SlopFilterConfig } from './config'

/** The key this feature owns inside `editorial_guideline_versions.json_payload`. */
export const SLOP_FILTER_PAYLOAD_KEY = 'slop_filter'

export interface SlopFilterDeclaration {
  /** R27 — disable every rule for this workspace, effective next generation. */
  readonly disabled?: boolean
  /** R11 — patterns this masthead declares as its own house style. Pattern ids, never rates. */
  readonly declared_patterns?: readonly string[]
}

export class UnknownDeclaredPatternError extends Error {
  constructor(readonly unknown: readonly string[]) {
    super(`editorial guideline declares unknown slop pattern id(s): ${unknown.join(', ')}`)
    this.name = 'UnknownDeclaredPatternError'
  }
}

/**
 * Narrow a payload's `slop_filter` key.
 *
 * A declaration naming a pattern the catalogue does not carry THROWS. Dropping it silently is the
 * failure this repo has shipped before: the operator sees an approved declaration, the filter never
 * honours it, and the only symptom is output that still carries the tell they asked to keep.
 */
export function parseDeclaration(payload: unknown): SlopFilterDeclaration {
  const raw = (payload as Record<string, unknown> | null | undefined)?.[SLOP_FILTER_PAYLOAD_KEY]
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${SLOP_FILTER_PAYLOAD_KEY} must be an object`)
  }
  const value = raw as Record<string, unknown>
  const declared = value.declared_patterns
  if (declared !== undefined && !Array.isArray(declared)) {
    throw new Error(`${SLOP_FILTER_PAYLOAD_KEY}.declared_patterns must be an array`)
  }
  const patterns = (declared ?? []).map((p) => String(p))
  const unknown = patterns.filter((p) => !isPatternId(p))
  if (unknown.length > 0) throw new UnknownDeclaredPatternError(unknown)
  return {
    ...(typeof value.disabled === 'boolean' ? { disabled: value.disabled } : {}),
    declared_patterns: mirrorEmojiDeclaration(patterns),
  }
}

/**
 * ENG-447 (KTD7) — declaring either emoji id declares both.
 *
 * The catalogue used to carry ONE emoji rule, scoped to headings. A masthead that declared
 * `emoji-in-heading` was saying "we use emoji", at a time when that was the only emoji statement
 * available to them. Honouring the letter of that payload after the split would silently WITHDRAW
 * the body half of an exemption the client already holds — the filter would start editing prose
 * they had explicitly told us to leave alone, and nothing in the payload or the record would
 * explain why.
 *
 * Mirrored HERE rather than in `resolveRuleSet` so the change record's `declaredPatterns` lists
 * both ids. The record is what staff read when a client complains, and it has to show what was
 * actually exempted rather than what the payload happened to spell.
 *
 * Bidirectional, because the statement is symmetric: `emoji-anywhere` is the broader claim and
 * plainly covers headings too.
 */
function mirrorEmojiDeclaration(patterns: readonly string[]): string[] {
  const out = new Set(patterns)
  if (out.has('emoji-in-heading') || out.has('emoji-anywhere')) {
    out.add('emoji-in-heading')
    out.add('emoji-anywhere')
  }
  return [...out]
}

export interface ResolvedRuleSet {
  /** The patterns that will actually be scanned for. */
  readonly patternIds: readonly PatternId[]
  /** Patterns removed because this masthead declared them (R11). */
  readonly declared: readonly PatternId[]
  /** True when R27's kill switch is on: nothing scans, nothing edits. */
  readonly disabled: boolean
  /**
   * R10 — regions this rule set may never touch, whatever the declaration says. Carried on the
   * resolved set so a seam that never imports the catalogue still cannot lose the carve-out.
   */
  readonly unconditionalProtections: readonly string[]
}

/**
 * R11–R13, R15, R16, R27 in one function.
 *
 * Order matters and is asserted: the kill switch wins over everything, the surface narrowing
 * happens before the declaration is applied (so a spoken surface never even considers a reader-only
 * declaration), and R10's carve-out survives both.
 */
export function resolveRuleSet(params: {
  surface: Surface
  declaration?: SlopFilterDeclaration
  config?: SlopFilterConfig
}): ResolvedRuleSet {
  const config = params.config ?? SHIPPED_SLOP_CONFIG
  const declaration = params.declaration ?? {}
  const forSurface = patternIdsFor(config, params.surface)

  if (declaration.disabled) {
    return { patternIds: [], declared: [], disabled: true, unconditionalProtections: [] }
  }

  const declaredSet = new Set(
    (declaration.declared_patterns ?? []).filter(isPatternId).map((p) => p as PatternId),
  )
  const patternIds = forSurface.filter((id) => !declaredSet.has(id))
  const declared = forSurface.filter((id) => declaredSet.has(id))

  // R10 over R13: a declaration cannot reach a pattern's unconditional protections, and neither can
  // the absence of one. They ride the resolved set even for a DECLARED pattern, because the
  // declaration exempts the pattern from firing at all — it never licenses touching the region.
  const unconditionalProtections = Array.from(
    new Set(PATTERN_IDS.flatMap((id) => patternById(id).unconditionalProtections ?? [])),
  )

  return { patternIds, declared, disabled: false, unconditionalProtections }
}

/**
 * Load a workspace's declaration from its CURRENT SAVED guideline version.
 *
 * The workspace id must come from server-owned state — the run or output row's
 * `client_workspace_id` — never from a request field. This function takes an id and a service
 * client and does not authorize; the SEAM authorizes, under `resolveWorkspaceActor()`'s single
 * predicate, before it gets here.
 *
 * ─── ENG-404 U9 (KD7, KTD7): this used to read the APPROVED version. It no longer does. ───
 *
 * A draft's declaration used to be invisible here by construction, which is the behaviour KD7
 * deliberately reverses: an operator who edited a declaration and did not re-approve got no effect
 * and no signal. The declaration now arms from the latest saved version.
 *
 * What has NOT changed, and must not: a workspace that has confirmed nothing still gets
 * `HOUSE_DEFAULT_CONSTRAINTS` (both `forbid*` FALSE). Liveness moves what a client's OWN declaration
 * says; it never holds a client to a rule it never agreed to.
 */
export async function loadWorkspaceDeclaration(
  client: SupabaseClient,
  workspaceId: string,
): Promise<SlopFilterDeclaration> {
  const version = await getCurrentLiveVersion(client, { workspaceId })
  if (!version) return {}
  return parseDeclaration(version.json_payload)
}
