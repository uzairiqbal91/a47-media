/**
 * ENG-126 U3 — the per-seam ceiling table (R26).
 *
 * R26: "Structural rewrites per piece are capped at a named constant, and the cap multiplied by the
 * per-call timeout fits inside the SMALLEST residual budget across every seam in R14."
 *
 * RESIDUAL, NOT CEILING. The number that matters is not a route's `maxDuration` — it is that
 * ceiling MINUS the pre-filter work already spent on the path, because the filter runs after a
 * generation call that has itself consumed most of it. A cap sized against the raw ceiling is a cap
 * sized against time that was already spent.
 *
 * CEILINGS ARE OWNED BY ENTRY ROUTES, NOT BY LIBRARY MODULES. `maxDuration` is a Next.js route
 * export; the four script seams are libraries and cannot declare one. Two paths have no owning
 * route ceiling at all and take an explicit IN-FILTER deadline instead:
 *
 *   - agent-video, which reaches the filter through the durable runtime. `registration.timeoutMs`
 *     is NOT the same guarantee: it is enforced only on the isolated-executor HTTP path, and the
 *     default embedded topology does not read it. The plan is explicit that this seam's ceiling is
 *     UNDECLARED, so treating it as 300s would be inventing a bound.
 *   - the podcast route, whose script generation runs in a DETACHED continuation after the
 *     response has returned. A `maxDuration` there governs the handler, not the work.
 *
 * ONE CAP SERVES ALL SIX, SIZED BY THE TIGHTEST RESIDUAL. Six caps would be six chances for the
 * seam in front of you to be the one you sized against.
 */

/** Every seam R14 names. A seam missing from this union cannot be added to the table by accident. */
export type SeamId =
  | 'pipeline-text'
  | 'pipeline-audio'
  | 'carousel'
  | 'graphic-storyboard'
  | 'story-studio-script'
  | 'agent-video-script'
  | 'reels-voiceover'
  | 'podcast-script'

export interface SeamCeiling {
  readonly seam: SeamId
  /** The route that declares the ceiling, or `null` when no route on the path declares one. */
  readonly owningRoute: string | null
  /** The declared `maxDuration`, in ms. `null` when the owning route declares none. */
  readonly declaredCeilingMs: number | null
  /** Measured or budgeted pre-filter work on this path, in ms — what the ceiling has already spent. */
  readonly preFilterSpendMs: number
  /**
   * What the filter actually has. For a seam with a declared ceiling this is the remainder; for a
   * seam without one it is an explicit in-filter deadline, which is a promise this module makes
   * rather than one a route makes.
   */
  readonly residualBudgetMs: number
  /** True when `residualBudgetMs` is an in-filter deadline rather than a route's remainder. */
  readonly inFilterDeadline: boolean
  readonly note: string
}

export const SEAM_CEILINGS: readonly SeamCeiling[] = [
  {
    seam: 'pipeline-text',
    owningRoute: 'src/app/api/runs/[id]/generate/route.ts',
    declaredCeilingMs: 300_000,
    preFilterSpendMs: 180_000,
    residualBudgetMs: 120_000,
    inFilterDeadline: false,
    note: 'Generation plus the placeholder strip run before the filter; the Sources append runs after.',
  },
  {
    seam: 'pipeline-audio',
    owningRoute: 'src/app/api/runs/[id]/generate/route.ts',
    declaredCeilingMs: 300_000,
    preFilterSpendMs: 180_000,
    residualBudgetMs: 120_000,
    inFilterDeadline: false,
    note: 'Shares the text seam’s insertion point; the format fork decides which rule set it gets.',
  },
  {
    seam: 'carousel',
    owningRoute: 'src/app/api/runs/[id]/generate/route.ts',
    declaredCeilingMs: 300_000,
    preFilterSpendMs: 200_000,
    residualBudgetMs: 100_000,
    inFilterDeadline: false,
    note: 'Carousel generation is the longest pre-filter leg on the pipeline path.',
  },
  {
    seam: 'graphic-storyboard',
    owningRoute: 'src/app/api/runs/[id]/storyboard/route.ts',
    declaredCeilingMs: null,
    preFilterSpendMs: 0,
    residualBudgetMs: 45_000,
    inFilterDeadline: true,
    note: 'The storyboard route declares no maxDuration (a known P2). Until it does, the filter carries its own deadline rather than assuming Vercel’s default.',
  },
  {
    seam: 'story-studio-script',
    owningRoute: 'src/app/api/story/[id]/narration/route.ts',
    declaredCeilingMs: 300_000,
    preFilterSpendMs: 240_000,
    residualBudgetMs: 60_000,
    inFilterDeadline: false,
    note: 'Filtered before synthesis and before the shorten-to-fit loop, so the fit loop still owns the tail.',
  },
  {
    seam: 'agent-video-script',
    owningRoute: null,
    declaredCeilingMs: null,
    preFilterSpendMs: 0,
    residualBudgetMs: 45_000,
    inFilterDeadline: true,
    note: 'Reached through the durable runtime. registration.timeoutMs is enforced only on the isolated-executor HTTP path and the embedded executor does not read it, so this seam’s enclosing ceiling is UNDECLARED, not 300s.',
  },
  {
    seam: 'reels-voiceover',
    owningRoute: 'src/app/api/reels/generate/route.ts',
    declaredCeilingMs: 300_000,
    preFilterSpendMs: 240_000,
    residualBudgetMs: 60_000,
    inFilterDeadline: false,
    note: 'Script generation precedes the filter; b-roll and synthesis follow it.',
  },
  {
    seam: 'podcast-script',
    owningRoute: null,
    declaredCeilingMs: null,
    preFilterSpendMs: 0,
    residualBudgetMs: 45_000,
    inFilterDeadline: true,
    note: 'Script generation runs in a detached continuation AFTER the response returns, so the route’s maxDuration governs the handler and not this work.',
  },
]

/** The tightest residual across every seam — the one R26's cap must fit inside. */
export function smallestResidualBudgetMs(): number {
  return Math.min(...SEAM_CEILINGS.map((s) => s.residualBudgetMs))
}

/** Throws for a seam absent from the table: a seam without a budget must fail, never default. */
export function ceilingFor(seam: SeamId): SeamCeiling {
  const found = SEAM_CEILINGS.find((s) => s.seam === seam)
  if (!found) throw new Error(`seam ${seam} has no ceiling-table row — R26 has nothing to size against`)
  return found
}
