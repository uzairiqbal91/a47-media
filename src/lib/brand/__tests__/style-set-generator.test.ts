import { describe, expect, it } from 'vitest'
import { isStyleSetGeneratorEnabled, styleRoundEtaLabel, styleRoundUsageLabel, styleRoundsLeftLabel, styleSetGeneratorHref, styleSetProviderKind } from '../style-set-generator'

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
