/**
 * §15 KTD6 — the two-switch kill flag for the whole compliance chain, and it DEFAULTS ON.
 *
 * ─── WHY THIS DEFAULTS ON WHERE ITS NEIGHBOUR DEFAULTS OFF ───
 *
 * `isConstraintEnforcementEnabledForWorkspace` is the closest thing in this codebase and it fails
 * CLOSED on both halves — unset means no enforcement. That is correct THERE and wrong here, and
 * the constraint switch's own source states the rule:
 *
 *   a switch guarding an EDIT defaults OFF, because silence should change nothing;
 *   a switch guarding a REFUSAL defaults ON, because silence must still protect.
 *
 * This flag guards a refusal. An unset variable — a missed Vercel setting, a new preview
 * environment, a fresh deploy target — must not silently mean "publish every §15 violation". So
 * BOTH halves default permissive-to-the-gate: the enable flag follows `CLAIM_CHECK_ENABLED`
 * (enabled unless explicitly a falsy string), and an unset workspace list means EVERY workspace,
 * which is also what R17 asks for — live fleet-wide from the first deploy.
 *
 * ─── WHY IT GATES THREE THINGS TOGETHER, NOT JUST THE BLOCK ───
 *
 * The same flag switches off the JUDGE, the REPAIR and the BLOCK. Gating only the block would
 * leave a falsely-flagged article still being rewritten by a model, with the operator's only lever
 * doing nothing about the thing they actually wanted stopped. The false-flag rate on prose rules is
 * unmeasured; this flag is the mitigation, and a mitigation that does not reach the prose is not
 * one.
 *
 * ─── TURNING IT OFF NEEDS A REDEPLOY ───
 *
 * It needs no CODE change. On Vercel an environment change takes effect on the next deployment, so
 * "flip the env" is a redeploy, not an instant. That is the honest claim; an earlier draft said it
 * took effect immediately.
 */

/** The spelling that permits every workspace. Deliberately typed, never a default and never ''. */
export const GUIDELINE_ENFORCEMENT_ALL_WORKSPACES = '*'

/** Enabled unless `GUIDELINE_ENFORCEMENT_ENABLED` is explicitly a falsy string. Default ON. */
export function isGuidelineEnforcementEnabled(): boolean {
  const v = process.env.GUIDELINE_ENFORCEMENT_ENABLED
  if (v == null) return true
  const s = v.trim().toLowerCase()
  return !(s === 'false' || s === '0' || s === 'off' || s === 'no')
}

/**
 * Is the §15 chain live for this workspace?
 *
 * The workspace list borrows the constraint switch's SHAPE — comma-separated ids, `*` for all,
 * and a refusal when `*` is mixed with explicit ids, because a list nobody meant to write should
 * not quietly promote a scoped enablement to the fleet. What it does NOT borrow is the default: an
 * unset or empty list here means EVERY workspace.
 *
 * A NULL workspace id is self-serve content, which has no client §15 to enforce. It resolves
 * `not_applicable` upstream and never reaches a rule set, so returning true here costs nothing and
 * keeps this predicate about the FLAG rather than about the content.
 */
export function isGuidelineEnforcementEnabledForWorkspace(
  workspaceId: string | null | undefined,
): boolean {
  if (!isGuidelineEnforcementEnabled()) return false

  const raw = process.env.GUIDELINE_ENFORCEMENT_WORKSPACES
  if (raw == null || raw.trim() === '') return true

  const permitted = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (permitted.length === 0) return true

  if (permitted.includes(GUIDELINE_ENFORCEMENT_ALL_WORKSPACES)) {
    if (permitted.length === 1) return true
    console.error(
      '[guideline-enforcement] GUIDELINE_ENFORCEMENT_WORKSPACES mixes the * wildcard with explicit '
        + 'ids. Refusing to narrow on a value nobody meant to write; enforcing everywhere. '
        + 'Use * alone, or list ids alone.',
    )
    return true
  }

  // An explicit list was set: it means what it says, on a switch whose OTHER states are all "on".
  // Someone typed these ids deliberately, and honouring them is the only reason to allow the list.
  if (typeof workspaceId !== 'string' || workspaceId.trim() === '') return true
  return permitted.includes(workspaceId.trim())
}
