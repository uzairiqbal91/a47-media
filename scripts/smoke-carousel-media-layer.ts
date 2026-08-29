/**
 * Read-only staging smoke test for one movable media layer in a Canva/PPTX export.
 *
 * Run:
 *   node --env-file='.env (1).local' --import tsx scripts/smoke-carousel-media-layer.ts [variant-id] [slide-position]
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createClient } from '@supabase/supabase-js'
import { createWorker, OEM, PSM } from 'tesseract.js'

import { downloadImageAsBase64 } from '../src/lib/net/safe-fetch'
import { loadHtmlCarouselContext } from '../src/lib/content/render-html-carousel'
import { mapCarouselRenderVariant } from '../src/lib/content/carousel-render-variants'
import { analyseReferenceSlide, type CarouselOcrWorker } from '../src/lib/content/eval/carousel-reference-analysis'
import { createCarouselCleanPlate } from '../src/lib/content/create-carousel-clean-plate'
import { recoverPrimaryCarouselMediaLayer } from '../src/lib/content/extract-carousel-media-layer'
import { compilePostRenderEditableManifest } from '../src/lib/content/reconstruct-ai-carousel-slide'
import { parseEditableCarouselDocument } from '../src/lib/content/editable-carousel-manifest'
import {
  createWorkspaceCarouselAssetResolver,
  exportEditableCarouselPptx,
} from '../src/lib/content/export-editable-carousel-pptx'

const DEFAULT_VARIANT_ID = 'e7a81408-d7c2-4f30-b511-cb00560939d8'
const variantId = process.argv[2] ?? DEFAULT_VARIANT_ID
const position = Math.max(1, Number.parseInt(process.argv[3] ?? '2', 10) || 2)
const outputDir = join(process.cwd(), 'public', 'smoke-tests', `carousel-media-layer-${variantId}-slide-${position}`)

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function asDataUrl(bytes: Buffer): string {
  return `data:image/png;base64,${bytes.toString('base64')}`
}

function report(params: {
  original: string
  clean: string
  base?: string
  media?: string
  mask?: string
  heatmap?: string
  candidate: unknown
  alphaDiagnostics?: unknown
  analysis: unknown
  status: string
  reasonCodes: string[]
  baseMethod?: string
  mediaMethod?: string
  pptxName?: string
}): string {
  const candidate = params.candidate as { box?: { x: number; y: number; width: number; height: number } } | undefined
  const box = candidate?.box
  const overlay = box
    ? `<div class="media-box" style="left:${box.x * 100}%;top:${box.y * 100}%;width:${box.width * 100}%;height:${box.height * 100}%"><span>Primary media</span></div>`
    : ''
  const card = (title: string, src: string | undefined, extra = '', checkerboard = false) => `<figure><figcaption>${escapeHtml(title)}</figcaption>${src ? `<div class="art${checkerboard ? ' checkerboard' : ''}"><img src="${escapeHtml(src)}">${extra}</div>` : '<div class="missing">Not produced</div>'}</figure>`
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Carousel media-layer smoke test</title><style>
  :root{font-family:Inter,system-ui,sans-serif;color:#172033;background:#eef2f7}*{box-sizing:border-box}body{margin:0}main{max-width:1500px;margin:auto;padding:32px}.hero,.panel{background:#fff;border:1px solid #d8e0e9;border-radius:16px;padding:24px;margin-bottom:22px}.hero h1{margin:0 0 10px}.chips{display:flex;gap:8px;flex-wrap:wrap}.chips span{border-radius:999px;background:#edf5ff;border:1px solid #cde2ff;padding:6px 10px;font:12px ui-monospace,monospace}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}figure{margin:0}figcaption{font-weight:700;margin:0 0 8px}.art{position:relative;aspect-ratio:4/5;background:#111;border:1px solid #cad3de;overflow:hidden}.art.checkerboard{background-color:#fff;background-image:linear-gradient(45deg,#ddd 25%,transparent 25%),linear-gradient(-45deg,#ddd 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#ddd 75%),linear-gradient(-45deg,transparent 75%,#ddd 75%);background-size:24px 24px;background-position:0 0,0 12px,12px -12px,-12px 0}.art img{width:100%;height:100%;object-fit:contain;display:block}.media-box{position:absolute;border:3px solid #ff3b30;box-shadow:0 0 0 1px white inset}.media-box span{position:absolute;top:-25px;left:-3px;background:#ff3b30;color:#fff;padding:4px 7px;font:700 11px ui-monospace,monospace}.missing{aspect-ratio:4/5;display:grid;place-items:center;background:#f7f7f7;color:#777}pre{background:#111827;color:#e5e7eb;border-radius:10px;padding:16px;overflow:auto;max-height:500px;font-size:11px}.pass{color:#087443}.fallback{color:#a33b00}@media(max-width:1000px){.grid{grid-template-columns:repeat(2,1fr)}}
  </style></head><body><main>
  <section class="hero"><h1>Movable media-layer smoke test</h1><p class="${params.status}"><b>${escapeHtml(params.status.toUpperCase())}</b> · ${escapeHtml(params.reasonCodes.join(', ') || 'no fallback reason')}</p><div class="chips"><span>variant ${escapeHtml(variantId)}</span><span>slide ${position}</span><span>base ${escapeHtml(params.baseMethod ?? 'not produced')}</span><span>media ${escapeHtml(params.mediaMethod ?? 'not produced')}</span>${params.pptxName ? `<span>PPTX ${escapeHtml(params.pptxName)}</span>` : ''}</div></section>
  <section class="panel grid">${card('Original generated slide + detected box', params.original, overlay)}${card('Text/logo clean plate', params.clean)}${card('Base with primary media removed', params.base)}${card('Independent Primary media layer', params.media, '', true)}${card('Recovered alpha mask', params.mask)}${card('Difference heatmap', params.heatmap)}</section>
  <section class="panel"><h2>Candidate and scan evidence</h2><pre>${escapeHtml(JSON.stringify({ candidate: params.candidate, alphaDiagnostics: params.alphaDiagnostics, analysis: params.analysis }, null, 2))}</pre></section>
  </main></body></html>`
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) throw new Error('Missing staging Supabase environment variables')
  const client = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })
  const { data, error } = await client.from('content_render_variants').select('*').eq('id', variantId).single()
  if (error || !data) throw new Error(`Variant lookup failed: ${error?.message ?? 'missing row'}`)
  const variant = mapCarouselRenderVariant(data as Record<string, unknown>)
  const context = await loadHtmlCarouselContext(
    variant.runId,
    client,
    variant.clientWorkspaceId,
    { assetResolution: 'stored_only' },
  )
  if (!context) throw new Error('Carousel context is unavailable')
  const slide = context.input.slides.find((item) => item.position === position)
  const sourceImageUrl = variant.imageUrls[position - 1]
  if (!slide || !sourceImageUrl) throw new Error(`Slide ${position} is unavailable`)
  const downloaded = await downloadImageAsBase64(sourceImageUrl)
  if (!downloaded) throw new Error('Generated slide could not be downloaded')
  const source = Buffer.from(downloaded.base64, 'base64')

  const worker = await createWorker('eng', OEM.LSTM_ONLY, { cachePath: join(tmpdir(), 'a47-tesseract-cache') })
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
  let analysis
  let clean
  let recovery
  try {
    analysis = await analyseReferenceSlide({ buffer: source, position, ocrWorker: worker as unknown as CarouselOcrWorker })
    clean = await createCarouselCleanPlate({ source, sourceImageUrl, headline: slide.headline, analysis })
    recovery = await recoverPrimaryCarouselMediaLayer({
      source,
      cleanBackground: clean.bytes,
      sourceImageUrl,
      headline: slide.headline,
      analysis,
    })
  } finally {
    await worker.terminate()
  }

  await mkdir(outputDir, { recursive: true })
  await writeFile(join(outputDir, 'original.png'), source)
  await writeFile(join(outputDir, 'clean-background.png'), clean.bytes)

  let pptxName: string | undefined
  if (recovery.status === 'extracted') {
    await writeFile(join(outputDir, 'base-background.png'), recovery.baseBackgroundBytes)
    await writeFile(join(outputDir, 'primary-media.png'), recovery.mediaBytes)
    if (recovery.alphaMaskBytes) await writeFile(join(outputDir, 'alpha-mask.png'), recovery.alphaMaskBytes)
    if (recovery.alphaHeatmapBytes) await writeFile(join(outputDir, 'alpha-heatmap.png'), recovery.alphaHeatmapBytes)
    const manifest = compilePostRenderEditableManifest({
      input: context.input,
      slide,
      total: context.input.slides.length,
      analysis,
      cleanBackgroundUrl: 'smoke://base-background',
      primaryMedia: {
        url: 'smoke://primary-media',
        box: recovery.candidate.box,
        fit: recovery.candidate.fit,
        confidence: recovery.candidate.confidence,
      },
      sourceVariantId: variant.id,
    }).manifest
    const document = parseEditableCarouselDocument({
      documentVersion: 1,
      classification: 'layered',
      reasonCodes: [],
      warnings: [],
      slides: [manifest],
    })
    const workspaceResolver = createWorkspaceCarouselAssetResolver({
      serviceClient: client,
      workspaceId: variant.clientWorkspaceId,
      supabaseUrl,
    })
    const pptx = await exportEditableCarouselPptx({
      document,
      resolveAsset: async (src) => src === 'smoke://base-background'
        ? asDataUrl(recovery.baseBackgroundBytes)
        : src === 'smoke://primary-media'
          ? asDataUrl(recovery.mediaBytes)
          : workspaceResolver(src),
    })
    pptxName = 'movable-media-smoke.pptx'
    await writeFile(join(outputDir, pptxName), pptx)
  }

  const html = report({
    original: 'original.png',
    clean: 'clean-background.png',
    base: recovery.status === 'extracted' ? 'base-background.png' : undefined,
    media: recovery.status === 'extracted' ? 'primary-media.png' : undefined,
    mask: recovery.status === 'extracted' && recovery.alphaMaskBytes ? 'alpha-mask.png' : undefined,
    heatmap: recovery.status === 'extracted' && recovery.alphaHeatmapBytes ? 'alpha-heatmap.png' : undefined,
    candidate: recovery.candidate,
    alphaDiagnostics: recovery.status === 'extracted' ? recovery.alphaDiagnostics : undefined,
    analysis,
    status: recovery.status === 'extracted' ? 'pass' : 'fallback',
    reasonCodes: recovery.reasonCodes,
    baseMethod: recovery.status === 'extracted' ? recovery.baseMethod : undefined,
    mediaMethod: recovery.status === 'extracted' ? recovery.mediaMethod : undefined,
    pptxName,
  })
  await writeFile(join(outputDir, 'report.html'), html, 'utf8')
  await writeFile(join(outputDir, 'result.json'), JSON.stringify({
    variantId,
    position,
    status: recovery.status,
    reasonCodes: recovery.reasonCodes,
    candidate: recovery.candidate,
    baseMethod: recovery.status === 'extracted' ? recovery.baseMethod : undefined,
    mediaMethod: recovery.status === 'extracted' ? recovery.mediaMethod : undefined,
    alphaDiagnostics: recovery.status === 'extracted' ? recovery.alphaDiagnostics : undefined,
    pptxName,
  }, null, 2))
  console.log(JSON.stringify({ outputDir, status: recovery.status, reasonCodes: recovery.reasonCodes, candidate: recovery.candidate, pptxName }, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exitCode = 1
})
