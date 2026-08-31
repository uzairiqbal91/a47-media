/**
 * §15 U8 — what a verdict becomes when the body it judged is replaced (ENG-392).
 *
 * The unit shipped in 2026-08 with a long docstring, ZERO callers and ZERO tests, so
 * `stale_after_violation` was a value four surfaces read and nothing could write. These are the
 * tests it never had; the route seam that finally calls it is covered in the edit-text suite.
 *
 * The asymmetry below is the whole unit, and both halves have a named failure behind them:
 * collapsing `violated` to NULL is a publish bypass cheaper than the clearance path, and leaving a
 * `compliant` verdict in place is a piece nobody judged carrying a pass.
 */
import { describe, expect, it } from 'vitest'

import { guidelineVerdictAfterBodyChange } from '@/lib/content/guideline-verdict'

describe('guidelineVerdictAfterBodyChange — a verdict describes ONE body', () => {
  it('violated becomes stale_after_violation, which still refuses', () => {
    // NOT null. Null would mean "never judged", and edit-one-character-then-publish would be
    // strictly cheaper than the clearance path, with the violating sentence intact and no audit row.
    expect(guidelineVerdictAfterBodyChange('violated')).toEqual({
      guideline_verdict: 'stale_after_violation',
      guideline_verdict_body_hash: null,
    })
  })

  it.each(['compliant', 'judge_failed', 'not_applicable'])(
    '%s collapses to NULL — a stale pass is exactly as wrong as a stale block',
    (verdict) => {
      expect(guidelineVerdictAfterBodyChange(verdict)).toEqual({
        guideline_verdict: null,
        guideline_verdict_body_hash: null,
      })
    },
  )

  it('clears the HASH on every transition — a hash beside a dead verdict asserts a false binding', () => {
    for (const v of ['violated', 'compliant', 'judge_failed', 'not_applicable']) {
      expect(guidelineVerdictAfterBodyChange(v)).toHaveProperty('guideline_verdict_body_hash', null)
    }
  })

  it('an already-stale verdict is left ALONE — re-editing must not re-stamp it', () => {
    expect(guidelineVerdictAfterBodyChange('stale_after_violation')).toEqual({})
  })

  it.each([null, undefined])('a never-judged row (%s) is left alone, not stamped', (verdict) => {
    // Returning `{ guideline_verdict: null }` here would be harmless in value and wrong in meaning:
    // the caller merges this into an update, and a row that was never judged has nothing to void.
    expect(guidelineVerdictAfterBodyChange(verdict)).toEqual({})
  })

  it('NEVER clears guideline_check — the record is the forensics and outlives the verdict', () => {
    for (const v of ['violated', 'compliant', null]) {
      expect(guidelineVerdictAfterBodyChange(v)).not.toHaveProperty('guideline_check')
    }
  })
})
