import { describe, expect, it } from 'vitest'
import type { BrandIdentity } from '@/lib/brand/brand-identity'
import {
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
  type CarouselRenderInput,
} from '@/lib/content/carousel-render-contract'
import { buildCarouselSlideHtml } from '@/lib/content/carousel-html'
import { resolveCarouselTheme } from '@/lib/content/carousel-theme'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { resolveCarouselSafeAreaContract } from '@/lib/content/carousel-safe-areas'

const input: CarouselRenderInput = {
  runId: 'run-1',
  contentOutputId: 'co-1',
  width: CAROUSEL_RENDER_WIDTH,
  height: CAROUSEL_RENDER_HEIGHT,
  theme: {
    background: '#101010',
    surface: '#202020',
    foreground: '#ffffff',
    muted: '#aaaaaa',
    accent: '#ff5500',
    headingFont: 'Arial',
    bodyFont: 'Arial',
    brandName: 'Client',
  },
  styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
  slides: [{
    position: 1,
    kind: 'cover',
    headline: `Court <ruling> & "damages"`,
    body: 'Exact copy',
    resolvedImageUrl: 'https://example.com/photo.jpg',
    asset: { assetType: 'real_photo', reasonCode: 'operator_source_primary_image' },
  }],
}

describe('buildCarouselSlideHtml', () => {
  it('declares and verifies role-specific font faces with their real weights', () => {
    const html = buildCarouselSlideHtml({
      ...input,
      theme: {
        ...input.theme,
        headingFontDataUrl: 'data:font/ttf;base64,heading', headingFontWeight: 800,
        bodyFontDataUrl: 'data:font/ttf;base64,body', bodyFontWeight: 500,
        bodyBoldFontDataUrl: 'data:font/ttf;base64,body-bold', bodyBoldFontWeight: 700,
        accentFont: 'Saira SemiCondensed', accentFontDataUrl: 'data:font/ttf;base64,accent', accentFontWeight: 700,
      },
    }, input.slides[0])
    expect(html).toContain('font-family:"A47SelectedHeading";src:url("data:font/ttf;base64,heading");font-style:normal;font-weight:800')
    expect(html).toContain('font-family:"A47SelectedAccent";src:url("data:font/ttf;base64,accent");font-style:normal;font-weight:700')
    expect(html).toContain('"key":"bodyBold"')
    expect(html).toContain('fontLoadStatus')
  })

  it('keeps highlighted headline copy in the same font and weight as the surrounding headline', () => {
    const slide = {
      ...input.slides[0],
      headline: 'Clean record, death penalty risk',
      highlightPhrase: 'death penalty',
    }
    const html = buildCarouselSlideHtml({
      ...input,
      theme: {
        ...input.theme,
        headingFontDataUrl: 'data:font/ttf;base64,heading',
        headingFontWeight: 400,
        accentFont: 'Saira SemiCondensed',
        accentFontDataUrl: 'data:font/ttf;base64,accent',
        accentFontWeight: 700,
      },
      slides: [slide],
    }, slide)

    expect(html).toContain('<span class="headline-highlight">death penalty</span>')
    expect(html).toContain('.headline-highlight{color:#ff5500;font-family:inherit;font-weight:inherit;font-style:inherit;')
    expect(html).not.toContain('.headline-highlight{color:#ff5500;font-family:A47SelectedAccent')
  })

  it('uses detected semantic base and emphasis colours for reference-layout headline text', () => {
    const slide = {
      ...input.slides[0],
      headline: 'Habib Akiki leads regional research',
      highlightPhrase: 'Habib Akiki',
    }
    const styleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      layoutAnalysisVersion: 8,
      referenceSequence: [{
        position: 1,
        archetypeId: 'cover',
        slideClass: 'cover' as const,
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.9,
          warnings: [],
          headlineSlot: {
            ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].slots.headline,
            typography: {
              family: 'sans' as const,
              sizePx: 54,
              weight: 400,
              lineHeight: 1.1,
              letterSpacingEm: 0,
              color: '#ffffff',
            },
            colorSemantics: {
              baseColor: '#ffffff',
              emphasisColor: '#e6bd32',
              emphasisMode: 'phrase' as const,
              confidence: 0.92,
              observedRuns: [
                { text: 'Habib Akiki', color: '#e6bd32', role: 'emphasis' as const },
              ],
            },
          },
        },
      }],
    }

    const html = buildCarouselSlideHtml({ ...input, styleProfile, slides: [slide] }, slide)

    expect(html).toContain('color:#ffffff')
    expect(html).toContain('<span class="headline-highlight" style="color:#e6bd32">Habib Akiki</span>')
  })

  it('declares a variable catalog face as a usable weight range', () => {
    const html = buildCarouselSlideHtml({
      ...input,
      theme: {
        ...input.theme,
        headingFontDataUrl: 'data:font/ttf;base64,variable', headingFontWeight: 800, headingFontVariable: true,
      },
    }, input.slides[0])
    expect(html).toContain('font-family:"A47SelectedHeading";src:url("data:font/ttf;base64,variable");font-style:normal;font-weight:100 900')
    expect(html).toContain('"family":"A47SelectedHeading","weight":800')
  })
  it('builds a deterministic 1080x1350 document and escapes authored copy', () => {
    const html = buildCarouselSlideHtml(input, input.slides[0])
    expect(html).toContain('width:1080px;height:1350px')
    expect(html).toContain('Court &lt;ruling&gt;')
    expect(html).toContain('<span class="headline-highlight">&amp; &quot;damages&quot;</span>')
    expect(html).toContain('data-slide-kind="cover"')
    expect(html).toContain("dataset.renderReady = 'true'")
  })

  it('keeps the image as an asset behind HTML-authored typography', () => {
    const html = buildCarouselSlideHtml(input, input.slides[0])
    expect(html).toContain('background-image:url')
    expect(html).toContain('<h1>')
    expect(html).not.toContain('generateGraphicImage')
  })

  it('does not render source copy when the exact reference position has no source footer', () => {
    const slide = { ...input.slides[0], sourceLine: 'Publisher One · Publisher Two' }
    const html = buildCarouselSlideHtml({ ...input, slides: [slide] }, slide)

    expect(html).not.toContain('Publisher One')
    expect(html).toContain('class="frame-footer"')
  })

  it('renders source copy only in an explicitly detected source footer box', () => {
    const slide = { ...input.slides[0], sourceLine: 'Publisher One · Publisher Two' }
    const styleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      layoutAnalysisVersion: 3,
      referenceSequence: [{
        position: 1,
        archetypeId: 'cover',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.9,
          warnings: [],
          sourceFooter: {
            present: true as const,
            box: { x: 0.06, y: 0.94, width: 0.72, height: 0.025 },
            align: 'left' as const,
            confidence: 0.91,
          },
        },
      }],
    }
    const html = buildCarouselSlideHtml({ ...input, styleProfile, slides: [slide] }, slide)

    expect(html).toContain('class="reference-source-footer"')
    expect(html).toContain('left:6%;top:94%;width:72%;height:2.5%')
    expect(html).toContain('Publisher One · Publisher Two')
  })

  it('preserves authored emphasis and renders the measured signature divider', () => {
    const slide = {
      ...input.slides[0],
      headline: 'Everything you need to know about AI this week',
      highlightPhrase: 'AI this week',
    }
    const html = buildCarouselSlideHtml({ ...input, slides: [slide] }, slide)

    expect(html).toContain('<span class="headline-highlight headline-highlight-line">AI this week</span>')
    expect(html).toContain('.headline-highlight-line{display:inline;margin:0}')
    expect(html).toContain('.cover-main[data-text-align="center"] .headline-highlight-line{display:table;width:max-content;max-width:100%;margin-inline:auto}')
    expect(html).toContain('class="signature-divider"')
    expect(html).toContain('.signature-divider i:first-child{background:linear-gradient')
    expect(html).toContain('.signature-divider i:last-child{background:linear-gradient')
    expect(html).toContain('text-wrap:balance')
    expect(html).toContain('dataset.headlineSize')
    expect(html).toContain('dataset.supportingSize')
    expect(html).toContain('minimumSupportingSize = 20')
    expect(html).toContain('range.getClientRects()')
    expect(html).toContain('data-copy-anchor="center"')
    expect(html).toContain('data-text-align="center"')
    expect(html).toContain('centerHeadlineInk()')
    expect(html).toContain('dataset.headlineAnchorOffset')
  })

  it('uses the selected cover archetype and renders an ingested bottom CTA', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      frame: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.frame,
        bottomCta: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE.frame.bottomCta,
          enabled: true,
          bottomOffsetPx: 54,
        },
      },
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) =>
        archetype.role === 'cover'
          ? {
              ...archetype,
              textAlign: 'center' as const,
              headingUppercase: true,
              headingSizePx: 84,
              imageHeightPercent: 58,
            }
          : archetype,
      ),
    }
    const html = buildCarouselSlideHtml({ ...input, styleProfile: profile }, input.slides[0])

    expect(html).toContain('data-text-align="center"')
    expect(html).toContain('font-size:84px')
    expect(html).toContain('height:58%')
    expect(html).toContain('<div class="bottom-cta">SWIPE FOR MORE</div>')
    expect(html).toContain('bottom:54px')
  })

  it('uses the image-backed HTML/CSS layout for a researched non-cover slide', () => {
    const slide = {
      ...input.slides[0],
      position: 2,
      kind: 'news' as const,
      resolvedImageUrl: 'https://example.com/second-source.jpg',
    }
    const html = buildCarouselSlideHtml({ ...input, slides: [input.slides[0], slide] }, slide)

    expect(html).toContain('data-slide-kind="middle-image"')
    expect(html).toContain('data-style-archetype="photo-explainer"')
    expect(html).toContain('data-style-archetype-role="photo_explainer"')
    expect(html).toContain('data-content-kind="news"')
    expect(html).toContain('second-source.jpg')
    expect(html).toContain('class="middle-image-region"')
    expect(html).toContain('class="middle-main fit slot-layout"')
    expect(html).toContain('data-box-layout="true"')
    expect(html).toContain('font-family:A47SelectedBody, Montserrat, Arial')
    expect(html).toContain('radial-gradient(circle at 58% 100%,#ff550085 0,transparent 62%),#101010')
  })

  it('does not independently center a highlighted tail on left-aligned covers or middle slides', () => {
    const leftAlignedProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      cover: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.cover,
        textAlign: 'left' as const,
      },
      middle: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle,
        textAlign: 'left' as const,
      },
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) =>
        archetype.role === 'cover'
          ? {
              ...archetype,
              textAlign: 'left' as const,
            }
          : archetype,
      ),
    }
    const coverSlide = {
      ...input.slides[0],
      headline: 'The money split',
      highlightPhrase: 'money split',
    }
    const middleSlide = {
      ...coverSlide,
      position: 2,
      kind: 'news' as const,
      resolvedImageUrl: 'https://example.com/second-source.jpg',
    }

    const coverHtml = buildCarouselSlideHtml(
      { ...input, styleProfile: leftAlignedProfile, slides: [coverSlide, middleSlide] },
      coverSlide,
    )
    const middleHtml = buildCarouselSlideHtml(
      { ...input, styleProfile: leftAlignedProfile, slides: [coverSlide, middleSlide] },
      middleSlide,
    )

    expect(coverHtml).toContain('class="cover-main fit" data-text-align="left"')
    expect(middleHtml).toContain('class="middle-main fit slot-layout" data-text-align="left"')
    expect(coverHtml).toContain('<span class="headline-highlight headline-highlight-line">money split</span>')
    expect(middleHtml).toContain('<span class="headline-highlight headline-highlight-line">money split</span>')
    expect(coverHtml).toContain('.headline-highlight-line{display:inline;margin:0}')
    expect(middleHtml).toContain('.headline-highlight-line{display:inline;margin:0}')
  })

  it('renders a body-only archetype in its measured normalized slot', () => {
    const bodyOnlyProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) =>
        archetype.id === 'photo-explainer'
          ? {
              ...archetype,
              slots: {
                headline: {
                  ...archetype.slots.headline,
                  presence: 'forbidden' as const,
                  box: { x: 0.08, y: 0.58, width: 0.84, height: 0.08 },
                },
                body: {
                  ...archetype.slots.body,
                  presence: 'required' as const,
                  box: { x: 0.08, y: 0.66, width: 0.84, height: 0.22 },
                  align: 'center' as const,
                  verticalAlign: 'center' as const,
                },
              },
            }
          : archetype,
      ),
    }
    const slide = {
      ...input.slides[0],
      position: 2,
      kind: 'news' as const,
      headline: 'This must not render',
      body: 'Only the body copy belongs on this reference slide.',
      resolvedImageUrl: 'https://example.com/second-source.jpg',
    }
    const html = buildCarouselSlideHtml(
      { ...input, styleProfile: bodyOnlyProfile, slides: [input.slides[0], slide] },
      slide,
    )

    expect(html).not.toContain('<h1>')
    expect(html).toContain('data-slot="body"')
    expect(html).toContain('.slot-body{left:8%;top:66%;width:84%;height:22%;align-items:center;text-align:center}')
  })

  it('uses the exact per-position media and body boxes when compiled analysis is available', () => {
    const styleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      layoutAnalysisVersion: 1,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        {
          position: 2,
          archetypeId: 'photo-explainer',
          layout: {
            source: 'reconciled_component_analysis' as const,
            confidence: 0.87,
            warnings: [],
            mediaBox: { x: 0.1685, y: 0.1422, width: 0.663, height: 0.7874 },
            bodySlot: {
              ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[1].slots.body,
              presence: 'required' as const,
              box: { x: 0.04, y: 0.0733, width: 0.8817, height: 0.054 },
              targetLines: 2,
              typography: {
                family: 'sans' as const,
                sizePx: 29,
                weight: 400,
                lineHeight: 1.3,
                letterSpacingEm: 0.01,
                color: '#d8d0c5',
              },
            },
          },
        },
      ],
    }
    const slide = {
      ...input.slides[0],
      position: 2,
      kind: 'news' as const,
      body: 'Participants must complete training first.',
      styleArchetypeId: 'photo-explainer',
      styleArchetypeRole: 'photo_explainer' as const,
      resolvedImageUrl: 'https://example.com/current-story.jpg',
    }

    const html = buildCarouselSlideHtml(
      { ...input, styleProfile, slides: [input.slides[0], slide] },
      slide,
    )

    expect(html).toContain('data-layout-source="reconciled_component_analysis"')
    expect(html).toContain('left:16.85%;right:auto;top:14.22%;width:66.3%;height:78.74%')
    expect(html).toContain('.slot-body{left:4%;top:7.33%;width:88.17%;height:5.4%')
    expect(html).toContain('font-family:A47SelectedBody,Helvetica Neue,Helvetica,Arial,Arial;font-size:29px;font-weight:400;line-height:1.3;letter-spacing:0.01em;color:#d8d0c5')
  })

  it('uses detected cover media and text boxes instead of the generic bottom cover template', () => {
    const styleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      layoutAnalysisVersion: 1,
      referenceSequence: [{
        position: 1,
        archetypeId: 'cover',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.86,
          warnings: [],
          mediaBox: { x: 0, y: 0, width: 1, height: 1 },
          backgroundTreatment: {
            type: 'none' as const,
            confidence: 0.9,
            source: 'reconciled' as const,
          },
          headlineSlot: {
            ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].slots.headline,
            box: { x: 0.0733, y: 0.0887, width: 0.4967, height: 0.124 },
            align: 'left' as const,
            targetLines: 2,
          },
          bodySlot: {
            ...DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].slots.body,
            presence: 'forbidden' as const,
          },
        },
      }],
    }

    const html = buildCarouselSlideHtml({ ...input, styleProfile }, input.slides[0])

    expect(html).toContain('data-layout-source="reconciled_component_analysis"')
    expect(html).toContain('left:0%;right:auto;top:0%;width:100%;height:100%')
    expect(html).toContain('.slot-headline{left:7.33%;top:8.87%;width:49.67%;height:12.4%')
    expect(html).toContain('class="cover-main cover-slot-main fit slot-layout"')
    expect(html).toContain('.cover-shade{z-index:2;display:none}')
    expect(html).toContain('data-box-layout="true"')
    expect(html).not.toContain('class="cover-body"')
    expect(html).not.toContain('class="signature-divider"')
  })

  it('renders a detected date badge and an independent top photo tint', () => {
    const styleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      layoutAnalysisVersion: 2,
      referenceSequence: [{
        position: 1,
        archetypeId: 'cover',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.88,
          warnings: [],
          overlayTreatments: [{
            type: 'linear_fade' as const,
            box: { x: 0, y: 0, width: 1, height: 0.22 },
            color: '#f39a26', opacity: 0.58,
            direction: 'bottom_to_top' as const,
            startPercent: 0, endPercent: 100,
            confidence: 0.88, source: 'vision' as const,
          }],
          dateBadge: {
            box: { x: 0.052, y: 0.704, width: 0.186, height: 0.045 },
            align: 'center' as const,
            fillColor: '#c33436', textColor: '#ffffff', opacity: 0.96,
            cornerRadiusPx: 2, locale: 'ms-MY', format: 'day_month_year' as const,
            confidence: 0.93,
          },
        },
      }],
    }
    const slide = { ...input.slides[0], dateLabel: '4 Ogos 2026' }
    const html = buildCarouselSlideHtml({ ...input, styleProfile, slides: [slide] }, slide)

    expect(html).toContain('class="reference-overlay reference-overlay-0"')
    expect(html).toContain('top:0%;bottom:auto;width:100%;height:22%;background:linear-gradient(0deg')
    expect(html).toContain('class="reference-date-badge"')
    expect(html).toContain('left:5.2%;top:70.4%;width:18.6%;height:4.5%;background:#c33436')
    expect(html).toContain('>4 Ogos 2026</div>')
  })

  it('uses screenshot-card geometry as a placeholder for current-story media', () => {
    const slide = {
      ...input.slides[0],
      position: 2,
      kind: 'receipt' as const,
      styleArchetypeId: 'screenshot-card',
      styleArchetypeRole: 'screenshot_card' as const,
      resolvedImageUrl: 'https://example.com/current-story-document.jpg',
    }
    const html = buildCarouselSlideHtml({ ...input, slides: [input.slides[0], slide] }, slide)

    expect(html).toContain('data-style-archetype="screenshot-card"')
    expect(html).toContain('data-style-archetype-role="screenshot_card"')
    expect(html).toContain('current-story-document.jpg')
    expect(html).toContain('background-size:contain')
  })

  it('lets detected media override a text-only archetype and suppresses absent headline copy', () => {
    const textArchetype = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find(
      (archetype) => archetype.id === 'text-editorial',
    )!
    const styleProfile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      layoutAnalysisVersion: 1,
      referenceSequence: [{
        position: 2,
        archetypeId: 'text-editorial',
        layout: {
          source: 'reconciled_component_analysis' as const,
          confidence: 0.85,
          warnings: [],
          mediaBox: { x: 0, y: 0, width: 1, height: 0.7093 },
          headlineSlot: { ...textArchetype.slots.headline, presence: 'forbidden' as const },
          bodySlot: {
            ...textArchetype.slots.body,
            box: { x: 0.0758, y: 0.7593, width: 0.8033, height: 0.168 },
            presence: 'required' as const,
          },
        },
      }],
    }
    const slide = {
      ...input.slides[0],
      position: 2,
      kind: 'news' as const,
      styleArchetypeId: 'text-editorial',
      styleArchetypeRole: 'text_editorial' as const,
    }

    const html = buildCarouselSlideHtml({ ...input, styleProfile, slides: [slide] }, slide)
    expect(html).toContain('data-slide-kind="middle-image"')
    expect(html).toContain('class="middle-image-region"')
    expect(html).not.toContain('<h1>')
    expect(html).toContain('data-slot="body"')
  })

  it('uses archetype-specific colours instead of the global cover palette', () => {
    const styleProfile = {
      ...input.styleProfile,
      slideArchetypes: input.styleProfile.slideArchetypes.map((archetype) =>
        archetype.id === 'screenshot-card'
          ? {
              ...archetype,
              colors: {
                background: '#000000',
                foreground: '#ffffff',
                accent: '#6001d1',
              },
            }
          : archetype,
      ),
    }
    const slide = {
      ...input.slides[0],
      position: 2,
      kind: 'news' as const,
      styleArchetypeId: 'screenshot-card',
      styleArchetypeRole: 'screenshot_card' as const,
      resolvedImageUrl: 'https://example.com/current-story-document.jpg',
    }
    const html = buildCarouselSlideHtml({ ...input, styleProfile, slides: [input.slides[0], slide] }, slide)

    expect(html).toContain('background:#000000')
    expect(html).toContain('color:#ffffff')
    expect(html).toContain('color:#6001d1')
  })
})

describe('resolveCarouselTheme', () => {
  it('uses validated workspace colours and stable font fallbacks', () => {
    const identity = {
      name: 'Example',
      colors: { background: '#111111', accent: '#abcdef', text: 'invalid' },
      palette: ['#222222'],
      visualIdentity: null,
    } as unknown as BrandIdentity
    expect(resolveCarouselTheme(identity)).toEqual({
      background: '#111111',
      surface: '#222222',
      foreground: '#ffffff',
      muted: '#a1a1aa',
      accent: '#abcdef',
      colorProvenance: {
        primary: 'default',
        secondary: 'detected',
        accent: 'legacy',
        background: 'legacy',
        text: 'default',
      },
      headingFont: 'Arial, Helvetica, sans-serif',
      bodyFont: 'Arial, Helvetica, sans-serif',
      brandName: 'Example',
    })
  })
})

describe('preview safe area (ENG-416)', () => {
  it('positions the headline and body slots on the resolved geometry, not the raw slot box', () => {
    const renderInput = input
    const contract = resolveCarouselSafeAreaContract({
      profile: renderInput.styleProfile,
      slide: renderInput.slides[0],
      canvas: { width: renderInput.width, height: renderInput.height },
      hasBrandMark: Boolean(renderInput.theme.brandMarkUrl),
    })
    const html = buildCarouselSlideHtml(renderInput, renderInput.slides[0])

    const percent = (value: number) => Number((value * 100).toFixed(4)).toString()
    expect(html).toContain(`.slot-headline{left:${percent(contract.slots.headline.box.x)}%`)
    expect(html).toContain(`.slot-body{left:${percent(contract.slots.body.box.x)}%`)
  })

  it('never emits a slot that starts before the safe margin', () => {
    const renderInput = input
    const html = buildCarouselSlideHtml(renderInput, renderInput.slides[0])

    for (const match of html.matchAll(/\.slot-(headline|body)\{left:([\d.]+)%;top:([\d.]+)%/g)) {
      expect(Number(match[2])).toBeGreaterThanOrEqual(2.5)
      expect(Number(match[3])).toBeGreaterThanOrEqual(2.5)
    }
  })
})
