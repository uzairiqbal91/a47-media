// @vitest-environment node
/**
 * ENG-1776 — a style round paints the brand's colours as its carousels resolve them: the learned
 * palette, with hand-set and brand book overrides on top. Reading the legacy `colors` alone gave
 * andre-trungphan (no legacy colours, Coral accepted from its brand book) the built-in blue.
 */
import { describe, expect, it } from 'vitest'
import type { BrandIdentity } from '@/lib/brand/brand-identity'
import { resolveCarouselTheme } from '@/lib/content/carousel-theme'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'

import { roundBrandPalette } from '../style-generation-run'

function identity(overrides: Partial<BrandIdentity>): BrandIdentity {
  return {
    workspaceId: 'workspace',
    name: 'andre-trungphan (test)',
    lensName: null,
    lensPayload: null,
    lensMarkdown: null,
    hasBrandKit: true,
    visualIdentity: null,
    colors: null,
    guidelines: null,
    editorialGuideline: null,
    provenance: { lensVersionId: null, lensVersionNumber: null, lensVersionSavedAt: null, guidelineVersionId: null },
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
    palette: [],
    masterLensResult: { outcome: 'none' },
    lensMarkdownForDisplay: null,
    lensVoiceBrief: null,
    editorialGuidelineResult: { outcome: 'none', guideline: null },
    video: {} as BrandIdentity['video'],
    voice: { tts: null, narrationSlug: null },
    adHocReferenceCount: 0,
    ...overrides,
  }
}

// andre-trungphan on production, 29 Oct: its learned palette, no legacy `colors`.
const LEARNED = ['#000000', '#ffffff', '#e65c00', '#fbf9f4', '#333333']
const learned = (): NonNullable<BrandIdentity['visualIdentity']> => ({ palette: LEARNED, typography: '', composition: '', mood: '', subjects: [], photography_style: '' })

describe('roundBrandPalette', () => {
  it('takes the brand book colour accepted as primary for the highlight', () => {
    const theme = resolveCarouselTheme(identity({ visualIdentity: learned(), palette: LEARNED, colorOverrides: { primary: '#d35152' } }))
    const { palette, colours } = roundBrandPalette(theme, {})
    expect(palette.accent).toBe('#d35152')
    expect(colours).toContain('#d35152')
    expect(colours).not.toContain(DEFAULT_BRAND_COLORS.accent.toLowerCase())
  })

  it('takes the learned palette when nothing was set by hand', () => {
    const theme = resolveCarouselTheme(identity({ visualIdentity: learned(), palette: LEARNED }))
    const { palette } = roundBrandPalette(theme, {})
    expect(LEARNED).toContain(palette.accent)
    expect(LEARNED).toContain(palette.background)
    expect(palette.accent).toBe('#e65c00')
  })

  it('never paints words the page swallows: white on a hand-set white page goes to ink', () => {
    const theme = resolveCarouselTheme(identity({ visualIdentity: learned(), palette: LEARNED, colorOverrides: { background: '#ffffff', text: '#fdfdfd' } }))
    const { palette } = roundBrandPalette(theme, {})
    expect(palette.background).toBe('#ffffff')
    expect(palette.foreground).toBe('#111111')
  })

  it('keeps the legacy colours when the brand identity could not be read', () => {
    const { palette, colours } = roundBrandPalette(null, { background: '#101010', text: '#FAFAFA', accent: '#00B889', primary: '#123456' })
    expect(palette).toEqual({ background: '#101010', foreground: '#fafafa', accent: '#00b889' })
    expect(colours).toEqual(['#101010', '#fafafa', '#00b889', '#123456'])
  })
})
