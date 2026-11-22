/**
 * ENG-2244 — what a graphic ladder (`generateGraphicImage`) reports about where its time went, on its
 * result and on the error it throws. Its own module (no image stack), so a renderer can read a failed
 * ladder's report without importing the ladder.
 */
import type { GraphicModel } from './graphic-ladder-limits'

/**
 * ENG-806 — each rung the ladder reached, in order, with its wall time (a rung's time includes waiting
 * for the shared references), and how long the references took on their own. Timing only.
 */
export interface GraphicLadderTimings {
  referencesMs: number | null
  rungs: Array<{ model: GraphicModel; ms: number; outcome: 'painted' | 'failed' | 'skipped' }>
}

/**
 * The full reference set missed its share of the budget and the picture was painted from the smaller
 * set the caller named (`reducedReferences`), prepared again without style descriptions. `from` /
 * `to`: how many references each set had.
 */
export interface ReferencesReduced {
  from: number
  to: number
}

/**
 * Where a ladder that THREW spent its time, so a slide that went to the template still says how long
 * its references took. `referencesUnfinishedAfterMs`: the references were still being prepared this
 * long after they started when the ladder gave up (null when they finished or never started).
 */
export interface GraphicLadderReport {
  timings: GraphicLadderTimings
  referencesUnfinishedAfterMs: number | null
  referencesReduced?: ReferencesReduced
}

/** The report a ladder failure carries, or undefined (not a ladder error). */
export function graphicLadderReportOf(error: unknown): GraphicLadderReport | undefined {
  const report = (error as { ladderReport?: unknown } | null)?.ladderReport
  return report && typeof report === 'object' ? report as GraphicLadderReport : undefined
}

/** The error, carrying `report` (not enumerable: it never reaches a message or a serialised record). */
export function withLadderReport<E>(error: E, report: GraphicLadderReport): E {
  if (error && typeof error === 'object') {
    try {
      Object.defineProperty(error, 'ladderReport', { value: report, enumerable: false, configurable: true, writable: true })
    } catch {
      // A frozen error keeps no report; the record then has none, as before.
    }
  }
  return error
}
