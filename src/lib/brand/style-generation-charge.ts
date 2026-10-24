/**
 * ENG-1543 — hold one set with the ENG-1541 helpers, paint, then settle or refund.
 * The painter is not called when the hold does not go through.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  beginStyleSetCharge,
  finishStyleSetCharge,
  type StyleSetBegun,
  type StyleSetFinished,
} from '@/lib/usage/style-set-billing'

export type StylePaintOutcome = 'painted' | 'failed' | 'unknown'

export interface ChargedPaintResult {
  outcome: StylePaintOutcome
  costUsd?: number
  costComplete?: boolean
}

export async function runChargedPaint(
  service: SupabaseClient,
  input: {
    workspaceId: string
    actorUserId: string
    generationId: string
    variationId: string
    letter: string
    version: number
    runOnA47?: boolean
    now?: number
    costUsd?: number
    costComplete?: boolean
  },
  paint: () => Promise<StylePaintOutcome | ChargedPaintResult>,
): Promise<StyleSetBegun | StyleSetFinished> {
  const begun = await beginStyleSetCharge(service, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
    generationId: input.generationId,
    variationId: input.variationId,
    runOnA47: input.runOnA47,
    now: input.now,
  })
  if (!begun.ok) return begun
  let painted: ChargedPaintResult
  try {
    const result = await paint()
    painted = typeof result === 'string' ? { outcome: result } : result
  } catch {
    painted = { outcome: 'failed' }
  }
  return finishStyleSetCharge(service, {
    charge: begun.charge,
    variationId: input.variationId,
    letter: input.letter,
    version: input.version,
    result: painted.outcome,
    costUsd: painted.costUsd ?? input.costUsd,
    costComplete: painted.costComplete ?? input.costComplete,
  })
}
