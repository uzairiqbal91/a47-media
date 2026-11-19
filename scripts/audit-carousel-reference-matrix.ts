/**
 * ENG-375 read-only carousel reference matrix.
 *
 * Dry run (prompts/manifests only):
 *   node --env-file=.env.local --import tsx scripts/audit-carousel-reference-matrix.ts --manifest scripts/fixtures/carousel-reference-matrix.example.json
 *
 * Opt-in provider generation (still no Supabase writes): add --generate.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import { createWorker, OEM, PSM } from 'tesseract.js'

import { generateGraphicImage } from '../src/lib/ai/generate-graphic-image'
import { loadBrandIdentity } from '../src/lib/brand/brand-identity'
import { buildCarouselAiRawReferencePrompt } from '../src/lib/content/carousel-ai-reference-prompt'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '../src/lib/content/carousel-style-profile'
import { resolveCarouselTheme } from '../src/lib/content/carousel-theme'
import {
  buildRawCarouselReferenceManifests,
  sanitizeCarouselReferenceManifest,
  type RawCarouselStyleReference,
} from '../src/lib/content/carousel-reference-manifest'
import { CAROUSEL_RENDER_HEIGHT, CAROUSEL_RENDER_WIDTH, type CarouselRenderInput } from '../src/lib/content/carousel-render-contract'
import {
  assertReferenceVariableIsolation,
  carouselReferenceMatrixSchema,
  compareCarouselOcrCopy,
  matrixSlideToRenderSlide,
  visibleCopyFields,
} from '../src/lib/content/eval/carousel-reference-matrix'
import {
  extractOcrTextComponents,
  type CarouselOcrWorker,
} from '../src/lib/content/eval/carousel-reference-analysis'
import { loadSelectedStyleReferenceUrls } from '../src/lib/content/carousel-style-profile'

interface CliOptions {
  manifestPath: string
  outputRoot: string
  generate: boolean
}

function parseOptions(argv: string[]): CliOptions {
  const valueAfter = (flag: string) => {
    const index = argv.indexOf(flag)
    return index >= 0 ? argv[index + 1] : undefined
  }
  return {
    manifestPath: valueAfter('--manifest') ?? 'scripts/fixtures/carousel-reference-matrix.example.json',
    outputRoot: valueAfter('--output') ?? 'audit-output/carousel-reference-matrix',
    generate: argv.includes('--generate'),
  }
}

function safeSegment(value: string): string {
  return value.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'case'
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#039;')
}

async function referencesForCase(
  referenceCase: ReturnType<typeof carouselReferenceMatrixSchema.parse>['cases'][number],
  selectedIds: string[],
  service: SupabaseClient,
): Promise<RawCarouselStyleReference[]> {
  if (referenceCase.references.type === 'none') return []
  if (referenceCase.references.type === 'urls') {
    return referenceCase.references.urls.map((url) => ({ url }))
  }
  const assetIds = referenceCase.references.type === 'workspace_selected'
    ? selectedIds
    : referenceCase.references.assetIds
  const urls = await loadSelectedStyleReferenceUrls(assetIds, service)
  return urls.map((url, index) => ({ url, sourceAssetId: assetIds[index] }))
}

function htmlReport(report: Record<string, any>): string {
  const cards = report.cases.map((entry: any) => `
    <section class="card">
      <h2>${escapeHtml(entry.label)}</h2>
      <p><b>Category:</b> ${escapeHtml(entry.category)} · <b>References:</b> ${entry.referenceCount} · <b>Status:</b> ${escapeHtml(entry.status)}</p>
      ${entry.slides.map((slide: any) => `
        <article class="slide">
          <div>${slide.imageFile ? `<img src="./${escapeHtml(slide.imageFile)}" alt="Generated slide ${slide.position}">` : '<div class="placeholder">Dry run — no provider call</div>'}</div>
          <div><h3>Slide ${slide.position}</h3><p><b>OCR:</b> ${escapeHtml(slide.copyAudit?.status ?? 'not_run')}</p><pre>${escapeHtml(slide.prompt)}</pre></div>
        </article>`).join('')}
    </section>`).join('')
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(report.name)}</title><style>
    body{margin:0;background:#eef1f5;color:#151515;font:15px/1.45 system-ui,sans-serif}.page{max-width:1400px;margin:auto;padding:28px}.card{background:white;border:1px solid #d8dde6;border-radius:14px;padding:20px;margin:18px 0}.slide{display:grid;grid-template-columns:minmax(260px,420px) 1fr;gap:20px;margin-top:20px}.slide img{width:100%;display:block;background:#111}.placeholder{aspect-ratio:4/5;background:#e8ebf0;display:grid;place-items:center;color:#667085}pre{white-space:pre-wrap;max-height:420px;overflow:auto;background:#101828;color:#f9fafb;padding:15px;border-radius:8px}@media(max-width:800px){.slide{grid-template-columns:1fr}}
  </style></head><body><main class="page"><h1>${escapeHtml(report.name)}</h1><p>Experiment ${escapeHtml(report.experimentId)} · Frozen input ${escapeHtml(report.frozenFingerprint)} · Generate ${report.generate}</p>${cards}</main></body></html>`
}

async function main() {
  const options = parseOptions(process.argv.slice(2))
  const raw = JSON.parse(await readFile(path.resolve(options.manifestPath), 'utf8'))
  const matrix = carouselReferenceMatrixSchema.parse(raw)
  const isolation = assertReferenceVariableIsolation(matrix)
  const required = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']
  if (options.generate) required.push('OPENROUTER_API_KEY')
  for (const name of required) if (!process.env[name]) throw new Error(`Missing ${name}`)

  const service = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )
  const brand = await loadBrandIdentity(matrix.workspaceId, service, {
    withImageBranding: true,
    suppressGuidelineApprovalAlert: true,
  })
  if (brand.workspaceId !== matrix.workspaceId || !brand.name.trim()) {
    throw new Error(`Brand workspace ${matrix.workspaceId} could not be resolved; refusing a default-brand audit`)
  }
  const theme = resolveCarouselTheme(brand)
  const selectedIds = brand.visualIdentity?.style_reference_asset_ids ?? []
  const probeSlides = matrix.slides
    .filter((slide) => matrix.probePositions.includes(slide.position))
    .map(matrixSlideToRenderSlide)
  const input: CarouselRenderInput = {
    runId: `audit-${isolation.frozenFingerprint}`,
    contentOutputId: `audit-${isolation.frozenFingerprint}`,
    width: CAROUSEL_RENDER_WIDTH,
    height: CAROUSEL_RENDER_HEIGHT,
    theme,
    styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    slides: probeSlides,
  }

  const experimentId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${isolation.frozenFingerprint}`
  const outputDir = path.resolve(options.outputRoot, experimentId)
  await mkdir(outputDir, { recursive: true })
  const ocrWorker = options.generate ? await createWorker('eng', OEM.LSTM_ONLY) : null
  if (ocrWorker) await ocrWorker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
  const cases: any[] = []
  try {
    for (const referenceCase of matrix.cases) {
      const styleReferences = await referencesForCase(referenceCase, selectedIds, service)
      const manifests = buildRawCarouselReferenceManifests({ input, styleReferences })
      const slides: any[] = []
      for (let index = 0; index < input.slides.length; index++) {
        const slide = input.slides[index]
        const manifest = manifests[index]
        const prompt = buildCarouselAiRawReferencePrompt({ input, slide, manifest })
        const row: any = {
          position: slide.position,
          expectedCopy: visibleCopyFields(slide),
          prompt,
          referenceManifest: sanitizeCarouselReferenceManifest(manifest),
          referenceRoles: manifest.entries.map((entry) => entry.role),
          copyAudit: null,
        }
        if (options.generate) {
          try {
            const startedAt = Date.now()
            const generated = await generateGraphicImage({
              prompt,
              model: 'gpt-image-2.5-flare',
              aspectRatio: '4:5',
              referenceImageUrls: manifest.entries.map((entry) => entry.url),
              referenceLabels: manifest.entries.map((entry) => entry.role),
              quality: 'medium',
              resolution: '1K',
              budgetMs: 180_000,
            })
            const file = `${safeSegment(referenceCase.id)}-slide-${slide.position}.png`
            const png = await sharp(generated.bytes).resize(1080, 1350, { fit: 'cover' }).png().toBuffer()
            await writeFile(path.join(outputDir, file), png)
            const components = await extractOcrTextComponents(
              png,
              ocrWorker as unknown as CarouselOcrWorker,
            ).catch(() => [])
            const detectedText = components.map((component) => component.text).join('\n')
            row.imageFile = file
            row.model = generated.model
            row.fellBackFrom = generated.fellBackFrom
            row.referenceTrace = generated.referenceTrace
            row.latencyMs = Date.now() - startedAt
            row.copyAudit = compareCarouselOcrCopy(row.expectedCopy, detectedText)
          } catch (error) {
            row.error = error instanceof Error ? error.message : String(error)
          }
        }
        slides.push(row)
      }
      cases.push({
        id: referenceCase.id,
        label: referenceCase.label,
        category: referenceCase.category,
        profile: referenceCase.profile,
        referenceCount: styleReferences.length,
        status: slides.some((slide) => slide.error) ? 'partial_failure' : options.generate ? 'generated' : 'dry_run',
        slides,
      })
    }
  } finally {
    await ocrWorker?.terminate()
  }

  const report = {
    version: 1,
    experimentId,
    generatedAt: new Date().toISOString(),
    name: matrix.name,
    frozenFingerprint: isolation.frozenFingerprint,
    generate: options.generate,
    databaseWrites: 0,
    model: 'gpt-image-2.5-flare',
    requestedAspectRatio: '4:5',
    providerAspectRatio: '3:4',
    finalNormalization: '1080x1350 cover crop',
    brand: {
      workspaceId: matrix.workspaceId,
      name: brand.name,
      palette: brand.palette,
      resolvedTheme: { background: theme.background, foreground: theme.foreground, accent: theme.accent },
      logoIncluded: Boolean(theme.brandMarkUrl),
      generalBrandImageCount: brand.referenceImageUrls.length,
      generalBrandImagesPassed: false,
    },
    frozenNews: matrix.news,
    probePositions: matrix.probePositions,
    cases,
  }
  await writeFile(path.join(outputDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(path.join(outputDir, 'report.html'), htmlReport(report))
  console.log(JSON.stringify({
    experimentId,
    outputDir,
    cases: cases.length,
    probesPerCase: probeSlides.length,
    generate: options.generate,
    databaseWrites: 0,
    frozenFingerprint: isolation.frozenFingerprint,
  }, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
