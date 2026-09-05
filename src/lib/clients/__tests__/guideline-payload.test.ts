import { describe, expect, it } from 'vitest'

import { guidelinePayloadAsText, readGuidelinePayload } from '../guideline-payload'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * ENG-477 — the column name, with one owner and a test.
 *
 * The bug this closes: two inline reads both spelled the column `payload`. It is `json_payload`. So
 * both answered null for every client, and two things broke together —
 *
 *   - "Check and save these rules" was permanently disabled (its guard is `!guidelineText.trim()`)
 *   - `guidelineHasContent` was false for everyone, so the verdict refused to release and the
 *     article screen never opened
 *
 * The fixture in the page's own test said `payload` too, so the suite agreed with the mistake. The
 * assertions below are typed against `EditorialGuidelineVersion`, which is what makes the spelling
 * checkable rather than a matter of two files happening to agree.
 */

function version(overrides: Record<string, unknown>): EditorialGuidelineVersion {
  return overrides as unknown as EditorialGuidelineVersion
}

const FILLED = {
  sections: {
    section_15: { fields: { 'section_15.red_lines': { value: ['no paid coverage'] } } },
  },
}

describe('readGuidelinePayload', () => {
  it('reads json_payload — the actual column', () => {
    expect(readGuidelinePayload(version({ json_payload: FILLED }))).toEqual(FILLED)
  })

  it('does NOT read a field called `payload`', () => {
    // The exact mistake, asserted directly. A row shaped this way does not come out of the
    // database — and if this ever passes, the reader has drifted back onto a field that is not
    // there and every guideline reads as empty again.
    expect(readGuidelinePayload(version({ payload: FILLED }))).toBeNull()
  })

  it('answers null for a version that does not exist yet', () => {
    expect(readGuidelinePayload(null)).toBeNull()
    expect(readGuidelinePayload(undefined)).toBeNull()
  })

  it('answers null for a payload with no sections', () => {
    // jsonb has held more than one shape over its life. An unreadable one renders as "nothing
    // written yet", which is honest, rather than throwing the page.
    expect(readGuidelinePayload(version({ json_payload: {} }))).toBeNull()
    expect(readGuidelinePayload(version({ json_payload: 'a string' }))).toBeNull()
    expect(readGuidelinePayload(version({ json_payload: null }))).toBeNull()
  })
})

describe('guidelinePayloadAsText', () => {
  it('gives the coherence check something to read', () => {
    const text = guidelinePayloadAsText(version({ json_payload: FILLED }))

    expect(text).not.toBe('')
    expect(JSON.parse(text)).toEqual(FILLED)
  })

  it('is EMPTY only when there is genuinely nothing', () => {
    // The gate disables its button on `!guidelineText.trim()`. An empty string that did not mean
    // "empty guideline" is exactly how the save button became unclickable for every client.
    expect(guidelinePayloadAsText(null)).toBe('')
    expect(guidelinePayloadAsText(version({ json_payload: { sections: {} } }))).not.toBe('')
  })
})
