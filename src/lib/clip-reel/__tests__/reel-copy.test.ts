/**
 * ENG-535 — the headline copy rules and the brand-token fallback.
 *
 * Checklist items 1, 7 and 11: the case convention, the eight-word ceiling, the 2–4 line band, and
 * — the one that shipped wrong — truncation the operator is actually told about.
 */
import { describe, expect, it } from 'vitest'
import {
  MAX_HEADLINE_LINES,
  MAX_HEADLINE_WORDS,
  MIN_HEADLINE_LINES,
  reelSafeArea,
} from '../reel-geometry'
import {
  HOUSE_REEL_BRAND,
  balanceIntoTwoLines,
  clampHeadlineWords,
  fitHeadline,
  inkForGround,
  resolveReelBrandFromPalette,
  toTitleCase,
} from '../render-reel-still'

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

  it('wraps into 2–4 lines at a sane size', () => {
    const fit = fitHeadline('Dubai Metro Blue Line Opens To Passengers', reelSafeArea().width)
    expect(fit.lines.length).toBeGreaterThanOrEqual(MIN_HEADLINE_LINES)
    expect(fit.lines.length).toBeLessThanOrEqual(MAX_HEADLINE_LINES)
    expect(fit.fontSizePx).toBeGreaterThan(40)
    expect(fit.truncated).toBe(false)
  })

  it('splits a headline that would otherwise be one wide line', () => {
    expect(fitHeadline('Blue Line Opens', reelSafeArea().width).lines).toHaveLength(2)
  })

  it('balances the split rather than leaving one word alone', () => {
    const [first, second] = balanceIntoTwoLines('Dubai Metro Blue Line Opens Today', 80)
    expect(first.split(' ').length).toBeGreaterThan(1)
    expect(second.split(' ').length).toBeGreaterThan(1)
  })

  it('shrinks rather than truncating whenever shrinking is enough', () => {
    // Eight long-ish words DO fit, at 46px. Measured, because the truncation test below is only
    // meaningful if this one holds: a `truncated` flag that fires on ordinary copy is noise.
    const fit = fitHeadline(
      'Extraordinarily Unpronounceable Metropolitan Infrastructure Announcement Superseding Everything Previously',
      reelSafeArea().width,
    )
    expect(fit.lines).toHaveLength(MAX_HEADLINE_LINES)
    expect(fit.fontSizePx).toBe(46)
    expect(fit.truncated).toBe(false)
  })

  it('REPORTS a truncation and paints an ellipsis, instead of slicing silently', () => {
    // Eight words each wider than the whole 44px-floor budget, so no amount of shrinking fits them.
    // The earlier version sliced the surplus lines off and left `truncated` false, so a cut
    // headline looked deliberate on the card and in the QA record.
    const fit = fitHeadline(
      'Pneumonoultramicroscopicsilicovolcanoconiosis Antidisestablishmentarianism Incomprehensibilities '
        + 'Hippopotomonstrosesquipedaliophobia Electroencephalographically Immunoelectrophoretically '
        + 'Psychoneuroendocrinological Tetraiodophenolphthalein',
      reelSafeArea().width,
    )
    expect(fit.lines.length).toBeLessThanOrEqual(MAX_HEADLINE_LINES)
    expect(fit.truncated).toBe(true)
    expect(fit.lines.join('')).toContain('…')
  })
})

describe('toTitleCase', () => {
  it('title-cases ordinary copy and leaves acronyms and mixed case alone', () => {
    expect(toTitleCase('dubai metro blue line opens')).toBe('Dubai Metro Blue Line Opens')
    expect(toTitleCase('GCC banks and the new rule')).toBe('GCC Banks and the New Rule')
    expect(toTitleCase('ADNOC posts a record quarter')).toBe('ADNOC Posts a Record Quarter')
    expect(toTitleCase('iPhone sales in the UAE')).toBe('iPhone Sales in the UAE')
  })

  it('keeps a minor word lowercase inside the line but not at either end', () => {
    expect(toTitleCase('the rule of the road')).toBe('The Rule of the Road')
  })

  it('normalises a SHOUTING headline while restoring house acronyms', () => {
    expect(toTitleCase('UAE RAISES THE FUEL CAP')).toBe('UAE Raises the Fuel Cap')
  })

  it('keeps a possessive acronym intact — "UAE\'s", not "Uae\'s"', () => {
    // The acronym lookup used to strip non-letters, making the stem `UAES`, which is not on the
    // list — so the house acronym came out title-cased in the one shape headlines use most.
    expect(toTitleCase("UAE'S NEW RULE")).toBe("UAE's New Rule")
    expect(toTitleCase('CEOS MEET IN DUBAI')).toBe('CEOs Meet in Dubai')
  })

  it('restores acronyms from LOWERCASE input too', () => {
    // A headline written in sentence case gives no case signal at all, and the restore used to
    // apply only to the all-caps branch — so a sentence-case pick shipped "the Uae".
    expect(toTitleCase('5g rollout in the uae')).toBe('5G Rollout in the UAE')
    expect(toTitleCase('gcc banks raise vat')).toBe('GCC Banks Raise VAT')
  })

  it('title-cases an acronym it does not know, and says so by doing it', () => {
    expect(toTitleCase('MOFA ISSUES A NEW RULE')).toBe('Mofa Issues a New Rule')
  })
})

describe('brand tokens', () => {
  it('falls back to the house palette when a workspace has none', () => {
    expect(resolveReelBrandFromPalette(null)).toEqual(HOUSE_REEL_BRAND)
    expect(resolveReelBrandFromPalette([])).toEqual(HOUSE_REEL_BRAND)
    // `visual_identity.palette` is `string[]` and NOT hex-validated at the schema, so junk arrives.
    expect(resolveReelBrandFromPalette(['not a colour', 42, null])).toEqual(HOUSE_REEL_BRAND)
  })

  it('takes the DARKEST brand colour as the ground', () => {
    const brand = resolveReelBrandFromPalette(['#FDEED8', '#101820', '#D35152'])
    expect(brand.groundHex).toBe('#101820')
    expect(brand.source).toBe('workspace')
  })

  it('flips the ink to charcoal on a light ground', () => {
    // "The white logo lost on pale images" is a defect the audit found; white type on a cream
    // ground is the same failure with different words.
    expect(inkForGround('#101820')).toBe('#FFFFFF')
    expect(inkForGround('#FDEED8')).toBe('#242424')
    expect(resolveReelBrandFromPalette(['#FDEED8', '#FFE8A3']).inkHex).toBe('#242424')
  })
})
