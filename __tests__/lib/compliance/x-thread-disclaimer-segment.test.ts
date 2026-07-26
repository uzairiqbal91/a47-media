/**
 * ENG-185 — on X the disclaimer has to be on the tweet the PICTURE rides.
 *
 * X is a thread, not a single post. `splitIntoTweetSegments` breaks on blank lines FIRST, before any
 * length test, and `composeDisclosedCaption` joins a graphic's caption to its mandated disclaimer
 * with exactly `\n\n`. So a compliant 100-character caption became two tweets — and `body.media` is
 * attached only to the first. The regulated graphic shipped in a tweet carrying the editorial claim,
 * with the legally required wording demoted to a reply, while the guard (handed the concatenation)
 * saw the disclaimer and cleared it.
 *
 * Same class as the LinkedIn truncation: a transformation applied AFTER the guard, that the guard
 * never sees. The fix hands the chokepoint the first segment for the disclaimer check while still
 * passing the whole thread for the prohibited-phrase pre-screen.
 */
import { describe, expect, it } from 'vitest'
import { splitIntoTweetSegments } from '@/lib/social/x-tweet-segments'

const DISCLAIMER = 'Capital at risk. Past performance is not a guide to future performance.'
const CAPTION = 'Port fees jump 40% across Gulf terminals.'

describe('splitIntoTweetSegments — what actually rides the image', () => {
  it('promotes a `\\n\\n`-joined disclaimer to its own tweet, even well under 280 chars', () => {
    // The whole premise of the bug: this is SHORT. Length never enters into it.
    const composed = `${CAPTION}\n\n${DISCLAIMER}`
    expect(composed.length).toBeLessThan(280)

    const segments = splitIntoTweetSegments(composed)

    expect(segments.length).toBeGreaterThan(1)
    // Segment 1 is the one `body.media` is attached to — and it does NOT carry the disclaimer.
    expect(segments[0]).not.toContain(DISCLAIMER)
  })

  it('keeps a single-paragraph caption in one segment', () => {
    expect(splitIntoTweetSegments(`${CAPTION} ${DISCLAIMER}`)).toEqual([`${CAPTION} ${DISCLAIMER}`])
  })

  it('returns [] for an empty caption, so the guard falls back rather than judging ""', () => {
    expect(splitIntoTweetSegments('   ')).toEqual([])
  })
})
