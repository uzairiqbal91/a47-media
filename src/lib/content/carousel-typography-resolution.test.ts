import { describe, expect, it } from 'vitest'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from './carousel-style-profile'
import { resolveCarouselHeadingTypography } from './carousel-typography-resolution'

function fixture(): { input: any; slide: any } {
  const profile = structuredClone(DEFAULT_CAROUSEL_STYLE_PROFILE)
  profile.referenceSequence = [{
    position: 1,
    archetypeId: profile.slideArchetypes[0].id,
    layout: {
      headlineSlot: {
        ...profile.slideArchetypes[0].slots.headline,
        typography: { family: 'condensed_sans', sizePx: 60, weight: 700, lineHeight: 1.2, letterSpacingEm: 0 },
      },
      source: 'reconciled_component_analysis', confidence: 1, warnings: [], overlayTreatments: [],
    },
  }]
  return {
    input: {
      runId: 'run', contentOutputId: 'output', width: 1080, height: 1350,
      styleProfile: profile,
      theme: {
        brandName: 'Brand', background: '#000000', surface: '#000000', foreground: '#ffffff', muted: '#777777', accent: '#cc3333',
        headingFont: 'Bitcount Prop Single Cursive', headingFontWeight: 800, bodyFont: 'Montserrat',
        fontProvenance: {
          heading: { family: 'Bitcount Prop Single Cursive', file: 'brand.ttf', weight: 800, style: 'normal', source: 'workspace_upload', selectionSource: 'manual', confidence: 1, exact: true },
          accent: { family: 'Saira SemiCondensed', file: 'saira.ttf', weight: 700, style: 'normal', source: 'system_catalog', selectionSource: 'detector', confidence: .7, exact: false },
        },
      },
      slides: [],
    },
    slide: { position: 1, kind: 'cover', headline: 'Headline', asset: { assetType: 'real_photo', reasonCode: 'operator_upload_selected' } },
  }
}

describe('carousel typography resolution', () => {
  it('uses a compatible reference match instead of an incompatible cursive brand heading', () => {
    const value = fixture()
    expect(resolveCarouselHeadingTypography({ ...value, mode: 'adapt_brand_to_reference' })).toMatchObject({
      selected: { family: 'Saira SemiCondensed', weight: 700, style: 'normal' },
      fallbackReason: 'brand_font_incompatible_fallback_used', enforcement: 'strong',
    })
  })

  it('only forces the incompatible brand font in force mode', () => {
    const value = fixture()
    expect(resolveCarouselHeadingTypography({ ...value, mode: 'force_brand' })).toMatchObject({
      selected: { family: 'Bitcount Prop Single Cursive' }, compatibility: 'forced', enforcement: 'hard',
    })
  })
})
