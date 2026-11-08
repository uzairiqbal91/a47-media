/** How long a charge stays held when the vendor has no job we can read. Then refund once. */
export const ABSENT_JOB_GRACE_MS = 15 * 60 * 1000

/** True once `createdAt` is at least the grace window old. An unreadable time stays held. */
export function absentJobGraceElapsed(createdAt: string, now = Date.now()): boolean {
  const created = Date.parse(createdAt)
  if (!Number.isFinite(created)) return false
  return now - created >= ABSENT_JOB_GRACE_MS
}
