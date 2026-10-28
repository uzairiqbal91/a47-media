import { describe, expect, it } from 'vitest'
import { failedSetLine, isChargeUnderReview, isRoundWorking, isStyleSetGeneratorEnabled, slideLogoWarning, slideWordWarning, styleRoundEtaLabel, styleRoundUsageLabel, styleRoundsLeftLabel, styleSetGeneratorHref, styleSetProviderKind } from '../style-set-generator'

describe('style set generator flag and copy', () => {
  it('is on in development and off elsewhere unless set', () => {
    expect(isStyleSetGeneratorEnabled({ NODE_ENV: 'development' })).toBe(true)
    expect(isStyleSetGeneratorEnabled({ NODE_ENV: 'production' })).toBe(false)
    expect(isStyleSetGeneratorEnabled({ NODE_ENV: 'production', STYLE_SET_GENERATOR_ENABLED: 'true' })).toBe(true)
    expect(isStyleSetGeneratorEnabled({ NODE_ENV: 'development', STYLE_SET_GENERATOR_ENABLED: 'false' })).toBe(false)
  })

  it('uses the sample provider until the engine is named', () => {
    expect(styleSetProviderKind({})).toBe('sample')
    expect(styleSetProviderKind({ STYLE_SET_GENERATOR_PROVIDER: 'api' })).toBe('api')
  })

  it('builds the route with and without a round', () => {
    expect(styleSetGeneratorHref('ws')).toBe('/w/ws/brand/style-sets')
    expect(styleSetGeneratorHref('ws', 'r 1')).toBe('/w/ws/brand/style-sets?round=r%201')
  })

  it('writes the price and the cap the way the design does', () => {
    expect(styleRoundUsageLabel(260)).toBe('$2.60 of usage')
    expect(styleRoundsLeftLabel(2)).toBe('2 of 3 rounds left this week')
    expect(styleRoundsLeftLabel(0)).toBe('No rounds left this week')
    expect(styleRoundEtaLabel(10)).toBe('almost done')
    expect(styleRoundEtaLabel(60)).toBe('about a minute left')
    expect(styleRoundEtaLabel(150)).toBe('about 3 min left')
  })
})

describe('round and set states the screens read', () => {
  it('keeps polling a round waiting on approval only once it was approved', () => {
    expect(isRoundWorking(null)).toBe(false)
    expect(isRoundWorking({ status: 'running', stage: 'awaiting_approval' })).toBe(false)
    expect(isRoundWorking({ status: 'running', stage: 'awaiting_approval', approved: true })).toBe(true)
    expect(isRoundWorking({ status: 'running', stage: 'painting' })).toBe(true)
    expect(isRoundWorking({ status: 'ready', stage: 'done' })).toBe(false)
  })

  it('says "Not charged" only when nothing was kept, and gives the engine\'s reason first', () => {
    expect(failedSetLine({ chargeStatus: null })).toBe('Didn’t paint. Not charged.')
    expect(failedSetLine({ chargeStatus: 'refunded' })).toBe('Didn’t paint. Not charged.')
    expect(failedSetLine({ chargeStatus: 'indeterminate' })).toMatch(/checking this set’s charge/)
    expect(failedSetLine({ chargeStatus: 'settled' })).toMatch(/checking this set’s charge/)
    expect(failedSetLine({ chargeStatus: 'refunded', error: 'Out of usage this week.' })).toBe('Out of usage this week.')
    // A hold not yet settled is refused by the engine's retry too.
    expect(isChargeUnderReview({ chargeStatus: 'held' })).toBe(true)
    expect(isChargeUnderReview({ chargeStatus: 'refunded' })).toBe(false)
  })

  it('warns under a slide whose words failed the check: the extra words, or the spelling', () => {
    expect(slideWordWarning({ checks: { words: 'pass', unplanned: [] } })).toBeNull()
    expect(slideWordWarning({ checks: null })).toBeNull()
    expect(slideWordWarning({ checks: { words: 'flagged', unplanned: ['rest of world'] } })).toBe('Words we didn’t plan: rest of world')
    expect(slideWordWarning({ checks: { words: 'flagged', unplanned: [] } })).toMatch(/spelling/)
    expect(slideLogoWarning({ checks: { words: 'pass', unplanned: [], logoArea: 'flagged' } })).toMatch(/logo box/)
    expect(slideLogoWarning({ checks: { words: 'pass', unplanned: [], logoArea: 'pass' } })).toBeNull()
  })
})

describe('refine limits copied from the engine contract (ENG-1562)', () => {
  it('match the contract, so the screen and the server never disagree', async () => {
    const contract = await import('../style-generation-contract')
    const screen = await import('../style-set-generator')
    expect([...screen.STYLE_NOTE_ZONES]).toEqual([...contract.STYLE_NOTE_ZONES])
    expect(screen.STYLE_REFINES_PER_SET).toBe(contract.STYLE_REFINES_PER_SET)
    const notes = Array.from({ length: screen.STYLE_NOTES_PER_VERSION }, () => ({ slide: 1, zone: 'body' as const, text: 'x'.repeat(screen.STYLE_NOTE_MAX_CHARS) }))
    expect(contract.refineStyleVariationBodySchema.safeParse({ fromVersion: 1, notes }).success).toBe(true)
    expect(contract.refineStyleVariationBodySchema.safeParse({ fromVersion: 1, notes: [...notes, notes[0]] }).success).toBe(false)
    expect(contract.refineStyleVariationBodySchema.safeParse({ fromVersion: 1, notes: [{ ...notes[0], text: 'x'.repeat(screen.STYLE_NOTE_MAX_CHARS + 1) }] }).success).toBe(false)
  })
})
