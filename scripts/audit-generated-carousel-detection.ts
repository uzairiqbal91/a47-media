/**
 * Read-only audit of final carousel artwork using the production Gemini scanner plus
 * an independent Tesseract OCR pass. Produces a standalone HTML comparison report.
 *
 * Run:
 *   node --env-file='.env (1).local' --import tsx scripts/audit-generated-carousel-detection.ts [variant-id]
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import { createWorker, OEM, PSM } from 'tesseract.js'

import {
  analyseReferenceSlide,
  extractOcrTextComponents,
  type CarouselOcrWorker,
  type ReferenceSlideAnalysis,
} from '../src/lib/content/eval/carousel-reference-analysis'

const DEFAULT_VARIANT_ID = '7757cffe-89b2-4f8e-8a08-417b6e39d722'
const variantId = process.argv[2] ?? DEFAULT_VARIANT_ID
const outputPath = join(
  process.cwd(),
  'public',
  'smoke-tests',
  `generated-carousel-detection-${variantId}.html`,
)

type Component = ReferenceSlideAnalysis['components'][number]

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function safeJson(value: unknown): string {
  return escapeHtml(JSON.stringify(value, null, 2))
}

function componentColor(role: Component['role']): string {
  if (role === 'logo') return '#7c3aed'
  if (role === 'media' || role === 'figure' || role === 'screenshot' || role === 'document') return '#2563eb'
  if (role === 'headline' || role === 'body') return '#ef4444'
  if (role === 'pill') return '#059669'
  if (role === 'progress') return '#0891b2'
  if (role === 'footer') return '#64748b'
  return '#d97706'
}

function overlayBox(component: Component, source: 'gemini' | 'ocr', index: number): string {
  const color = source === 'ocr' ? '#f59e0b' : componentColor(component.role)
  const label = source === 'ocr'
    ? `OCR ${index + 1} · ${component.role}`
    : `${index + 1} · ${component.role}`
  const { x, y, width, height } = component.box
  return `<div class="box ${source}" style="left:${x * 100}%;top:${y * 100}%;width:${width * 100}%;height:${height * 100}%;--box:${color}">
    <span>${escapeHtml(label)}</span>
  </div>`
}

function componentRows(components: Component[], source: 'Gemini/reconciled' | 'OCR'): string {
  if (components.length === 0) {
    return `<tr><td colspan="8" class="empty">No components returned</td></tr>`
  }
  return components.map((component) => {
    const typography = component.typography
      ? `${component.typography.family} · ${component.typography.sizePx}px · ${component.typography.weight} · ${component.typography.color ?? 'colour n/a'}`
      : '—'
    const semantic = component.contentSemantic
      ? `${component.contentSemantic.kind}${component.contentSemantic.canonicalValue ? ` · ${component.contentSemantic.canonicalValue}` : ''}`
      : component.semantic ?? '—'
    const box = component.box
    return `<tr>
      <td>${source}</td>
      <td><span class="role" style="--role:${componentColor(component.role)}">${escapeHtml(component.role)}</span></td>
      <td>${escapeHtml(component.text ?? '—')}</td>
      <td>${escapeHtml(semantic)}</td>
      <td class="mono">${box.x.toFixed(3)}, ${box.y.toFixed(3)}, ${box.width.toFixed(3)}, ${box.height.toFixed(3)}</td>
      <td>${escapeHtml(typography)}</td>
      <td>${Math.round(component.evidence.confidence * 100)}%</td>
      <td>${escapeHtml(component.evidence.source)}</td>
    </tr>`
  }).join('')
}

function slideHtml(params: {
  position: number
  imageUrl: string
  analysis: ReferenceSlideAnalysis
  ocr: Component[]
  elapsedMs: number
}): string {
  const { position, imageUrl, analysis, ocr, elapsedMs } = params
  const assetComponents = analysis.components.filter((component) =>
    ['logo', 'media', 'figure', 'screenshot', 'document', 'decoration'].includes(component.role),
  )
  const geminiText = analysis.components.filter((component) =>
    ['headline', 'body', 'pill', 'progress', 'footer'].includes(component.role),
  )
  return `<section class="slide">
    <header>
      <div><p class="kicker">Slide ${position}</p><h2>${escapeHtml(analysis.slideClass ?? 'unassigned')} · ${escapeHtml(analysis.slideType)}</h2></div>
      <div class="metrics">
        <span>${analysis.components.length} reconciled components</span>
        <span>${ocr.length} OCR text regions</span>
        <span>${(elapsedMs / 1000).toFixed(1)}s</span>
      </div>
    </header>
    ${analysis.warnings.length ? `<div class="warnings">${analysis.warnings.map(escapeHtml).join(' · ')}</div>` : ''}
    <div class="comparison">
      <figure><figcaption>Gemini + reconciled geometry</figcaption><div class="art"><img src="${escapeHtml(imageUrl)}" alt="Generated slide ${position}">${analysis.components.map((component, index) => overlayBox(component, 'gemini', index)).join('')}</div></figure>
      <figure><figcaption>Independent OCR geometry</figcaption><div class="art"><img src="${escapeHtml(imageUrl)}" alt="Generated slide ${position}">${ocr.map((component, index) => overlayBox(component, 'ocr', index)).join('')}</div></figure>
    </div>
    <div class="cards">
      <div><h3>Words detected</h3><p><b>Gemini/reconciled:</b> ${escapeHtml(geminiText.map((component) => component.text).filter(Boolean).join(' | ') || 'none')}</p><p><b>OCR:</b> ${escapeHtml(ocr.map((component) => component.text).filter(Boolean).join(' | ') || 'none')}</p></div>
      <div><h3>Logos and visual assets</h3><p>${escapeHtml(assetComponents.map((component) => `${component.role} (${Math.round(component.evidence.confidence * 100)}%)`).join(', ') || 'No visual asset component classified')}</p></div>
      <div><h3>Background treatment</h3><p>${escapeHtml(analysis.backgroundTreatment?.type ?? 'not returned')}${analysis.backgroundTreatment?.color ? ` · ${escapeHtml(analysis.backgroundTreatment.color)}` : ''}</p></div>
    </div>
    <div class="table-wrap"><table><thead><tr><th>Detector</th><th>Role</th><th>Text</th><th>Semantic</th><th>Box x,y,w,h</th><th>Typography</th><th>Confidence</th><th>Evidence</th></tr></thead><tbody>${componentRows(analysis.components, 'Gemini/reconciled')}${componentRows(ocr, 'OCR')}</tbody></table></div>
    <details><summary>Raw detection JSON</summary><pre>${safeJson({ analysis, independentOcr: ocr })}</pre></details>
  </section>`
}

function reportHtml(params: {
  model: string | null
  method: string
  slides: string[]
  generatedAt: string
}): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Generated carousel detection audit</title><style>
  :root{font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#172033;background:#eef2f7}*{box-sizing:border-box}body{margin:0}main{max-width:1500px;margin:auto;padding:36px 24px 80px}.hero,.slide{background:#fff;border:1px solid #d7dee8;border-radius:16px;box-shadow:0 8px 28px #1831530d}.hero{padding:28px;margin-bottom:24px}.hero h1{font-size:32px;margin:0 0 10px}.hero p{color:#5f6b7a;line-height:1.55;max-width:950px}.meta{display:flex;gap:10px;flex-wrap:wrap}.meta span,.metrics span{background:#eef6ff;border:1px solid #cfe4ff;border-radius:999px;padding:7px 11px;font:12px ui-monospace,monospace}.slide{padding:24px;margin:22px 0}.slide header{display:flex;justify-content:space-between;align-items:start;gap:20px}.kicker{margin:0;color:#2563eb;font:700 12px ui-monospace,monospace;text-transform:uppercase}.slide h2{margin:5px 0 14px}.metrics{display:flex;gap:7px;flex-wrap:wrap;justify-content:flex-end}.warnings{background:#fff8e6;border:1px solid #f7cf74;padding:10px 12px;border-radius:8px;color:#744b00;font:12px ui-monospace,monospace;margin-bottom:16px}.comparison{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}figure{margin:0}figcaption{font-weight:700;margin:0 0 9px}.art{position:relative;overflow:hidden;border:1px solid #cbd5e1;background:#111;aspect-ratio:4/5}.art img{display:block;width:100%;height:100%;object-fit:contain}.box{position:absolute;border:2px solid var(--box);pointer-events:none}.box.ocr{border-style:dashed}.box span{position:absolute;top:-23px;left:-2px;max-width:220px;background:var(--box);color:white;padding:3px 6px;font:700 10px ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cards{display:grid;grid-template-columns:2fr 1fr 1fr;gap:12px;margin:18px 0}.cards>div{border:1px solid #dbe3ec;border-radius:10px;padding:14px;min-width:0}.cards h3{margin:0 0 7px;font-size:14px}.cards p{font-size:13px;line-height:1.45;margin:5px 0;overflow-wrap:anywhere}.table-wrap{overflow:auto;border:1px solid #dbe3ec;border-radius:10px}table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;vertical-align:top;padding:9px;border-bottom:1px solid #e5eaf0}th{background:#f6f8fb}.role{border-left:4px solid var(--role);padding-left:6px}.mono,pre{font-family:ui-monospace,SFMono-Regular,monospace}.empty{text-align:center;color:#7c8796}details{margin-top:14px}summary{cursor:pointer;font-weight:700}pre{background:#111827;color:#e5e7eb;padding:16px;border-radius:10px;overflow:auto;font-size:11px;max-height:420px}@media(max-width:900px){.comparison,.cards{grid-template-columns:1fr}.slide header{display:block}.metrics{justify-content:flex-start;margin-bottom:14px}}
  </style></head><body><main>
    <section class="hero"><p class="kicker">Read-only diagnostic · final generated pixels</p><h1>GPT Image carousel — Gemini + OCR detection audit</h1><p>This report scans the final generated slide images, not the original style reference. Solid boxes are the production Gemini Flash Latest analysis after geometry reconciliation. Dashed boxes are a separate Tesseract OCR pass run on every slide. OCR recovers words and approximate text geometry; Gemini remains responsible for visual roles, logos/assets, semantic meaning, typography, and slide classification.</p><div class="meta"><span>variant ${escapeHtml(variantId)}</span><span>generator ${escapeHtml(params.model ?? 'unknown')}</span><span>method ${escapeHtml(params.method)}</span><span>${escapeHtml(params.generatedAt)}</span></div></section>
    ${params.slides.join('')}
  </main></body></html>`
}

async function fetchImage(url: string): Promise<Buffer> {
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:' || !parsed.pathname.includes('/storage/v1/object/public/')) {
    throw new Error(`Refusing unexpected image URL host/path: ${parsed.host}`)
  }
  let lastError: unknown
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      lastError = error
      console.warn(`[download] attempt ${attempt}/3 failed for slide image: ${error instanceof Error ? error.message : error}`)
    }
  }
  throw lastError
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('Missing staging Supabase environment variables')
  const client = createClient(url, key, { auth: { persistSession: false } })
  const { data, error } = await client
    .from('content_render_variants')
    .select('id,method,model,image_urls')
    .eq('id', variantId)
    .single()
  if (error || !data) throw new Error(`Variant lookup failed: ${error?.message ?? 'missing row'}`)
  const imageUrls = Array.isArray(data.image_urls)
    ? data.image_urls.filter((item): item is string => typeof item === 'string')
    : []
  if (imageUrls.length === 0) throw new Error('Variant has no generated images')

  console.log(`[audit] ${imageUrls.length} final images · model=${data.model ?? 'unknown'} · method=${data.method}`)
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    cachePath: join(tmpdir(), 'a47-tesseract-cache'),
  })
  await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO })
  const ocrWorker = worker as unknown as CarouselOcrWorker
  const slides: string[] = []
  try {
    for (const [index, imageUrl] of imageUrls.entries()) {
      const position = index + 1
      console.log(`[audit] slide ${position}/${imageUrls.length}: downloading`)
      const buffer = await fetchImage(imageUrl)
      const startedAt = performance.now()
      console.log(`[audit] slide ${position}/${imageUrls.length}: Gemini + reconciliation`)
      const analysis = await analyseReferenceSlide({ buffer, position, ocrWorker })
      console.log(`[audit] slide ${position}/${imageUrls.length}: independent OCR`)
      const ocr = await extractOcrTextComponents(buffer, ocrWorker).catch((ocrError) => {
        analysis.warnings.push(`independent_ocr_failed:${ocrError instanceof Error ? ocrError.message : ocrError}`)
        return []
      })
      const elapsedMs = Math.round(performance.now() - startedAt)
      slides.push(slideHtml({ position, imageUrl, analysis, ocr, elapsedMs }))
      console.log(`[audit] slide ${position}: ${analysis.components.length} reconciled, ${ocr.length} OCR, ${(elapsedMs / 1000).toFixed(1)}s`)
    }
  } finally {
    await worker.terminate()
  }

  await mkdir(dirname(outputPath), { recursive: true })
  await writeFile(outputPath, reportHtml({
    model: typeof data.model === 'string' ? data.model : null,
    method: String(data.method),
    slides,
    generatedAt: new Date().toISOString(),
  }), 'utf8')
  console.log(`[audit] report: ${outputPath}`)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exitCode = 1
})
