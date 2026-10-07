/**
 * ENG-422 — does masking the style reference actually stop the likeness reaching the output?
 *
 * A/B over ONE variable. Both arms use the same prompt, the same style reference, the same model and
 * the same production code path; only the reference's ROLE LABEL differs, and the label is the only
 * thing that decides whether `inlineReferences` masks it:
 *
 *   A — labelled `logo`  → not masked (the control: today's behaviour)
 *   B — labelled `style` → masked   (the fix)
 *
 * The prompt is built by the real `buildAiImagePrompt`, which already tells the model
 * "Do not depict any identifiable real individual." The reproduction proves that instruction loses
 * to a reference image. This measures whether removing the face from the reference wins it back.
 *
 * Costs two image generations. No Mission Control run, no pipeline, no credits ledger.
 *
 *   npx tsx scripts/eng422-end-to-end.ts [outDir]
 */
import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'

import { generateGraphicImage } from '@/lib/ai/generate-graphic-image'
import { buildAiImagePrompt } from '@/lib/content/render-html-carousel'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

/** The reproduction: prod run 86c897a4, slide 2. Style reference = Habib Akiki's webinar promo. */
const STYLE_ASSET_ID = 'a670095f-2416-43a2-817a-f1eaae0cf32a'
const RUN_ID = '86c897a4-321f-4e3d-a296-2fa2f98290aa'
const SLIDE_INDEX = 1

function loadEnv(): void {
  for (const file of ['.env.local', '.env']) {
    if (!fs.existsSync(file)) continue
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const i = line.indexOf('=')
      if (i < 0 || line.trim().startsWith('#')) continue
      const key = line.slice(0, i).trim()
      if (!process.env[key]) process.env[key] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '')
    }
  }
}

async function main(): Promise<void> {
  loadEnv()
  const outDir = process.argv[2] ?? 'eng422-e2e'
  fs.mkdirSync(outDir, { recursive: true })

  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )

  const { data: assets } = await db
    .from('brand_kit_assets').select('storage_path').eq('id', STYLE_ASSET_ID).limit(1)
  const storagePath = assets?.[0]?.storage_path
  if (!storagePath) throw new Error('style reference not found')
  const { data: signed } = await db.storage.from(BRAND_KIT_BUCKET).createSignedUrl(storagePath, 3_600)
  if (!signed?.signedUrl) throw new Error('could not sign the style reference')

  const { data: outs } = await db
    .from('content_outputs').select('carousel_copy').eq('run_id', RUN_ID).limit(1)
  const slide = outs?.[0]?.carousel_copy?.slides?.[SLIDE_INDEX]
  if (!slide) throw new Error('reproduction slide copy not found')

  const prompt = buildAiImagePrompt({
    position: SLIDE_INDEX + 1,
    total: 5,
    articleTitle: 'Malaysia economic developments financial markets',
    headline: String(slide.content?.headline ?? slide.headline ?? ''),
    body: String(slide.content?.body ?? slide.body ?? ''),
    brandContext: 'Brand palette: deep navy background, gold accents, clean corporate finance look.',
  })
  console.log('--- prompt ---\n' + prompt + '\n--------------\n')

  for (const arm of [
    { name: 'A-control-unmasked', label: 'logo' },
    { name: 'B-masked', label: 'style' },
  ]) {
    const started = Date.now()
    const result = await generateGraphicImage({
      prompt,
      aspectRatio: '4:5',
      referenceImageUrls: [signed.signedUrl],
      referenceLabels: [arm.label],
      model: 'gpt-image-2.5-flare',
      quality: 'medium',
      resolution: '1K',
      budgetMs: 180_000,
    })
    const file = path.join(outDir, `${arm.name}.png`)
    fs.writeFileSync(file, result.bytes)
    console.log(`${arm.name}: ${result.model} in ${((Date.now() - started) / 1000).toFixed(1)}s → ${file}`)
    console.log(`  trace: ${JSON.stringify(result.referenceTrace)}`)
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
