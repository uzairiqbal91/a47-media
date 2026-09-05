/**
 * ENG-535 — the top band's layout maths, checked against the playbook's review checklist (§2.7).
 *
 * Items 5, 6 and 11 of that checklist are geometry: the lockup's clear space and minimum size, the
 * 8% safe margin, and the band split. They are exactly the failures nobody sees in a code review and
 * everybody sees on Instagram, so they are asserted against the MEASURED layout the renderer returns
 * rather than against the constants it was given.
 */
import { describe, expect, it } from 'vitest'
import {
  LOGO_CLEAR_SPACE_RATIO,
  MAX_HEADLINE_LINES,
  MAX_HEADLINE_WORDS,
  MAX_TOP_BAND_RATIO,
  MIN_HEADLINE_LINES,
  MIN_LOGO_HEIGHT_PX,
  MIN_TOP_BAND_RATIO,
  REEL_HEIGHT,
  REEL_WIDTH,
  SAFE_MARGIN_RATIO,
  balanceIntoTwoLines,
  clampHeadlineWords,
  clampTopBandRatio,
  fitHeadline,
  layoutLogo,
  reelSafeArea,
  toTitleCase,
} from '../render-reel-still'

describe('band geometry', () => {
  it('clamps the band into the playbook\'s 62–70% window', () => {
    expect(clampTopBandRatio(0.65)).toBe(0.65)
    expect(clampTopBandRatio(0.4)).toBe(MIN_TOP_BAND_RATIO)
    expect(clampTopBandRatio(0.95)).toBe(MAX_TOP_BAND_RATIO)
    expect(clampTopBandRatio(undefined)).toBeGreaterThanOrEqual(MIN_TOP_BAND_RATIO)
    expect(clampTopBandRatio(Number.NaN)).toBeGreaterThanOrEqual(MIN_TOP_BAND_RATIO)
  })

  it('leaves 30–38% of the frame for the clip at every allowed ratio', () => {
    // In whole pixels, not fractions: 1920 x 0.62 = 1190.4, so the band rounds to 1190 and the clip
    // gets 730px — 0.3802 of the frame. Asserting the fraction directly would fail on a rounding
    // remainder that no viewer can see, so the bound is expressed in the pixels that are painted.
    for (const ratio of [MIN_TOP_BAND_RATIO, 0.65, MAX_TOP_BAND_RATIO]) {
      const bandHeight = Math.round(REEL_HEIGHT * clampTopBandRatio(ratio))
      const clipBand = REEL_HEIGHT - bandHeight
      expect(clipBand).toBeGreaterThanOrEqual(Math.floor(REEL_HEIGHT * 0.30))
      expect(clipBand).toBeLessThanOrEqual(Math.ceil(REEL_HEIGHT * 0.38))
    }
  })
})

describe('safe area — checklist item 6', () => {
  it('keeps the outer 8% of each axis clear', () => {
    const safe = reelSafeArea()
    expect(safe.left).toBe(Math.round(REEL_WIDTH * SAFE_MARGIN_RATIO))
    expect(safe.top).toBe(Math.round(REEL_HEIGHT * SAFE_MARGIN_RATIO))
    expect(safe.left + safe.width).toBe(REEL_WIDTH - safe.left)
    expect(safe.top + safe.height).toBe(REEL_HEIGHT - safe.top)
  })
})

describe('headline copy — checklist items 7 and 11', () => {
  it('cuts to at most eight words and says so', () => {
    const long = 'Dubai Metro Blue Line Opens To Passengers Today After Four Years Of Work'
    const clamped = clampHeadlineWords(long)
    expect(clamped.text.split(' ')).toHaveLength(MAX_HEADLINE_WORDS)
    expect(clamped.truncated).toBe(true)

    const short = clampHeadlineWords('Blue Line opens today')
    expect(short.truncated).toBe(false)
    expect(short.text).toBe('Blue Line opens today')
  })

  it('title-cases without mangling acronyms or mixed-case names', () => {
    expect(toTitleCase('dubai metro blue line opens')).toBe('Dubai Metro Blue Line Opens')
    expect(toTitleCase('UAE RAISES THE FUEL CAP')).toBe('UAE Raises the Fuel Cap')
    expect(toTitleCase('GCC banks and the new rule')).toBe('GCC Banks and the New Rule')
    expect(toTitleCase('ADNOC posts a record quarter')).toBe('ADNOC Posts a Record Quarter')
    // Already mixed-case words are left exactly as written — re-casing them is how a cover
    // acquires the kind of typo checklist item 1 exists to catch.
    expect(toTitleCase('iPhone sales in the UAE')).toBe('iPhone Sales in the UAE')
  })

  it('keeps a minor word lowercase inside the line but not at either end', () => {
    expect(toTitleCase('the rule of the road')).toBe('The Rule of the Road')
  })

  it('title-cases an acronym it does not know, and says so by doing it', () => {
    // The documented limit of the all-caps branch: capitals carry no information in a wholly
    // shouting headline, so an acronym outside HOUSE_ACRONYMS cannot be recovered.
    expect(toTitleCase('MOFA ISSUES A NEW RULE')).toBe('Mofa Issues a New Rule')
  })

  it('wraps into 2–4 lines at a sane size', () => {
    const fit = fitHeadline('Dubai Metro Blue Line Opens To Passengers', reelSafeArea().width)
    expect(fit.lines.length).toBeGreaterThanOrEqual(MIN_HEADLINE_LINES)
    expect(fit.lines.length).toBeLessThanOrEqual(MAX_HEADLINE_LINES)
    expect(fit.fontSizePx).toBeGreaterThan(40)
    expect(fit.lines.join(' ').split(' ').length).toBeLessThanOrEqual(MAX_HEADLINE_WORDS)
  })

  it('splits a headline that would otherwise be one wide line', () => {
    const fit = fitHeadline('Blue Line Opens', reelSafeArea().width)
    expect(fit.lines).toHaveLength(2)
  })

  it('balances the split rather than leaving one word alone', () => {
    const [first, second] = balanceIntoTwoLines('Dubai Metro Blue Line Opens Today', 80)
    expect(first.split(' ').length).toBeGreaterThan(1)
    expect(second.split(' ').length).toBeGreaterThan(1)
  })

  it('never exceeds four lines even for copy that cannot fit', () => {
    const fit = fitHeadline('Extraordinarily Unpronounceable Metropolitan Infrastructure Announcement Superseding Everything', reelSafeArea().width)
    expect(fit.lines.length).toBeLessThanOrEqual(MAX_HEADLINE_LINES)
  })
})

describe('logo placement — checklist item 5', () => {
  const safe = reelSafeArea()
  const bandHeight = Math.round(REEL_HEIGHT * 0.65)

  it('sits mid-left on the safe margin, with clear space on all four sides', () => {
    const { box, clearSpace } = layoutLogo(600, 160, bandHeight, safe)
    expect(box.left).toBe(safe.left)
    // Clear space must fit above the lockup and below it, inside the band.
    expect(box.top - clearSpace).toBeGreaterThanOrEqual(safe.top)
    expect(box.top + box.height + clearSpace).toBeLessThanOrEqual(bandHeight)
    // …and to the left, which is the side the 6% inset habitually eats.
    expect(box.left).toBeGreaterThanOrEqual(clearSpace)
    expect(clearSpace).toBe(Math.max(Math.round(box.height * LOGO_CLEAR_SPACE_RATIO), 1))
  })

  it('is vertically centred in the band', () => {
    const { box } = layoutLogo(600, 160, bandHeight, safe)
    expect(Math.abs((box.top + box.height / 2) - bandHeight / 2)).toBeLessThanOrEqual(1)
  })

  it('never renders the horizontal lockup below the Brand Book\'s 30px minimum', () => {
    // A very wide, very short mark would otherwise scale to a few pixels tall.
    const { box } = layoutLogo(4000, 40, bandHeight, safe)
    expect(box.height).toBeGreaterThanOrEqual(MIN_LOGO_HEIGHT_PX)
  })

  it('keeps a tall mark inside the safe width and a tenth of the frame', () => {
    const { box } = layoutLogo(300, 900, bandHeight, safe)
    expect(box.height).toBeLessThanOrEqual(Math.round(REEL_HEIGHT * 0.10))
    expect(box.left + box.width).toBeLessThanOrEqual(safe.left + safe.width)
  })
})
