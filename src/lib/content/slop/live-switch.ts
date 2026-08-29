/**
 * ENG-447 (KTD2) — the platform switch that turns the anti-slop filter from a recorder into an
 * editor, and the resolver that picks a workspace's configuration from it.
 *
 * A CONJUNCTION, AND BOTH HALVES FAIL CLOSED.
 * -------------------------------------------
 * `SLOP_FILTER_LIVE_ENABLED === 'true'` AND `SLOP_FILTER_LIVE_WORKSPACES` naming the workspace.
 * Unset means OFF, and OFF means today's behaviour byte for byte: every seam resolves
 * `SHIPPED_SLOP_CONFIG`, every pattern stays detect-only, and nothing this feature adds can move a
 * character of anyone's prose.
 *
 * The polarity is the same as `CONSTRAINT_ENFORCEMENT_ENABLED`'s, deliberately and for the same
 * stated reason: a switch that guards a REFUSAL must default on, because its absence removes a
 * protection; a switch that guards an EDIT to a client's prose must default off, because its
 * absence removes only a change. This one guards an edit.
 *
 * The two-key shape is not ceremony either. `ENABLED` alone would make "turn it on for the
 * workspace that complained about it" and "turn it on for the whole fleet" the same action, and
 * ENG-447's F3 flow turns on an operator answering a client complaint in one action without first
 * having to know which rule caused it. Production sets `*` as DEPLOYED CONFIG — never a code
 * default, so the fleet-wide state is visible in the environment rather than inferred from a
 * literal nobody re-reads.
 *
 * This mirrors `isConstraintEnforcementEnabledForWorkspace` down to the wildcard refusal on
 * purpose: an operator reading one switch should not have to learn a second grammar to work the
 * other, and the two are flipped in the same incident.
 */

import { LIVE_SLOP_CONFIG, SHIPPED_SLOP_CONFIG, type SlopFilterConfig } from './config'

/**
 * Opt-in token that permits EVERY workspace. Deliberately a spelling an operator must type, never a
 * default and never the empty string: fleet enablement should be one env change rather than a code
 * change, but it may not happen by omission.
 */
export const SLOP_FILTER_LIVE_ALL_WORKSPACES = '*'

/** The first half of the switch. Only the exact string `true` (trimmed) enables. */
export function isSlopFilterLiveEnabled(): boolean {
  return process.env.SLOP_FILTER_LIVE_ENABLED?.trim() === 'true'
}

/**
 * WHICH workspaces the filter may edit — the second half, and it fails CLOSED.
 *
 * A missing workspace id is not a workspace: a path that cannot say whose prose it is holding may
 * not edit it. That is a real branch rather than a defensive one — personal runs and tests pass
 * null legitimately, and they must land on the shipped config rather than the live one.
 */
export function isSlopFilterLiveForWorkspace(workspaceId: string | null | undefined): boolean {
  if (!isSlopFilterLiveEnabled()) return false
  if (typeof workspaceId !== 'string' || workspaceId.trim() === '') return false

  const permitted = (process.env.SLOP_FILTER_LIVE_WORKSPACES ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')

  // `*` is honoured ONLY as the sole entry. Tested against the whole list it would let one stray
  // token — a shell glob that expanded, a copy-paste artifact, a half-finished edit — promote a
  // scoped enablement to the entire fleet, which is the one mistake this switch exists to make
  // impossible. A list that mixes `*` with ids is a value nobody meant to write: refuse it loudly.
  if (permitted.includes(SLOP_FILTER_LIVE_ALL_WORKSPACES)) {
    if (permitted.length === 1) return true
    console.error(
      '[slop-filter-live] SLOP_FILTER_LIVE_WORKSPACES mixes the * wildcard with explicit ids; refusing to edit. Use * alone, or list ids alone.',
    )
    return false
  }

  const wanted = workspaceId.trim()
  if (permitted.includes(wanted)) return true

  // A near-miss is worth a line in the log. A typo'd id and a deliberate scope decision produce the
  // SAME record, so without this an operator who mistyped one character sees a silent no-op that
  // looks exactly like the enablement working as intended.
  if (permitted.length > 0) {
    console.warn(
      `[slop-filter-live] enabled, but workspace ${wanted} is not in SLOP_FILTER_LIVE_WORKSPACES (${permitted.length} listed); recording only.`,
    )
  }
  return false
}

/**
 * The one place a seam turns a workspace id into a configuration.
 *
 * Resolved ONCE at seam entry and threaded down, never re-read per field: the answer is a property
 * of the workspace, and a multi-field artifact that resolved it per slide could in principle
 * straddle a deploy and write one record under each config name.
 */
export function resolveSlopFilterConfig(workspaceId: string | null | undefined): SlopFilterConfig {
  return isSlopFilterLiveForWorkspace(workspaceId) ? LIVE_SLOP_CONFIG : SHIPPED_SLOP_CONFIG
}
