/**
 * Is this workspace live, and if not, is that expected? (U9b · R34, and U9a's R32.)
 *
 * PURE, and derived on the SERVER. Both properties are load-bearing:
 *
 * Pure, so it can be tested without a database and cannot acquire a hidden dependency on component
 * state. Server-derived, so `PipelineStepper`'s optimistic-Definitive latch (ENG-122) structurally
 * cannot reach it — that latch exists to make the UI feel instant after a promotion, and it
 * deliberately holds a belief the server has not confirmed yet. A "your workspace is live" banner
 * driven by an optimistic belief would tell an operator their client is live before it is, which is
 * the one thing this state must never do.
 *
 * ─── Why `onboarded` alone means live ───
 *
 * A workspace reads `live` on its lifecycle column, regardless of whether it holds a Definitive
 * master lens. Fourteen production workspaces are `onboarded` with no such lens — grandfathered
 * clients backfilled at the O1 migration, and personal workspaces provisioned `onboarded` outright.
 * They ARE live; their full surface is open. Requiring a lens here would tell every one of them they
 * are not, which is both false and unfixable from the UI.
 *
 * The lens only matters for the OTHER direction: a workspace that is not live while holding a
 * Definitive master lens is the failure R32 exists to surface.
 */

export type WorkspaceCompletionState =
  /** Live. The full surface is open. */
  | 'live'
  /** Not live, and nothing has been promoted yet — ordinary onboarding, render nothing. */
  | 'pending'
  /** Not live DESPITE a Definitive master lens. The unlock did not happen (R32). */
  | 'promoted_not_live'
  /**
   * Not live, and the "is it promoted?" read FAILED — we cannot tell which of the two above holds.
   * Rendering nothing would hide the recovery path behind a transient query error, which is exactly
   * the collapse `LensPredicateResult`'s `{ ok: false }` exists to prevent (KTD8).
   */
  | 'check_failed'

export interface WorkspaceCompletion {
  state: WorkspaceCompletionState
  /**
   * When the workspace went live, ISO, or null.
   *
   * Null is a real and common case: twelve production rows are `onboarded` with `onboarded_at` NULL
   * (grandfathered before the column existed, plus the reconciliation which deliberately leaves
   * `onboarded_by` unstamped). The UI must render "Live" for those, never "Live since —".
   */
  liveSince: string | null
  /** Who took it live, if known. Null for grandfathered and reconciled rows. */
  liveBy: string | null
}

export function deriveWorkspaceCompletion(input: {
  onboardingStatus: string | null | undefined
  onboardedAt: string | null
  onboardedByName: string | null
  /**
   * The scoped-definitive-master predicate's own result, NOT a boolean.
   *
   * Passing a boolean would force the caller to collapse "the read failed" into "there is none" at
   * the call site — the precise defect KTD8 names. The three-way answer is carried in so this
   * function can keep them apart.
   */
  definitiveMaster: { ok: true; present: boolean } | { ok: false }
}): WorkspaceCompletion {
  // Deliberately compares the literal rather than importing `isWorkspaceUnlocked`: that predicate is
  // the AUTHORIZATION gate, and this is a display derivation. Coupling them would mean a future
  // change to what "open the workspace" requires silently rewrites what the operator is told has
  // happened. They agree today, and they are allowed to diverge.
  const live = input.onboardingStatus === 'onboarded'

  if (live) {
    return { state: 'live', liveSince: input.onboardedAt, liveBy: input.onboardedByName }
  }
  if (!input.definitiveMaster.ok) {
    return { state: 'check_failed', liveSince: null, liveBy: null }
  }
  return {
    state: input.definitiveMaster.present ? 'promoted_not_live' : 'pending',
    liveSince: null,
    liveBy: null,
  }
}
