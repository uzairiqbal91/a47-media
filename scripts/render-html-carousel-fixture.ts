import path from 'node:path'
import { writeFile } from 'node:fs/promises'
import {
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
  type CarouselRenderInput,
} from '../src/lib/content/carousel-render-contract'
import { renderHtmlCarouselLocally } from '../src/lib/content/render-html-carousel-local'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '../src/lib/content/carousel-style-profile'
import { loadApprovedCarouselFont } from '../src/lib/content/carousel-font-registry'

const fixturePhoto = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#17324d"/><stop offset="1" stop-color="#a54026"/></linearGradient></defs>
  <rect width="1080" height="1350" fill="url(#g)"/>
  <circle cx="790" cy="390" r="250" fill="#f4d5bf" opacity=".75"/>
  <path d="M0 1040 L390 650 L650 930 L850 720 L1080 980 L1080 1350 L0 1350Z" fill="#10151b" opacity=".8"/>
</svg>`)}`

const input: CarouselRenderInput = {
  runId: 'html-carousel-fixture',
  contentOutputId: 'fixture-output',
  width: CAROUSEL_RENDER_WIDTH,
  height: CAROUSEL_RENDER_HEIGHT,
  theme: {
    background: '#0b0b0d',
    surface: '#18181b',
    foreground: '#ffffff',
    muted: '#a1a1aa',
    accent: '#f0612a',
    headingFont: 'BebasNeue-Regular',
    bodyFont: 'Arial, Helvetica, sans-serif',
    brandName: 'A47 Media',
  },
  styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
  slides: [
    {
      position: 1,
      kind: 'cover',
      eyebrow: 'Court ruling',
      headline: 'Government and police ordered to pay RM195,000',
      highlightPhrase: 'ordered to pay RM195,000',
      body: 'Thirteen activists won damages over wrongful arrests during a 2021 memorial vigil.',
      sourceLine: 'Source image: verified article fixture',
      resolvedImageUrl: fixturePhoto,
      asset: { assetType: 'real_photo', reasonCode: 'operator_source_primary_image' },
    },
    {
      position: 2,
      kind: 'news',
      eyebrow: 'What happened',
      headline: 'The court found the arrests unlawful',
      body: 'The ruling awarded compensation to 13 activists arrested while attending a peaceful memorial vigil.',
      asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
    },
    {
      position: 3,
      kind: 'receipt',
      eyebrow: 'The receipt',
      headline: 'RM195,000 in total damages',
      attribution: 'Awarded across the thirteen claimants',
      asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
    },
    {
      position: 4,
      kind: 'decode',
      eyebrow: 'Why it matters',
      headline: 'Public authorities can be held accountable',
      body: 'The judgment reinforces that peaceful assembly does not remove a person’s protections against unlawful detention.',
      asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
    },
    {
      position: 5,
      kind: 'close',
      eyebrow: 'The takeaway',
      headline: 'Document the facts. Preserve the record.',
      body: 'Clear evidence and credible reporting turn a moment into an accountable public record.',
      sourceLine: 'Free Malaysia Today · Malaysiakini · Head Topics',
      asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
    },
  ],
}

const outputDir = path.resolve(process.cwd(), 'scripts/test-output/html-carousel')

async function main(): Promise<void> {
  const [heading, body, bodyBold, accent] = await Promise.all([
    loadApprovedCarouselFont(input.theme.headingFont, 'heading'),
    loadApprovedCarouselFont(input.theme.bodyFont, 'body'),
    loadApprovedCarouselFont(input.theme.bodyFont, 'body_bold'),
    loadApprovedCarouselFont(input.theme.headingFont, 'accent'),
  ])
  input.theme.headingFontDataUrl = heading.dataUrl
  input.theme.headingFontWeight = heading.weight
  input.theme.headingFontResolvedName = heading.family
  input.theme.headingFontResolvedFile = heading.file
  input.theme.headingFontMatched = heading.matched
  input.theme.bodyFontDataUrl = body.dataUrl
  input.theme.bodyFontWeight = body.weight
  input.theme.bodyBoldFontDataUrl = bodyBold.dataUrl
  input.theme.bodyBoldFontWeight = bodyBold.weight
  input.theme.accentFont = accent.family
  input.theme.accentFontDataUrl = accent.dataUrl
  input.theme.accentFontWeight = accent.weight
  const provenance = (font: typeof heading) => ({
    family: font.family, file: font.file, weight: font.weight, style: 'normal' as const, source: 'bundled' as const,
    selectionSource: 'bundled_fallback' as const, confidence: null, exact: font.matched,
  })
  input.theme.fontProvenance = {
    heading: provenance(heading), body: provenance(body), bodyBold: provenance(bodyBold), accent: provenance(accent),
  }
  const rendered = await renderHtmlCarouselLocally(input, outputDir)
  await writeFile(path.join(outputDir, 'font-proof.json'), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    provenance: input.theme.fontProvenance,
    slides: rendered.map((slide) => ({
      position: slide.position,
      headingLoaded: slide.headingFontLoaded,
      bodyLoaded: slide.bodyFontLoaded,
      bodyBoldLoaded: slide.bodyBoldFontLoaded,
      accentLoaded: slide.accentFontLoaded,
      contentOverflow: slide.contentOverflow,
    })),
  }, null, 2)}\n`)
  for (const slide of rendered) {
    console.log(
      `slide ${slide.position}: ${slide.pngPath} (fit=${slide.fitScale}, heading=${slide.headingFontLoaded}, body=${slide.bodyFontLoaded}, bodyBold=${slide.bodyBoldFontLoaded}, accent=${slide.accentFontLoaded})`,
    )
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
