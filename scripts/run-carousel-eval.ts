import { readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { config } from 'dotenv'

import {
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
  type CarouselRenderInput,
  type CarouselRenderSlide,
  type RenderedCarouselSlide,
} from '../src/lib/content/carousel-render-contract'
import { evaluateCarouselRender } from '../src/lib/content/eval/evaluate-carousel-render'
import { parseCarouselEvalCorpus } from '../src/lib/content/eval/carousel-eval-schema'
import { referenceCarouselAnalysisSchema } from '../src/lib/content/eval/carousel-reference-analysis'
import { compileCarouselReferenceLayouts } from '../src/lib/content/compile-carousel-reference-layout'
import { renderHtmlCarouselLocally } from '../src/lib/content/render-html-carousel-local'
import {
  headingFontRequestForCategory,
  loadApprovedCarouselFont,
} from '../src/lib/content/carousel-font-registry'
import {
  evaluateCarouselCopyFit,
  rewriteCarouselCopyToFit,
} from '../src/lib/content/carousel-copy-fit'
import {
  carouselStyleProfileSchema,
  type CarouselStyleProfile,
} from '../src/lib/content/carousel-style-profile'

config({ path: path.resolve(process.cwd(), '.env.local') })

function slideKind(position: number): CarouselRenderSlide['kind'] {
  if (position === 1) return 'cover'
  if (position % 4 === 3) return 'receipt'
  if (position % 4 === 0) return 'decode'
  return 'news'
}

interface GeneratedCopy {
  slides: Array<{ headline: string; highlight_phrase: string; body: string }>
  caption: string
}

function mimeForFile(file: string): string {
  if (file.endsWith('.png')) return 'image/png'
  if (file.endsWith('.webp')) return 'image/webp'
  return 'image/jpeg'
}

async function fileToDataUrl(file: string): Promise<string> {
  return `data:${mimeForFile(file)};base64,${(await readFile(file)).toString('base64')}`
}

async function buildInput(params: {
  accountId: string
  handle: string
  articleTitle: string
  articleImage: string
  profile: CarouselStyleProfile
  copy: GeneratedCopy
}): Promise<CarouselRenderInput> {
  const colors = params.profile.colors ?? {
    background: '#050505',
    foreground: '#ffffff',
    accent: '#00b889',
  }
  const slides: CarouselRenderSlide[] = params.copy.slides.map((copySlide, index) => {
    const position = index + 1
    const sequence = params.profile.referenceSequence[index]
    const archetype = params.profile.slideArchetypes.find(
      (candidate) => candidate.id === sequence?.archetypeId,
    )
    const cover = position === 1
    const needsImage = Boolean(sequence?.layout?.mediaBox || (archetype && archetype.mediaMode !== 'none'))
    return {
      position,
      kind: cover ? 'cover' : slideKind(position),
      eyebrow: cover ? 'AI access' : undefined,
      headline: copySlide.headline,
      highlightPhrase: copySlide.highlight_phrase || undefined,
      body: copySlide.body,
      sourceLine: params.articleTitle,
      ...(needsImage ? { resolvedImageUrl: params.articleImage } : {}),
      styleArchetypeId: sequence?.archetypeId,
      styleArchetypeRole: archetype?.role,
      styleArchetypeReason: 'reference_position_match',
      asset: needsImage
        ? {
            assetType: 'real_photo',
            reasonCode: cover ? 'operator_source_primary_image' : 'verified_source_relevant_image',
            rationale:
              position === 1
                ? 'Article lead image'
                : 'Offline fidelity evaluation reuses the grounded article lead image where the reference position requires media.',
          }
        : { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
    }
  })

  const headingCategory = params.profile.heading.family === 'serif'
    ? 'serif'
    : params.profile.heading.family === 'condensed_sans'
      ? 'condensed_sans'
      : 'sans'
  const headingRequest = headingFontRequestForCategory(params.profile.heading.family)
  const [heading, body, bodyBold, accent] = await Promise.all([
    loadApprovedCarouselFont(headingRequest, 'heading'),
    loadApprovedCarouselFont('Montserrat', 'body'),
    loadApprovedCarouselFont('Montserrat', 'body_bold'),
    loadApprovedCarouselFont(headingRequest, 'accent'),
  ])
  const provenance = (font: typeof heading) => ({
    family: font.family,
    file: font.file,
    weight: font.weight,
    style: 'normal' as const,
    source: 'bundled' as const,
    selectionSource: 'bundled_fallback' as const,
    confidence: null,
    exact: font.matched,
    variable: font.variable,
    ...(font.matched ? {} : { fallbackReason: 'approved_bundle_family_substitute' }),
  })

  return {
    runId: `${params.accountId}-offline-pilot`,
    contentOutputId: `${params.accountId}-offline-pilot`,
    width: CAROUSEL_RENDER_WIDTH,
    height: CAROUSEL_RENDER_HEIGHT,
    theme: {
      background: colors.background,
      surface: colors.background,
      foreground: colors.foreground,
      muted: colors.foreground,
      accent: colors.accent,
      headingFont: heading.family,
      headingFontCategory: headingCategory,
      headingFontDataUrl: heading.dataUrl,
      headingFontResolvedName: heading.family,
      headingFontResolvedFile: heading.file,
      headingFontMatched: heading.matched,
      headingFontWeight: heading.weight,
      headingFontVariable: heading.variable,
      bodyFont: body.family,
      bodyFontDataUrl: body.dataUrl,
      bodyFontWeight: body.weight,
      bodyFontVariable: body.variable,
      bodyBoldFontDataUrl: bodyBold.dataUrl,
      bodyBoldFontWeight: bodyBold.weight,
      bodyBoldFontVariable: bodyBold.variable,
      accentFont: accent.family,
      accentFontDataUrl: accent.dataUrl,
      accentFontWeight: accent.weight,
      accentFontVariable: accent.variable,
      fontProvenance: {
        heading: provenance(heading),
        body: provenance(body),
        bodyBold: provenance(bodyBold),
        accent: provenance(accent),
      },
      brandName: params.handle,
    },
    styleProfile: params.profile,
    slides,
  }
}

function copyMetricFor(rendered: RenderedCarouselSlide) {
  return {
    headlineLines: rendered.slotMetrics?.headline?.lines ?? 0,
    bodyLines: rendered.slotMetrics?.body?.lines ?? 0,
    fitScale: rendered.fitScale,
    headlineOverflow: rendered.slotMetrics?.headline?.overflow ?? false,
    bodyOverflow: rendered.slotMetrics?.body?.overflow ?? false,
  }
}

function copyFitProof(input: CarouselRenderInput, rendered: RenderedCarouselSlide[]) {
  return input.slides.map((slide) => {
    const result = rendered.find((candidate) => candidate.position === slide.position)
    const metric = result ? copyMetricFor(result) : {
      headlineLines: 0,
      bodyLines: 0,
      fitScale: 1,
      headlineOverflow: true,
      bodyOverflow: true,
    }
    const verdict = evaluateCarouselCopyFit(
      slide,
      metric,
      input.styleProfile,
      input.slides.filter((candidate) => candidate.position !== slide.position).map((candidate) => candidate.headline),
    )
    return {
      position: slide.position,
      headline: slide.headline,
      headlineWords: slide.headline.trim().split(/\s+/).filter(Boolean).length,
      bodyWords: slide.body?.trim().split(/\s+/).filter(Boolean).length ?? 0,
      metric,
      verdict,
    }
  })
}

async function rewriteOfflineCopy(params: {
  input: CarouselRenderInput
  rendered: RenderedCarouselSlide[]
  articleTitle: string
  articleSummary: string
}): Promise<number> {
  let rewrites = 0
  for (const slide of params.input.slides) {
    const renderedSlide = params.rendered.find((candidate) => candidate.position === slide.position)
    if (!renderedSlide) continue
    const metric = copyMetricFor(renderedSlide)
    const siblingSlides = params.input.slides.filter((candidate) => candidate.position !== slide.position)
    const verdict = evaluateCarouselCopyFit(
      slide,
      metric,
      params.input.styleProfile,
      siblingSlides.map((candidate) => candidate.headline),
    )
    if (verdict.status === 'pass') continue
    const rewritten = await rewriteCarouselCopyToFit({
      slide,
      metric,
      profile: params.input.styleProfile,
      articleTitle: params.articleTitle,
      articleSummary: params.articleSummary,
      reasons: verdict.reasons,
      siblingSlides,
    })
    if (!rewritten) continue
    Object.assign(slide, rewritten)
    rewrites += 1
  }
  return rewrites
}

async function main(): Promise<void> {
  const corpusPath = path.resolve(
    process.cwd(),
    process.argv.find((arg) => arg.startsWith('--corpus='))?.slice('--corpus='.length) ??
      'tests/fixtures/carousel-eval/pilot.json',
  )
  const outputRoot = path.resolve(
    process.cwd(),
    process.argv.find((arg) => arg.startsWith('--output='))?.slice('--output='.length) ??
      'test-output/carousel-eval/full-pilot',
  )
  const capturesRoot = path.resolve(
    process.cwd(),
    process.argv.find((arg) => arg.startsWith('--captures='))?.slice('--captures='.length) ??
      'test-output/carousel-eval/captures',
  )
  const articleRoot = path.resolve(
    process.cwd(),
    process.argv.find((arg) => arg.startsWith('--article='))?.slice('--article='.length) ??
      'test-output/carousel-eval/article',
  )
  const corpus = parseCarouselEvalCorpus(JSON.parse(await readFile(corpusPath, 'utf8')))
  const rewriteCopy = process.argv.includes('--rewrite-copy')
  const articleCapture = JSON.parse(await readFile(path.join(articleRoot, 'article.json'), 'utf8')) as {
    localImage: string
  }
  const articleImage = await fileToDataUrl(path.join(articleRoot, articleCapture.localImage))
  await mkdir(outputRoot, { recursive: true })

  const summary: Array<Record<string, unknown>> = []
  for (const account of corpus.accounts) {
    const caseFixture = account.cases[0]
    const accountDir = path.join(outputRoot, account.id, caseFixture.id)
    await mkdir(accountDir, { recursive: true })

    if (account.selectedStyle.status === 'unavailable') {
      const skipped = {
        accountId: account.id,
        status: 'skipped',
        stage: 'style_contract',
        reasonCode: account.selectedStyle.reasonCode,
        inspectedPostCount: account.selectedStyle.inspectedPostCount,
      }
      await writeFile(path.join(accountDir, 'verdict.json'), JSON.stringify(skipped, null, 2))
      summary.push(skipped)
      continue
    }

    const detectedProfile = carouselStyleProfileSchema.parse(
      JSON.parse(
        await readFile(path.join(capturesRoot, account.id, 'style-profile.json'), 'utf8'),
      ),
    )
    const componentAnalysisRaw = await readFile(
      path.join(capturesRoot, account.id, 'component-analysis.json'),
      'utf8',
    ).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    const componentAnalysis = componentAnalysisRaw
      ? referenceCarouselAnalysisSchema.parse(JSON.parse(componentAnalysisRaw))
      : null
    // The capture and analysis stages may be run independently. Compile at the consumption
    // boundary as well so a valid component-analysis file can never be silently ignored by the
    // renderer merely because style-profile.json predates layout compilation.
    const profile = componentAnalysis
      ? compileCarouselReferenceLayouts(detectedProfile, componentAnalysis)
      : detectedProfile
    const copy = JSON.parse(
      await readFile(path.join(capturesRoot, account.id, 'copy.json'), 'utf8'),
    ) as GeneratedCopy
    if (copy.slides.length !== account.selectedStyle.expectedSlideCount) {
      throw new Error(
        `${account.id}: copy count ${copy.slides.length} does not match selected style ${account.selectedStyle.expectedSlideCount}`,
      )
    }
    const input = await buildInput({
      accountId: account.id,
      handle: account.instagramHandle,
      articleTitle: caseFixture.articleTitle,
      articleImage,
      profile,
      copy,
    })
    const slidesDir = path.join(accountDir, 'slides')
    let rendered = await renderHtmlCarouselLocally(input, slidesDir)
    let rewriteCount = 0
    if (rewriteCopy) {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const rewrites = await rewriteOfflineCopy({
          input,
          rendered,
          articleTitle: caseFixture.articleTitle,
          articleSummary: caseFixture.articleSummary,
        })
        rewriteCount += rewrites
        if (rewrites === 0) break
        rendered = await renderHtmlCarouselLocally(input, slidesDir)
      }
    }
    const copyProof = copyFitProof(input, rendered)
    const verdict = evaluateCarouselRender({
      input,
      rendered,
      expectedSlideCount: account.selectedStyle.expectedSlideCount,
      requirePositionalMapping: true,
    })
    const result = {
      accountId: account.id,
      status: verdict.passed ? 'passed' : 'failed',
      referencePostUrl: account.selectedStyle.postUrl,
      ...verdict,
    }
    await Promise.all([
      writeFile(path.join(accountDir, 'input.json'), JSON.stringify({
        ...input,
        slides: input.slides.map(({ resolvedImageUrl, ...slide }) => ({
          ...slide,
          imageAssigned: Boolean(resolvedImageUrl),
        })),
      }, null, 2)),
      writeFile(path.join(accountDir, 'verdict.json'), JSON.stringify(result, null, 2)),
      writeFile(path.join(accountDir, 'rendered.json'), JSON.stringify(rendered, null, 2)),
      writeFile(path.join(accountDir, 'copy-fit.json'), JSON.stringify({
        rewriteEnabled: rewriteCopy,
        rewriteCount,
        slides: copyProof,
      }, null, 2)),
    ])
    summary.push(result)
  }

  const aggregate = {
    corpusVersion: corpus.version,
    accounts: summary.length,
    passed: summary.filter((result) => result.status === 'passed').length,
    failed: summary.filter((result) => result.status === 'failed').length,
    skipped: summary.filter((result) => result.status === 'skipped').length,
    results: summary,
  }
  await writeFile(path.join(outputRoot, 'summary.json'), JSON.stringify(aggregate, null, 2))
  console.log(JSON.stringify({
    outputRoot,
    accounts: aggregate.accounts,
    passed: aggregate.passed,
    failed: aggregate.failed,
    skipped: aggregate.skipped,
  }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
