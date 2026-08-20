/**
 * Isolated smoke test: raw selected-style carousel -> one flattened GPT Image 2 contact sheet.
 *
 * This deliberately bypasses carousel classification, Satori, persistence, and the production
 * render workflow. It performs read-only brand-kit queries and writes only local review artifacts.
 *
 * Run:
 *   node --env-file=.env.local --import tsx scripts/smoke-gpt2-raw-style-carousel.ts
 */
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'
import sharp from 'sharp'
import {
  callOpenRouterImageGen,
  GPT_IMAGE_2_OPENROUTER_MODEL,
} from '../src/lib/ai/openrouter'
import { loadBrandIdentity } from '../src/lib/brand/brand-identity'
import { loadSelectedStyleReferenceUrls } from '../src/lib/content/carousel-style-profile'

const WORKSPACE_ID = process.env.SMOKE_WORKSPACE_ID ?? 'cca82c6b-ecfd-4717-876c-9dd1c582377a'
const ARTICLE_URL = 'https://www.freemalaysiatoday.com/category/nation/2026/08/19/teens-ordered-to-do-community-service-for-slapping-throwing-slippers-at-student'
const SLUG = 'fmt-community-service-gpt2-raw-style'
const OUTPUT_DIR = path.join(process.cwd(), 'public', 'smoke-tests', SLUG)
const REPORT_URL = `/smoke-tests/${SLUG}/report.html`

const PROMPT = `Create ONE finished editorial carousel contact sheet containing EXACTLY SIX separate square Instagram slides arranged as a clean 3-column by 2-row grid. Use thick neutral gutters so every slide boundary is unmistakable.

The supplied contact sheet is the operator's EXISTING SELECTED STYLE. Treat the complete sheet as raw visual evidence. Match its design grammar directly: typography personality, hierarchy, spacing rhythm, grid, counters, small labels, dividers, cards, image treatment, footer treatment, and cover/content/ending progression. Do not reproduce its old story, old names, old handles, old logos, watermarks, or publisher identity.

Apply the current workspace brand identity instead:
- Brand: Daman Markets
- Use the Daman Markets logo reference exactly if supplied; do not redraw or reinterpret it.
- Keep the visual result editorial and coherent across all six slides.
- Prefer strong legibility over decorative fidelity. Every text block must contrast clearly against its background.
- Render all text into the final pixels. Do not show annotations, bounding boxes, editor chrome, mockup frames, or analysis labels.

New source: Free Malaysia Today, 19 August 2026.
Article: Teens ordered to do community service for slapping, throwing slippers at student.

Use this exact six-slide editorial plan, rewriting only where needed to fit while preserving the facts:

SLIDE 1 — COVER
Section label: MALAYSIA · COURTS
Headline: School assault ends in community service
Deck: Two teenagers admitted slapping and throwing slippers at a fellow student in Johor.
Counter: 01 / 06

SLIDE 2 — WHAT HAPPENED
Headline: A student was attacked while waiting for his family
Body: The incident took place at about 5.25pm on April 6 at a secondary school on Jalan Kluang, Johor.
Counter: 02 / 06

SLIDE 3 — THE CASE
Headline: Two admitted the offence. One claimed trial
Body: All three were charged with voluntarily causing hurt before Magistrate Mustaqim Sukarno.
Counter: 03 / 06

SLIDE 4 — THE HARM
Headline: The attack caused head injuries
Pull quote: “Slapping and throwing slippers”
Body: That was the conduct described in the charge reported by FMT.
Counter: 04 / 06

SLIDE 5 — THE SENTENCE
Headline: Community service — plus curfew and supervision
Body: The two teenagers must complete the service within six months and report to authorities once every two months.
Three fact cards: 6 MONTHS · complete service | 10PM–6AM · daily curfew | EVERY 2 MONTHS · reporting interval
Counter: 05 / 06

SLIDE 6 — PARENTS ACCOUNTABLE
Headline: Their parents must guarantee three years of good behaviour
Body: Each parent must execute the bond with a RM1,000 surety.
Two fact cards: 3 YEARS · good behaviour bond | RM1,000 · surety for each parent
Counter: 06 / 06

Put SOURCE · FREE MALAYSIA TODAY in the footer of every slide. Check spelling, line breaks, margins, and text contrast before returning the single 3-by-2 contact sheet.`

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

async function fetchBytes(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Reference fetch failed (${response.status})`)
  return Buffer.from(await response.arrayBuffer())
}

async function buildReferenceContactSheet(inputs: Buffer[]): Promise<Buffer> {
  const cell = 512
  const gap = 20
  const columns = 3
  const rows = Math.ceil(inputs.length / columns)
  const width = columns * cell + (columns + 1) * gap
  const height = rows * cell + (rows + 1) * gap
  const tiles = await Promise.all(inputs.map(async (input, index) => ({
    input: await sharp(input)
      .rotate()
      .resize(cell, cell, { fit: 'contain', background: '#f4f1e9' })
      .png()
      .toBuffer(),
    left: gap + (index % columns) * (cell + gap),
    top: gap + Math.floor(index / columns) * (cell + gap),
  })))

  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#1c1c1c',
    },
  }).composite(tiles).png().toBuffer()
}

async function splitGeneratedContactSheet(input: Buffer): Promise<Array<{ file: string; width: number; height: number }>> {
  const metadata = await sharp(input).metadata()
  if (!metadata.width || !metadata.height) throw new Error('Generated image has no dimensions')

  const files: Array<{ file: string; width: number; height: number }> = []
  for (let index = 0; index < 6; index++) {
    const column = index % 3
    const row = Math.floor(index / 3)
    const left = Math.round(column * metadata.width / 3)
    const top = Math.round(row * metadata.height / 2)
    const right = Math.round((column + 1) * metadata.width / 3)
    const bottom = Math.round((row + 1) * metadata.height / 2)
    const file = `generated-slide-${index + 1}.png`
    await sharp(input)
      .extract({ left, top, width: right - left, height: bottom - top })
      .png()
      .toFile(path.join(OUTPUT_DIR, file))
    files.push({ file, width: right - left, height: bottom - top })
  }
  return files
}

function reportHtml(input: {
  brandName: string
  referenceCount: number
  referenceKind: string
  elapsedMs: number
  generatedWidth: number
  generatedHeight: number
  slides: Array<{ file: string }>
}): string {
  const slideCards = input.slides.map((slide, index) => `
    <figure><img src="./${slide.file}" alt="Generated smoke-test slide ${index + 1}"><figcaption>Generated crop ${index + 1}</figcaption></figure>
  `).join('')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Raw selected-style → GPT Image 2 smoke test</title>
  <style>
    :root{font-family:Inter,ui-sans-serif,system-ui,sans-serif;color:#151515;background:#eef1f5}*{box-sizing:border-box}
    body{margin:0}.page{max-width:1500px;margin:auto;padding:36px}.hero,.card{background:#fff;border:1px solid #d8dde6;border-radius:16px;padding:24px;margin-bottom:22px}
    h1{font-size:32px;margin:0 0 10px}h2{font-size:22px;margin:0 0 16px}p{line-height:1.55}.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:22px}
    .metric{border:1px solid #e1e5eb;border-radius:10px;padding:14px}.metric b{display:block;font-size:13px;color:#667085;margin-bottom:6px}.metric span{font-size:18px}
    .comparison{display:grid;grid-template-columns:1fr 1fr;gap:20px}.comparison img,.slides img{display:block;width:100%;border:1px solid #ccd3dd;background:#111}
    figure{margin:0}figcaption{font-size:13px;color:#667085;margin-top:8px}.slides{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#111827;color:#f9fafb;padding:20px;border-radius:12px;line-height:1.45}
    .verdict{border-left:5px solid #2563eb;padding-left:16px}.warning{color:#8a4b08;background:#fff6df;border:1px solid #efcf88;border-radius:10px;padding:14px}
    a{color:#164fc9}@media(max-width:900px){.comparison,.slides{grid-template-columns:1fr}.page{padding:18px}}
  </style>
</head>
<body><main class="page">
  <section class="hero">
    <h1>Raw selected style → GPT Image 2</h1>
    <p class="verdict">Isolated proof of the proposed flattened-first method. The production classifier, Satori renderer, workflow, and database were not changed or invoked.</p>
    <div class="meta">
      <div class="metric"><b>Workspace brand</b><span>${escapeHtml(input.brandName)}</span></div>
      <div class="metric"><b>Selected style</b><span>${input.referenceCount} raw slides</span></div>
      <div class="metric"><b>Reference kind</b><span>${escapeHtml(input.referenceKind)}</span></div>
      <div class="metric"><b>Model</b><span>${GPT_IMAGE_2_OPENROUTER_MODEL}</span></div>
      <div class="metric"><b>Provider time</b><span>${(input.elapsedMs / 1000).toFixed(1)}s</span></div>
      <div class="metric"><b>Output</b><span>${input.generatedWidth}×${input.generatedHeight}</span></div>
    </div>
  </section>
  <section class="card">
    <h2>Direct comparison</h2>
    <div class="comparison">
      <figure><img src="./selected-style-contact-sheet.png" alt="Existing selected style raw contact sheet"><figcaption>Input: existing selected style, preserved as raw pixels and combined only for transport.</figcaption></figure>
      <figure><img src="./gpt-image-2-contact-sheet.png" alt="GPT Image 2 generated carousel contact sheet"><figcaption>Output: one flattened GPT Image 2 render, with no intermediate component classification.</figcaption></figure>
    </div>
  </section>
  <section class="card"><h2>Generated panels (equal-grid review crops)</h2><div class="slides">${slideCards}</div></section>
  <section class="card">
    <h2>What this test proves—and does not</h2>
    <p>It tests whether the image model can infer and transfer a complete visual system from the selected carousel without first converting it into boxes, roles, or Satori primitives.</p>
    <p class="warning">The generated output is flattened pixels. The six review crops are mechanical equal-grid crops, not editable layers. Logo accuracy, text accuracy, style fidelity, content completeness, and cross-slide consistency still require human review. PPTX/Canva reconstruction remains a separate later step.</p>
    <p>Article input: <a href="${ARTICLE_URL}">${ARTICLE_URL}</a></p>
  </section>
  <section class="card"><h2>Exact generation prompt</h2><pre>${escapeHtml(PROMPT)}</pre></section>
</main></body></html>`
}

async function main() {
  const required = ['NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'OPENROUTER_API_KEY']
  for (const name of required) {
    if (!process.env[name]) throw new Error(`Missing ${name}`)
  }

  await mkdir(OUTPUT_DIR, { recursive: true })
  const service = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )

  const brand = await loadBrandIdentity(WORKSPACE_ID, service, { withImageBranding: true })
  const selectedIds = brand.visualIdentity?.style_reference_asset_ids ?? []
  if (selectedIds.length === 0) throw new Error('The staging workspace has no selected style references')
  const selectedUrls = await loadSelectedStyleReferenceUrls(selectedIds, service)
  if (selectedUrls.length === 0) throw new Error('Selected style assets could not be signed')

  const selectedBytes = await Promise.all(selectedUrls.map(fetchBytes))
  const selectedContactSheet = await buildReferenceContactSheet(selectedBytes)
  await writeFile(path.join(OUTPUT_DIR, 'selected-style-contact-sheet.png'), selectedContactSheet)

  const { data: workspace, error: workspaceError } = await service
    .from('client_workspaces')
    .select('brand_kits!client_workspaces_brand_kit_id_fkey(avatar_url)')
    .eq('id', WORKSPACE_ID)
    .maybeSingle()
  if (workspaceError) throw workspaceError
  const kitValue = workspace?.brand_kits as unknown
  const kit = (Array.isArray(kitValue) ? kitValue[0] : kitValue) as { avatar_url?: string | null } | null
  const logoBytes = kit?.avatar_url ? await fetchBytes(kit.avatar_url).catch(() => null) : null

  const references = [
    { base64: selectedContactSheet.toString('base64'), mimeType: 'image/png' },
    ...(logoBytes ? [{ base64: logoBytes.toString('base64'), mimeType: 'image/png' }] : []),
  ]

  console.log(JSON.stringify({
    phase: 'input-ready',
    workspaceId: WORKSPACE_ID,
    brand: brand.name,
    selectedReferenceCount: selectedUrls.length,
    selectedReferenceKind: brand.visualIdentity?.style_reference_kind ?? 'unknown',
    workspaceLogoIncluded: Boolean(logoBytes),
    databaseWrites: 0,
  }, null, 2))

  const startedAt = Date.now()
  const generated = await callOpenRouterImageGen(PROMPT, {
    model: GPT_IMAGE_2_OPENROUTER_MODEL,
    aspectRatio: '3:2',
    quality: 'medium',
    resolution: '2K',
    referenceImageBase64s: references,
    timeoutMs: 240_000,
    maxRetries: 1,
  })
  const elapsedMs = Date.now() - startedAt
  const generatedBytes = Buffer.from(generated.base64Data, 'base64')
  const generatedFile = path.join(OUTPUT_DIR, 'gpt-image-2-contact-sheet.png')
  await writeFile(generatedFile, generatedBytes)
  const generatedMetadata = await sharp(generatedBytes).metadata()
  if (!generatedMetadata.width || !generatedMetadata.height) throw new Error('Generated output dimensions unavailable')
  const slides = await splitGeneratedContactSheet(generatedBytes)

  const metadata = {
    smokeTest: 'raw-selected-style-flattened-first-v1',
    productionCodeChanged: false,
    databaseWrites: 0,
    workspaceId: WORKSPACE_ID,
    brandName: brand.name,
    articleUrl: ARTICLE_URL,
    selectedReferenceCount: selectedUrls.length,
    selectedReferenceKind: brand.visualIdentity?.style_reference_kind ?? 'unknown',
    workspaceLogoIncluded: Boolean(logoBytes),
    model: GPT_IMAGE_2_OPENROUTER_MODEL,
    aspectRatio: '3:2',
    resolution: '2K',
    quality: 'medium',
    elapsedMs,
    generated: { width: generatedMetadata.width, height: generatedMetadata.height, bytes: generatedBytes.length },
    prompt: PROMPT,
  }
  await writeFile(path.join(OUTPUT_DIR, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`)
  await writeFile(path.join(OUTPUT_DIR, 'report.html'), reportHtml({
    brandName: brand.name || 'Unnamed workspace',
    referenceCount: selectedUrls.length,
    referenceKind: brand.visualIdentity?.style_reference_kind ?? 'unknown',
    elapsedMs,
    generatedWidth: generatedMetadata.width,
    generatedHeight: generatedMetadata.height,
    slides,
  }))

  console.log(JSON.stringify({
    phase: 'complete',
    model: GPT_IMAGE_2_OPENROUTER_MODEL,
    elapsedMs,
    generatedBytes: generatedBytes.length,
    reportUrl: `http://localhost:3000${REPORT_URL}`,
    outputDir: OUTPUT_DIR,
  }, null, 2))
}

main().catch((error) => {
  console.error('[smoke-gpt2-raw-style-carousel] failed:', error)
  process.exitCode = 1
})
