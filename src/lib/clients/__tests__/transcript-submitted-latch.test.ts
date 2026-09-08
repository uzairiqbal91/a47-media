import { describe, expect, it, beforeEach, vi, afterEach } from 'vitest'

import {
  clearTranscriptLatch,
  latchTranscriptSubmitted,
  transcriptSubmittedRecently,
  LATCH_TTL_MS,
} from '../transcript-submitted-latch'

/**
 * ENG-477 — the browser's memory of "I already pasted that".
 *
 * Two properties, pulling opposite ways, and both matter:
 *
 *   it HOLDS  — long enough to cover the seconds before a fresh server render arrives, so the
 *               transcript box and its button cannot reappear and invite a second submission
 *   it LIFTS  — because a latch that never expires hides the only control that can retry a
 *               submission which died
 */

const WS = 'ws-1'
const T0 = 1_000_000_000_000

beforeEach(() => {
  window.sessionStorage.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('it holds', () => {
  it('reports a submission made just now', () => {
    latchTranscriptSubmitted(WS, T0)

    expect(transcriptSubmittedRecently(WS, T0)).toBe(true)
  })

  it('still holds just inside the window', () => {
    latchTranscriptSubmitted(WS, T0)

    expect(transcriptSubmittedRecently(WS, T0 + LATCH_TTL_MS - 1)).toBe(true)
  })

  it('is scoped to ONE workspace', () => {
    // Onboarding two clients in one sitting must not hide the second one's transcript box.
    latchTranscriptSubmitted(WS, T0)

    expect(transcriptSubmittedRecently('ws-2', T0)).toBe(false)
  })
})

describe('it lifts', () => {
  it('expires at the TTL, giving the box back', () => {
    latchTranscriptSubmitted(WS, T0)

    expect(transcriptSubmittedRecently(WS, T0 + LATCH_TTL_MS)).toBe(false)
  })

  it('clears on request — the voice guide arrived', () => {
    latchTranscriptSubmitted(WS, T0)
    clearTranscriptLatch(WS)

    expect(transcriptSubmittedRecently(WS, T0)).toBe(false)
  })

  it('reports false when nothing was ever latched', () => {
    expect(transcriptSubmittedRecently(WS, T0)).toBe(false)
  })

  it('does not latch forever on a clock that moved backwards', () => {
    // A stored timestamp in the future would otherwise satisfy "younger than the TTL" indefinitely,
    // hiding the retry control for the rest of the session.
    latchTranscriptSubmitted(WS, T0 + 60_000)

    expect(transcriptSubmittedRecently(WS, T0)).toBe(false)
  })

  it('ignores a value that is not a number', () => {
    window.sessionStorage.setItem('a47:onboarding-transcript-submitted:ws-1', 'yes')

    expect(transcriptSubmittedRecently(WS, T0)).toBe(false)
  })
})

describe('storage that throws', () => {
  it('degrades to "not submitted" rather than crashing the screen', () => {
    // Private windows and blocked site data throw on ACCESS, not just on write. A helper that can
    // crash the page it is protecting is worse than no helper — and answering false shows the
    // operator a control instead of hiding one.
    vi.stubGlobal('sessionStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
      removeItem: () => {
        throw new Error('blocked')
      },
    })

    expect(() => latchTranscriptSubmitted(WS, T0)).not.toThrow()
    expect(() => clearTranscriptLatch(WS)).not.toThrow()
    expect(transcriptSubmittedRecently(WS, T0)).toBe(false)
  })
})
