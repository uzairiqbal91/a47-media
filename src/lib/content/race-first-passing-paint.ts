/**
 * ENG-848 (A8) — several paints of ONE picture at once; keep the first that passes its check.
 *
 * Written for the Graphic's first pass (`render-graphic.ts`: two candidates of the same plan, the
 * word check decides) and reused by the painted carousel's slow-slide hedge (ENG-860,
 * `carousel-paint-hedge.ts`: a second paint of a slide that is still painting, the ENG-712
 * safe-area gate decides). Its own module so the carousel painter can reach it without importing
 * the Graphic renderer, which itself imports the carousel painter.
 */
import { GraphicModerationError } from '@/lib/ai/generate-graphic-image'

/** What a candidate's check answered — the only part of an attempt the race reads. */
export type PaintCheckStatus = 'match' | 'mismatch' | 'unavailable'

/** One candidate, as it settled before the decision. */
export type GraphicCandidateOutcome<A> =
  | { candidate: number; status: 'painted'; attempt: A }
  | { candidate: number; status: 'failed'; error: unknown }

/**
 * ENG-848 (A8) — run `candidates` paints at once; keep the first whose check passes.
 *
 * The rules, each the single-paint rule it replaces:
 *  - A candidate whose check is `match` wins at once; the others are abandoned (their provider calls
 *    finish upstream and are ignored — `paint` is told, so it skips its normalise and check). An
 *    abandoned candidate answers `null`.
 *  - A MODERATION REFUSAL from any candidate, before a winner, fails the picture as a refusal —
 *    exactly as a refused single paint did. The sibling is NOT kept: its ladder may have reached
 *    another model, and taking a second paint's "yes" after a "no" is the provider-shopping the
 *    ladder refuses (PR #898). A refusal after a winner is irrelevant: the winner never saw it.
 *  - With no `match`, once every candidate has settled: the first whose check was `unavailable`
 *    ships (a single paint whose check was unavailable shipped without a redraw); else the first
 *    `mismatch` is the kept attempt and the caller decides what a mismatch becomes, as before.
 *  - Every candidate failed on availability: the first failure is thrown, as a single paint threw.
 */
export async function raceFirstPassingPaint<A extends { check: { status: PaintCheckStatus } }>(params: {
  candidates: number
  paint: (candidate: number, abandoned: () => boolean) => Promise<A | null>
}): Promise<{ kept: A; settled: Array<GraphicCandidateOutcome<A>> }> {
  const settled: Array<GraphicCandidateOutcome<A>> = []
  let decided = false
  const abandoned = () => decided
  return await new Promise((resolve, reject) => {
    let remaining = params.candidates
    const finishIfAllSettled = () => {
      remaining -= 1
      if (remaining > 0 || decided) return
      decided = true
      const painted = settled.flatMap((outcome) => (outcome.status === 'painted' ? [outcome.attempt] : []))
      const kept = painted.find((attempt) => attempt.check.status === 'unavailable')
        ?? painted.find((attempt) => attempt.check.status === 'mismatch')
      if (kept) {
        resolve({ kept, settled })
        return
      }
      const firstFailure = settled.find((outcome) => outcome.status === 'failed')
      reject(firstFailure?.status === 'failed' ? firstFailure.error : new Error('no graphic candidate painted'))
    }
    for (let candidate = 1; candidate <= params.candidates; candidate++) {
      // Started in the same tick: the candidates run concurrently by construction.
      Promise.resolve()
        .then(() => params.paint(candidate, abandoned))
        .then((attempt) => {
          if (decided) return
          if (attempt) {
            settled.push({ candidate, status: 'painted', attempt })
            if (attempt.check.status === 'match') {
              decided = true
              resolve({ kept: attempt, settled })
              return
            }
          }
          finishIfAllSettled()
        }, (error: unknown) => {
          if (decided) return
          settled.push({ candidate, status: 'failed', error })
          if (error instanceof GraphicModerationError) {
            decided = true
            reject(error)
            return
          }
          finishIfAllSettled()
        })
    }
  })
}
