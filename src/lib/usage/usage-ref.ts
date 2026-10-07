/**
 * ENG-1142 — charge refs. Every usage charge records its weekly/extra split under a ref
 * (`usage_charges`), and a refund finds the split by the same ref, so it goes back to the bucket
 * it came from. `deduct_credits` derives its ref in SQL: the media request if it has one
 * ('mr:<id>'), else its dedupe id ('dd:<id>'). A refund that cannot be tied to the charge by a
 * generation id must pass the same ref as `p_usage_ref`.
 */
export function dedupeUsageRef(dedupeId: string): string {
  return `dd:${dedupeId}`
}

export function mediaRequestUsageRef(mediaRequestId: string): string {
  return `mr:${mediaRequestId}`
}
