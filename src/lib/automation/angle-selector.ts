/**
 * Angle selection for automation runs.
 *
 * The angle generator (`GENERATE_ANGLES`) already reads the full House Lens and brand context,
 * scores each angle's `lens_alignment` and marks one `is_recommended`. A second model call that
 * re-read the lens to pick again agreed with that recommendation on 97% of 1,614 production runs
 * (30 days to 2026-09-25) at ~5,200 prompt tokens a call, and 3 in 4 of its answers hit the token
 * cap (ENG-795). So the pick is read from the generator's own judgement, with no model call.
 */

const ALIGNMENT_RANK: Record<string, number> = { strong: 3, moderate: 2, weak: 1 }
const ENGAGEMENT_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 }

type AngleLike = {
  is_recommended?: unknown
  lens_alignment?: { score?: unknown }
  engagement_potential?: { level?: unknown }
}

function rank(table: Record<string, number>, value: unknown): number {
  return typeof value === 'string' ? table[value.toLowerCase()] ?? 0 : 0
}

/**
 * Returns the zero-based index of the angle to write: the generator's recommended angle, else the
 * one it scored best for lens alignment (engagement breaks ties, then menu order).
 */
export function selectBestAngle(anglesContent: any): number {
  const angleMenu = anglesContent?.angle_menu || anglesContent
  const angles: AngleLike[] = Array.isArray(angleMenu) ? angleMenu : []

  if (angles.length === 0) {
    throw new Error('No angles available to select from')
  }

  const recommended = angles.findIndex((angle) => angle?.is_recommended === true)
  if (recommended >= 0) return recommended

  let best = 0
  let bestScore = -1
  angles.forEach((angle, index) => {
    const score =
      rank(ALIGNMENT_RANK, angle?.lens_alignment?.score) * 10 +
      rank(ENGAGEMENT_RANK, angle?.engagement_potential?.level)
    if (score > bestScore) {
      best = index
      bestScore = score
    }
  })
  return best
}
