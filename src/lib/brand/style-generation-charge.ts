/**
 * ENG-1543 — hold one set with the ENG-1541 helpers, paint, then settle or refund.
 * The painter is not called when the hold does not go through.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { classifyImageError, classifyImageErrorMessage } from '@/lib/ai/image-failure-class'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import {
  beginStyleSetCharge,
  finishStyleSetCharge,
  type StyleSetBegun,
  type StyleSetFinished,
} from '@/lib/usage/style-set-billing'

export type StylePaintOutcome = 'painted' | 'failed' | 'unknown'

/** Sentences this repo writes for a definite local failure. A provider's words never reach here. */
const LOCAL_PAINT_FAILURE = /could not store a slide|The preview tried|no approved piece|The option was not found|is no longer on the A47 team|can no longer make style sets for this brand/i
/** The ladder's note for a rung it never started: no request went out on that rung. */
const RUNG_SKIPPED = /skipped: out of time budget/

/**
 * The step ran out of its own time before the next slide. Not a paint outcome: the charge stays
 * held and the step throws, so Workflow DevKit runs it again and the stored slides are skipped.
 */
export class StylePaintNeedsAnotherAttempt extends Error {
  constructor(message = 'style generations: out of step time, the next attempt carries on') {
    super(message)
    this.name = 'StylePaintNeedsAnotherAttempt'
  }
}

function ladderRungs(error: unknown): Array<{ error: string }> | null {
  const rungs = (error as { fellBackFrom?: unknown } | null)?.fellBackFrom
  return Array.isArray(rungs) ? rungs.filter((rung): rung is { error: string } => typeof rung?.error === 'string') : null
}

function mayHavePainted(errorClass: string): boolean {
  return errorClass === 'timeout' || errorClass === 'fetch_failed' || errorClass === 'http_5xx' || errorClass === 'unknown'
}

/** A rung that ran and may have been billed without answering: a timeout, a transport error, a 5xx. */
export function rungsMayHavePainted(rungs: ReadonlyArray<{ error: string }>): boolean {
  return rungs.some((rung) => !RUNG_SKIPPED.test(rung.error) && mayHavePainted(classifyImageErrorMessage(rung.error).errorClass))
}

/**
 * Slide-0 timeout after the vendor request went out is unknown (we cannot tell if it painted).
 * A definite local or refusal error is failed even after a later slide already returned bytes.
 * For the image ladder every rung that ran counts, not only the last: a timeout on GPT Image followed
 * by a fast 400 from Seedream is still a request we cannot account for.
 */
export function classifyStylePaintFailure(
  error: unknown,
  flags: { sawBytes: boolean; sentVendor: boolean },
): StylePaintOutcome {
  const rungs = ladderRungs(error)
  if (rungs) {
    if (rungsMayHavePainted(rungs) && (flags.sentVendor || flags.sawBytes)) return 'unknown'
  }
  const message = error instanceof Error ? error.message : String(error)
  if (!rungs && LOCAL_PAINT_FAILURE.test(message)) return 'failed'
  const { errorClass } = classifyImageError(error)
  switch (errorClass) {
    case 'timeout':
    case 'fetch_failed':
    case 'http_5xx':
    case 'unknown':
      return flags.sentVendor || flags.sawBytes ? 'unknown' : 'failed'
    case 'moderation':
    case 'http_4xx':
    case 'invalid_response':
    case 'out_of_budget':
      return 'failed'
    default:
      return flags.sawBytes ? 'unknown' : 'failed'
  }
}

/**
 * Cost per vendor call. A paint must report its own figure for the set to settle at cost; a side
 * call (face scan, word check) adds what it reports, and only a word check that answered must report.
 */
export function createStylePaintCostTally(workspaceId: string) {
  const calls: Array<{ costs: number[]; required: boolean; unaccounted: boolean }> = []
  const open = (required: boolean) => {
    const entry = { costs: [] as number[], required, unaccounted: false }
    calls.push(entry)
    const attribution: CostAttribution = { workspaceId, onCost: (usd) => { entry.costs.push(usd) } }
    return {
      attribution,
      require() { entry.required = true },
      /** A rung before the one that answered may have been billed without reporting (a timeout). */
      unaccounted() { entry.unaccounted = true },
    }
  }
  return {
    paint: () => open(true),
    side: () => open(false),
    totalUsd: () => calls.reduce((sum, call) => sum + call.costs.reduce((own, cost) => own + cost, 0), 0),
    painted: () => calls.some((call) => call.required),
    complete: () => calls.every((call) => !call.unaccounted && (!call.required || call.costs.length > 0)),
  }
}
export type StylePaintCostTally = ReturnType<typeof createStylePaintCostTally>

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
  } catch (error) {
    // Out of step time: leave the hold as it is for the step's next attempt.
    if (error instanceof StylePaintNeedsAnotherAttempt) throw error
    // The painter did not say whether a vendor request went out: treat ambiguous errors as unknown.
    painted = { outcome: classifyStylePaintFailure(error, { sawBytes: false, sentVendor: true }) }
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
