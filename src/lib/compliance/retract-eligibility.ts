/**
 * When a regulated piece may be offered Retract. Matches `retractPiece` — any other
 * compliance status is an illegal transition (HTTP 409), so the button must not appear
 * for `publishing` or `approved`.
 *
 * "Socially live with such a piece" is the same gate: a completed social post does not make
 * Retract legal unless the bound compliance piece is already in a retractable status.
 */

export const RETRACTABLE_PIECE_STATUSES = [
  'published',
  'partially_published',
  'publish_failed',
] as const

export type RetractablePieceStatus = (typeof RETRACTABLE_PIECE_STATUSES)[number]

export function isRetractablePieceStatus(
  status: string | null | undefined,
): status is RetractablePieceStatus {
  return (
    status === 'published' ||
    status === 'partially_published' ||
    status === 'publish_failed'
  )
}

export function canShowRetract(args: {
  regulated?: boolean
  compliancePieceId?: string | null
  compliancePieceStatus?: string | null
  /** `false` hides the control (viewer would 403). `true` / omitted keeps it. */
  canRetract?: boolean | null
}): boolean {
  if (args.canRetract === false) return false
  if (!args.regulated || !args.compliancePieceId) return false
  // Socially-live cards stay `review_status = approved`; the bound piece status is the gate.
  return isRetractablePieceStatus(args.compliancePieceStatus)
}
