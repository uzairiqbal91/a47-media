import { describe, expect, it } from 'vitest'

import type { CarouselRenderInput, RenderedCarouselSlide } from '../carousel-render-contract'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '../carousel-style-profile'
import { evaluateCarouselRender } from './evaluate-carousel-render'

const input: CarouselRenderInput = {
  runId: 'eval',
  contentOutputId: 'eval',
  width: 1080,
  height: 1350,
  theme: {
    background: '#000000',
    surface: '#111111',
    foreground: '#ffffff',
    muted: '#999999',
    accent: '#00b889',
    headingFont: 'Arial',
    bodyFont: 'Arial',
    brandName: 'Test',
  },
  styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
  slides: [{
    position: 1,
    kind: 'cover',
    headline: 'Test',
    resolvedImageUrl: 'data:image/png;base64,test',
    styleArchetypeReason: 'reference_position_match',
    asset: { assetType: 'real_photo', reasonCode: 'verified_source_relevant_image' },
  }],
}

const rendered: RenderedCarouselSlide[] = [{
  position: 1,
  htmlPath: '/tmp/1.html',
  pngPath: '/tmp/1.png',
  fitScale: 1,
  renderReady: true,
  width: 1080,
  height: 1350,
  contentBottom: 900,
  contentOverflow: false,
  imageAssigned: true,
  imageRendered: true,
  styleArchetypeId: 'cover',
  styleArchetypeRole: 'cover',
}]

describe('evaluateCarouselRender', () => {
  it('passes a complete render with positional evidence', () => {
    expect(evaluateCarouselRender({
      input,
      rendered,
      expectedSlideCount: 1,
      requirePositionalMapping: true,
    }).passed).toBe(true)
  })

  it('attributes independent failures to their pipeline stages', () => {
    const verdict = evaluateCarouselRender({
      input,
      rendered: [{
        ...rendered[0],
        renderReady: false,
        width: 900,
        imageRendered: false,
        contentOverflow: true,
      }],
      expectedSlideCount: 2,
      requirePositionalMapping: true,
    })

    expect(verdict.failures.map((failure) => failure.stage)).toEqual(
      expect.arrayContaining(['style_contract', 'html_render', 'image_assignment', 'copy_fit']),
    )
  })
})
