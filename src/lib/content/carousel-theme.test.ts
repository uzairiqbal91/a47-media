import { describe, expect, it } from 'vitest'
import type { BrandIdentity } from '@/lib/brand/brand-identity'
import { applyManualColorOverrides, referenceBrandColours, resolveCarouselTheme } from '@/lib/content/carousel-theme'

function identity(overrides: Partial<BrandIdentity>): BrandIdentity {
  return {
    workspaceId: 'workspace',
    name: 'ChatGPT Tricks',
    lensName: null,
    lensPayload: null,
    lensMarkdown: null,
    hasBrandKit: true,
    visualIdentity: null,
    colors: null,
    guidelines: null,
    editorialGuideline: null,
    provenance: {
      lensVersionId: null,
      lensVersionNumber: null,
      lensVersionSavedAt: null,
      guidelineVersionId: null,
    },
    paletteDirective: '',
    referenceImageUrls: [],
    referenceTier: 'none',
    palette: [],
    // Required on BrandIdentity since ENG-241; this fixture predates it. These match the defaults
    // `buildBrandIdentity` uses when no master lens is referenced.
    masterLensResult: { outcome: 'none' },
    lensMarkdownForDisplay: null,
    lensVoiceBrief: null,
    editorialGuidelineResult: { outcome: 'none', guideline: null },
    video: {} as BrandIdentity['video'],
    voice: { tts: null, narrationSlug: null },
    ...overrides,
  }
}

describe('resolveCarouselTheme', () => {
  it('uses the selected visual palette ahead of stale generic brand-kit colors', () => {
    const theme = resolveCarouselTheme(identity({
      palette: ['#008f39', '#ffffff', '#050505', '#ff6048'],
      colors: {
        background: '#7185a6',
        text: '#18243a',
        accent: '#2684ff',
      },
      visualIdentity: {
        palette: ['#008f39', '#ffffff', '#050505', '#ff6048'],
        typography: 'bold sans-serif fonts in varying weights, with clean character spacing',
        composition: '',
        mood: '',
        subjects: [],
        photography_style: '',
        style_reference_asset_ids: ['00000000-0000-4000-8000-000000000001'],
      },
    }))

    expect(theme.background).toBe('#050505')
    expect(theme.foreground).toBe('#ffffff')
    expect(theme.accent).toBe('#008f39')
    expect(theme.headingFont).toContain('Arial Black')
  })

  it('uses manual semantic roles ahead of the selected Instagram style', () => {
    const theme = resolveCarouselTheme(identity({
      palette: ['#008f39', '#ffffff', '#050505'],
      colorOverrides: {
        background: '#201020',
        text: '#fff4e8',
        accent: '#ff33aa',
        secondary: '#4a284a',
      },
      visualIdentity: {
        palette: ['#008f39', '#ffffff', '#050505'],
        typography: '',
        composition: '',
        mood: '',
        subjects: [],
        photography_style: '',
        style_reference_asset_ids: ['00000000-0000-4000-8000-000000000001'],
      },
    }))

    expect(theme).toMatchObject({
      background: '#201020',
      foreground: '#fff4e8',
      accent: '#ff33aa',
      surface: '#4a284a',
      colorProvenance: {
        background: 'manual',
        text: 'manual',
        accent: 'manual',
        secondary: 'manual',
      },
    })
  })

  it('uses website colours only as fallback evidence behind image-derived style colours', () => {
    const selected = resolveCarouselTheme(identity({
      palette: ['#0a2768', '#ffffff', '#e6bd32'],
      visualIdentity: {
        palette: ['#0a2768', '#ffffff', '#e6bd32'],
        typography: '',
        composition: '',
        mood: '',
        subjects: [],
        photography_style: '',
        website_signal: {
          url: 'https://example.com',
          title: 'Example',
          description: '',
          colors: ['#ff0000', '#00ff00', '#0000ff'],
          fonts: [],
          logoUrl: null,
          tokens: {},
          extracted_at: '2026-08-19T00:00:00.000Z',
        },
        style_reference_asset_ids: ['00000000-0000-4000-8000-000000000001'],
      },
    }))

    expect(selected.background).toBe('#0a2768')
    expect(selected.accent).toBe('#e6bd32')
    expect(selected.colorProvenance?.accent).toBe('selected_style')

    const websiteOnly = resolveCarouselTheme(identity({
      palette: [],
      visualIdentity: {
        palette: [],
        typography: '',
        composition: '',
        mood: '',
        subjects: [],
        photography_style: '',
        website_signal: {
          url: 'https://example.com',
          title: 'Example',
          description: '',
          colors: ['#102a5e', '#ffffff', '#e6bd32'],
          fonts: [],
          logoUrl: null,
          tokens: {},
          extracted_at: '2026-08-19T00:00:00.000Z',
        },
      },
    }))

    expect(websiteOnly.background).toBe('#102a5e')
    expect(websiteOnly.accent).toBe('#e6bd32')
    expect(websiteOnly.colorProvenance?.accent).toBe('website')
  })

  it('reapplies manual roles after an archetype/style palette changes the base theme', () => {
    const theme = applyManualColorOverrides({
      background: '#000000',
      surface: '#111111',
      foreground: '#ffffff',
      muted: '#999999',
      accent: '#00aa77',
      headingFont: 'Arial',
      bodyFont: 'Arial',
      brandName: 'Example',
    }, { background: '#221122', accent: '#ff44aa' })

    expect(theme.background).toBe('#221122')
    expect(theme.accent).toBe('#ff44aa')
    expect(theme.colorProvenance).toMatchObject({ background: 'manual', accent: 'manual' })
  })

  it('records a manual primary colour as the accent source when no accent override exists', () => {
    const theme = applyManualColorOverrides({
      background: '#000000',
      surface: '#111111',
      foreground: '#ffffff',
      muted: '#999999',
      accent: '#00aa77',
      headingFont: 'Arial',
      bodyFont: 'Arial',
      brandName: 'Example',
    }, { primary: '#ff5500' })

    expect(theme.accent).toBe('#ff5500')
    expect(theme.colorProvenance).toMatchObject({ primary: 'manual', accent: 'manual' })
  })
})

describe('referenceBrandColours (ENG-1890)', () => {
  it('returns the kit palette with its resolved roles', () => {
    const colours = referenceBrandColours({ name: 'Torchlight 10', palette: ['#1b3b82', '#faf8f5', '#1f242e', '#6b7280', '#facc15'], visualIdentity: { palette: [] }, colors: {} } as never)
    expect(colours).not.toBeNull()
    expect(colours!.palette).toEqual(expect.arrayContaining(['#1b3b82', '#faf8f5', '#1f242e', '#facc15']))
    expect(colours!.roles).toMatchObject({ background: '#1f242e', foreground: '#faf8f5', accent: '#1b3b82' })
  })

  it('is null when the kit has no colour of its own', () => {
    expect(referenceBrandColours({ name: 'Blank', palette: [], colors: {} } as never)).toBeNull()
  })
})
