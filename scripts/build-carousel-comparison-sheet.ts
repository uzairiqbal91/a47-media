import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

import {
  carouselAnalysisGroundTruthSchema,
  evaluateCarouselAnalysis,
  extractDetectedSlideAnalysis,
  type AnalysisBox,
} from '../src/lib/content/eval/evaluate-carousel-analysis'
import { referenceCarouselAnalysisSchema } from '../src/lib/content/eval/carousel-reference-analysis'
import {
  carouselStyleProfileSchema,
  resolveCarouselSlideTextSlots,
  type CarouselTextSlotContract,
} from '../src/lib/content/carousel-style-profile'

const capturesRoot = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--captures='))?.slice('--captures='.length) ??
    'test-output/carousel-eval/captures',
)
const rendersRoot = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--renders='))?.slice('--renders='.length) ??
    'test-output/carousel-eval/full-pilot',
)
const annotationsRoot = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--annotations='))?.slice('--annotations='.length) ??
    'tests/fixtures/carousel-eval/ground-truth',
)
const fontClassifierFile = path.resolve(
  process.cwd(),
  process.argv.find((arg) => arg.startsWith('--font-classifier='))?.slice('--font-classifier='.length) ??
    'test-output/font-classifier-spike/results.json',
)

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function escapeHtml(value: string): string {
  return escapeXml(value).replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function boxStyle(box: AnalysisBox): string {
  return `left:${box.x * 100}%;top:${box.y * 100}%;width:${box.width * 100}%;height:${box.height * 100}%`
}

async function optionalJson(file: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function pngs(directory: string): Promise<string[]> {
  return (await readdir(directory))
    .filter((file) => file.endsWith('.png'))
    .sort()
    .map((file) => path.join(directory, file))
}

async function buildAccountSheet(account: string, outputRoot: string): Promise<number> {
  const references = await pngs(path.join(capturesRoot, account, 'reference'))
  const generated = await pngs(
    path.join(rendersRoot, account, 'free-ai-subscriptions', 'slides'),
  )
  if (references.length !== generated.length) {
    throw new Error(
      `${account}: reference count ${references.length} != generated count ${generated.length}`,
    )
  }
  const tileWidth = 360
  const tileHeight = 450
  const labelHeight = 48
  const gap = 18
  const rowHeight = tileHeight + labelHeight + gap
  const width = tileWidth * 2 + gap * 3
  const height = rowHeight * references.length + gap
  const composites: sharp.OverlayOptions[] = []
  for (let index = 0; index < references.length; index += 1) {
    for (const [column, item] of [references[index], generated[index]].entries()) {
      const left = gap + column * (tileWidth + gap)
      const top = gap + index * rowHeight
      const image = await sharp(item)
        .resize(tileWidth, tileHeight, { fit: 'contain', background: '#111113' })
        .png()
        .toBuffer()
      const label = Buffer.from(`
        <svg width="${tileWidth}" height="${labelHeight}" xmlns="http://www.w3.org/2000/svg">
          <rect width="100%" height="100%" fill="#18181b"/>
          <text x="14" y="31" fill="#fff" font-family="Arial" font-size="17" font-weight="700">
            ${escapeXml(`${column === 0 ? 'REFERENCE' : 'GENERATED'} · slide ${index + 1}`)}
          </text>
        </svg>`)
      composites.push({ input: image, left, top })
      composites.push({ input: label, left, top: top + tileHeight })
    }
  }
  await sharp({
    create: { width, height, channels: 4, background: '#08080a' },
  })
    .composite(composites)
    .png()
    .toFile(path.join(outputRoot, `${account}.png`))
  return references.length
}

async function main(): Promise<void> {
  const outputRoot = path.join(rendersRoot, 'comparisons')
  await mkdir(outputRoot, { recursive: true })
  const accounts = (await readdir(capturesRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const results: Array<{ account: string; slides: number }> = []
  for (const account of accounts) {
    try {
      results.push({ account, slides: await buildAccountSheet(account, outputRoot) })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
  }
  const fontClassifier = await optionalJson(fontClassifierFile) as {
    status?: string
    results?: Array<{
      account: string
      slide: number
      role: 'headline' | 'body'
      candidates?: Array<{ font: string; confidence: number }>
      bestInstalledCandidate?: { font: string; installedFont: string; rank: number; confidence: number } | null
    }>
  } | null
  const sections = await Promise.all(results.map(async ({ account, slides }) => {
    const profile = carouselStyleProfileSchema.parse(
      JSON.parse(await readFile(path.join(capturesRoot, account, 'style-profile.json'), 'utf8')),
    )
    const renderInput = await optionalJson(
      path.join(rendersRoot, account, 'free-ai-subscriptions', 'input.json'),
    ) as {
      theme?: {
        headingFontCategory?: string
        fontProvenance?: Record<string, { family?: string; file?: string; exact?: boolean; weight?: number }>
      }
      slides?: Array<{
        position: number
        kind: string
        styleArchetypeId?: string
        styleArchetypeRole?: 'cover' | 'photo_explainer' | 'screenshot_card' | 'text_editorial' | 'close_cta'
      }>
    } | null
    const renderedProof = await optionalJson(
      path.join(rendersRoot, account, 'free-ai-subscriptions', 'rendered.json'),
    ) as Array<{
      position: number
      headingFontLoaded?: boolean
      bodyFontLoaded?: boolean
      slotMetrics?: Record<string, {
        initialFontSizePx?: number
        finalFontSizePx?: number
        minimumFontSizePx?: number
        computedFontFamily?: string
        lines?: number
        overflow?: boolean
      }>
    }> | null
    const copyFitProof = await optionalJson(
      path.join(rendersRoot, account, 'free-ai-subscriptions', 'copy-fit.json'),
    ) as {
      rewriteEnabled?: boolean
      rewriteCount?: number
      slides?: Array<{
        position: number
        headlineWords: number
        bodyWords: number
        verdict: { status: string; reasons: string[] }
      }>
    } | null
    const rawComponentAnalysis = await optionalJson(
      path.join(capturesRoot, account, 'component-analysis.json'),
    )
    const componentAnalysis = rawComponentAnalysis
      ? referenceCarouselAnalysisSchema.parse(rawComponentAnalysis)
      : null
    const detected = componentAnalysis
      ? componentAnalysis.slides.map((slide) => ({
          position: slide.position,
          slideType: slide.slideType,
          components: slide.components.map((component) => ({
            role: component.role,
            box: component.box,
            presence: 'required' as const,
            align: component.align,
            uppercase: component.uppercase,
          })),
        }))
      : extractDetectedSlideAnalysis(profile)
    const rawGroundTruth = await optionalJson(path.join(annotationsRoot, `${account}.json`))
    const groundTruth = rawGroundTruth
      ? carouselAnalysisGroundTruthSchema.parse(rawGroundTruth)
      : null
    const analysisVerdict = groundTruth
      ? evaluateCarouselAnalysis({ profile, groundTruth, detectedSlides: detected })
      : null
    if (analysisVerdict) {
      await writeFile(
        path.join(outputRoot, `${account}-analysis-verdict.json`),
        JSON.stringify(analysisVerdict, null, 2),
      )
    }
    const rows = Array.from({ length: slides }, (_, index) => {
      const slide = (index + 1).toString().padStart(2, '0')
      const reference = path.relative(
        outputRoot,
        path.join(capturesRoot, account, 'reference', `${slide}.png`),
      )
      const generated = path.relative(
        outputRoot,
        path.join(
          rendersRoot,
          account,
          'free-ai-subscriptions',
          'slides',
          `${account}-offline-pilot-${slide}.png`,
        ),
      )
      const slideAnalysis = detected.find((item) => item.position === index + 1)
      const expected = groundTruth?.slides.find((item) => item.position === index + 1)
      const verdict = analysisVerdict?.slides.find((item) => item.position === index + 1)
      const sourceSlide = componentAnalysis?.slides.find((item) => item.position === index + 1)
      const renderMetric = renderedProof?.find((item) => item.position === index + 1)
      const fitProof = copyFitProof?.slides?.find((item) => item.position === index + 1)
      const detectedBoxes = (slideAnalysis?.components ?? []).map((component, componentIndex) => {
        const evidence = sourceSlide?.components[componentIndex]?.evidence
        const label = evidence
          ? `${component.role} · ${evidence.source} ${(evidence.confidence * 100).toFixed(0)}%`
          : component.role
        return `<span class="box detected ${component.role}" title="${escapeHtml(label)}" style="${boxStyle(component.box)}"><b>${escapeHtml(label)}</b></span>`
      }
      ).join('')
      const expectedBoxes = (expected?.components ?? []).map((component) =>
        `<span class="box expected ${component.role}" style="${boxStyle(component.box)}"><b>expected ${component.role}</b></span>`,
      ).join('')
      const status = !expected
        ? '<span class="status unlabelled">unlabelled</span>'
        : verdict?.passed
          ? '<span class="status pass">evaluation pass</span>'
          : '<span class="status fail">evaluation fail</span>'
      const metrics = verdict
        ? `<span>type expected ${escapeHtml(verdict.expectedType)} · detected ${escapeHtml(verdict.detectedType ?? 'missing')}</span>
           <span>F1 ${verdict.componentF1.toFixed(2)}</span>
           <span>IoU ${verdict.meanBoxIou.toFixed(2)}</span>`
        : `<span>detected ${escapeHtml(slideAnalysis?.slideType ?? 'missing')}</span>`
      const analysisStatus = sourceSlide
        ? `<span>${escapeHtml(sourceSlide.status)}</span>`
        : '<span>legacy profile-derived overlay</span>'
      const treatment = sourceSlide?.backgroundTreatment
      const treatmentStatus = treatment
        ? `<span>treatment ${escapeHtml(treatment.type)} · ${(treatment.confidence * 100).toFixed(0)}% · ${escapeHtml(treatment.source)}${treatment.opacity != null ? ` · opacity ${treatment.opacity.toFixed(2)}` : ''}</span>`
        : '<span>treatment unavailable</span>'
      const failures = verdict?.failures.length
        ? `<ul>${verdict.failures.map((failure) => `<li>${escapeHtml(failure)}</li>`).join('')}</ul>`
        : ''
      const headingMetric = renderMetric?.slotMetrics?.headline
      const bodyMetric = renderMetric?.slotMetrics?.body
      const headingProvenance = renderInput?.theme?.fontProvenance?.heading
      const bodyProvenance = renderInput?.theme?.fontProvenance?.body
      const detectedHeadline = sourceSlide?.components.find((component) => component.role === 'headline')
      const detectedBody = sourceSlide?.components.find((component) => component.role === 'body')
      const classifier = (role: 'headline' | 'body') => fontClassifier?.results?.find(
        (candidate) => candidate.account === account && candidate.slide === index + 1 && candidate.role === role,
      )
      const fontLine = (
        role: 'headline' | 'body',
        component: typeof detectedHeadline,
        provenance: typeof headingProvenance,
        metric: typeof headingMetric,
      ) => {
        if (!component && !provenance) return ''
        const classified = classifier(role)?.candidates?.[0]
        const detected = component?.typography
          ? `${component.typography.family} · ${component.typography.sizePx.toFixed(0)}px · ${component.typography.weight}`
          : component
            ? `${role} category unresolved`
            : 'not detected'
        const classifierProof = classified
          ? ` · classifier ${escapeHtml(classified.font)} ${(classified.confidence * 100).toFixed(1)}%`
          : ''
        const used = provenance
          ? `${escapeHtml(provenance.family ?? 'unresolved')}${provenance.file ? ` (${escapeHtml(provenance.file)})` : ''}${provenance.weight ? ` · ${provenance.weight}` : ''}`
          : 'unresolved'
        return `<span>${role} detected ${escapeHtml(detected)}${classifierProof} → used ${used}${metric?.computedFontFamily ? ` · browser ${escapeHtml(metric.computedFontFamily)}` : ''}</span>`
      }
      const renderSlide = renderInput?.slides?.find((candidate) => candidate.position === index + 1)
      const slotProof = renderSlide
        ? resolveCarouselSlideTextSlots(profile, renderSlide)
        : null
      const wordBudget = (
        role: 'headline' | 'body',
        words: number | undefined,
        slot: CarouselTextSlotContract,
      ) => slot
        ? `<span>${role} reference ${slot.observedWords != null ? `${slot.observedWords} observed · ` : ''}allowed ${slot.minWords}–${slot.maxWords} words → generated ${words ?? 0}</span>`
        : ''
      const renderProof = `<div class="render-proof">
        ${fontLine('headline', detectedHeadline, headingProvenance, headingMetric)}
        ${fontLine('body', detectedBody, bodyProvenance, bodyMetric)}
        <span>fonts loaded heading ${renderMetric?.headingFontLoaded ? 'yes' : 'no'} · body ${renderMetric?.bodyFontLoaded ? 'yes' : 'no'} · selected category ${escapeHtml(renderInput?.theme?.headingFontCategory ?? 'unknown')}</span>
        ${headingMetric ? `<span>headline ${headingMetric.initialFontSizePx?.toFixed(0) ?? '?'}px → ${headingMetric.finalFontSizePx?.toFixed(0) ?? '?'}px · min ${headingMetric.minimumFontSizePx?.toFixed(0) ?? '?'}px · ${headingMetric.lines ?? '?'} lines${headingMetric.overflow ? ' · overflow' : ''}</span>` : ''}
        ${bodyMetric ? `<span>body ${bodyMetric.initialFontSizePx?.toFixed(0) ?? '?'}px → ${bodyMetric.finalFontSizePx?.toFixed(0) ?? '?'}px · ${bodyMetric.lines ?? '?'} lines${bodyMetric.overflow ? ' · overflow' : ''}</span>` : ''}
        ${slotProof ? wordBudget('headline', fitProof?.headlineWords, slotProof.headline) : ''}
        ${slotProof ? wordBudget('body', fitProof?.bodyWords, slotProof.body) : ''}
        ${fitProof ? `<span>copy ${fitProof.verdict.status} · headline ${fitProof.headlineWords} words · body ${fitProof.bodyWords} words${fitProof.verdict.reasons.length ? ` · ${escapeHtml(fitProof.verdict.reasons.join(', '))}` : ''}</span>` : ''}
      </div>`
      return `<div class="pair">
        <figure><img src="${reference}"><figcaption>Reference · ${slide}</figcaption></figure>
        <figure class="analysis">
          <div class="overlay-canvas"><img src="${reference}">${expectedBoxes}${detectedBoxes}</div>
          <figcaption><span>Detected analysis · ${slide}</span>${status}</figcaption>
          <div class="metrics">${analysisStatus}${treatmentStatus}${metrics}</div>${failures}
        </figure>
        <figure><img src="${generated}"><figcaption>Generated · ${slide}</figcaption>${renderProof}</figure>
      </div>`
    }).join('\n')
    const profileFile = path.relative(outputRoot, path.join(capturesRoot, account, 'style-profile.json'))
    const copy = path.relative(outputRoot, path.join(capturesRoot, account, 'copy.json'))
    const renderVerdict = path.relative(
      outputRoot,
      path.join(rendersRoot, account, 'free-ai-subscriptions', 'verdict.json'),
    )
    const analysisSummary = analysisVerdict
      ? `<div class="summary ${analysisVerdict.passedSlides === analysisVerdict.scoredSlides ? 'pass' : 'fail'}">
          Analysis: ${analysisVerdict.passedSlides}/${analysisVerdict.scoredSlides} slides passed ·
          type ${(analysisVerdict.slideTypeAccuracy * 100).toFixed(0)}% ·
          component F1 ${analysisVerdict.meanComponentF1.toFixed(2)} ·
          box IoU ${analysisVerdict.meanBoxIou.toFixed(2)}
        </div>`
      : '<div class="summary unlabelled">No ground truth yet — overlays show detection only.</div>'
    return `<section><h2>${account} · ${slides} slides</h2>
      ${analysisSummary}
      <nav><a href="${profileFile}">detected style JSON</a><a href="${copy}">generated copy JSON</a><a href="${renderVerdict}">render verdict JSON</a>${analysisVerdict ? `<a href="${account}-analysis-verdict.json">analysis verdict JSON</a>` : ''}<a href="${account}.png">two-column contact sheet</a></nav>
      ${rows}
    </section>`
  }))
  await writeFile(
    path.join(outputRoot, 'review.html'),
    `<!doctype html><html><head><meta charset="utf-8"><title>Carousel fidelity review</title>
    <style>
      :root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#09090b;color:#fafafa;font:16px Arial,sans-serif}
      header,section{max-width:1240px;margin:auto;padding:28px}header{position:sticky;top:0;z-index:2;background:#09090be8;backdrop-filter:blur(12px)}
      h1,h2{margin:0 0 12px}p{color:#a1a1aa}nav{display:flex;gap:18px;flex-wrap:wrap;margin-bottom:22px}a{color:#5eead4}
      .pair{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin:0 0 28px;padding-bottom:28px;border-bottom:1px solid #27272a}
      figure{margin:0;background:#18181b;border-radius:10px;overflow:hidden}img{display:block;width:100%;aspect-ratio:4/5;object-fit:contain;background:#000}
      figcaption{padding:12px 16px;font-weight:700;display:flex;align-items:center;justify-content:space-between;gap:8px}
      .overlay-canvas{position:relative;aspect-ratio:4/5;background:#000}.overlay-canvas img{position:absolute;inset:0;height:100%}
      .box{position:absolute;border:3px solid;box-shadow:0 0 0 1px #0008}.box b{position:absolute;left:0;top:0;padding:3px 5px;background:#000d;font-size:11px;white-space:nowrap}
      .box.detected.media{border-color:#38bdf8}.box.detected.headline{border-color:#4ade80}.box.detected.body{border-color:#facc15}
      .box.detected.figure{border-color:#c084fc}.box.detected.decoration{border-color:#fb923c}
      .box.expected{border-style:dashed;border-color:#f43f5e}.box.expected b{top:auto;bottom:0;color:#fecdd3}
      .metrics,.render-proof{display:flex;flex-wrap:wrap;gap:10px;padding:0 16px 12px;color:#a1a1aa;font-size:12px}.render-proof{display:grid;gap:5px}.analysis ul{margin:0 16px 14px;padding-left:18px;color:#fda4af;font-size:12px}
      .status,.summary{border-radius:999px;padding:4px 8px;font-size:12px}.summary{display:inline-block;margin:0 0 14px}
      .pass{background:#052e16;color:#86efac}.fail{background:#4c0519;color:#fda4af}.unlabelled{background:#27272a;color:#d4d4d8}
      @media(max-width:1000px){.pair{grid-template-columns:1fr}}
    </style></head><body>
    <header><h1>Carousel analysis and fidelity evaluation</h1><p>Reference, detected component geometry, and generated output are evaluated separately. Solid boxes are detected; dashed pink boxes are human ground truth.</p></header>
    ${sections.join('\n')}</body></html>`,
  )
  console.log(JSON.stringify({ outputRoot, results }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
