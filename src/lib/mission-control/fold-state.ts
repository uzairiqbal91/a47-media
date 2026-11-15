/**
 * Which launchpad folds a person left open, remembered per person per device.
 *
 * Per USER, not just per browser: two staff sharing a machine should not inherit each other's open
 * sections, and the key carries the user id so switching accounts switches state rather than
 * blending it.
 *
 * `localStorage` is the right store here and not a database column: this is a per-device convenience
 * ("I work out of Needs you on my phone and out of the grid at my desk"), not a preference anyone
 * would expect to follow them. It is also allowed to be wrong — every read is guarded and every
 * failure degrades to "all folds closed", which is the same state a first-time visitor gets.
 *
 * EVERY function here is SSR-safe and never throws. Safari in private mode throws on `localStorage`
 * access itself, not just on write, so the guard is a try/catch and not a `typeof window` check
 * alone. A page that 500s because someone's browser will not remember an accordion is a worse
 * product than one that forgets.
 */

export const FOLD_IDS = ['needs-you', 'onboarding', 'test-clients', 'self-serve-brands', 'platform-alerts'] as const

export type FoldId = (typeof FOLD_IDS)[number]

function keyFor(userId: string): string {
  return `a47.missionControl.folds.${userId}`
}

/**
 * Read the remembered open folds. Returns `[]` — everything closed — for a first visit, an
 * unreadable store, or stored junk.
 *
 * Unknown ids are dropped rather than passed through: a fold id that no longer exists would sit in
 * the accordion's controlled value forever, and a value the accordion cannot match is a value it can
 * never clear.
 */
export function readFoldState(userId: string): FoldId[] {
  try {
    const raw = window.localStorage.getItem(keyFor(userId))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id): id is FoldId => FOLD_IDS.includes(id as FoldId))
  } catch {
    return []
  }
}

/** Persist the open folds. A failure is silent by design — see the module note. */
export function writeFoldState(userId: string, open: readonly string[]): void {
  try {
    const valid = open.filter((id): id is FoldId => FOLD_IDS.includes(id as FoldId))
    window.localStorage.setItem(keyFor(userId), JSON.stringify(valid))
  } catch {
    // Quota exceeded, private mode, storage disabled. The folds still work for this visit.
  }
}
