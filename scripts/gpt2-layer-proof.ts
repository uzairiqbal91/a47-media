/**
 * GPT Image 2 overlay-architecture proof (scratch — DO NOT COMMIT).
 *
 * Generates a TEXT-FREE background through the production generateGraphicImage with an explicit
 * 'gpt-image-2' selection (single rung, its real 180s budget — not the auto ladder's 45s), using
 * the QA workspace's curated brand assets as references, for the real Gold Prices news item.
 * The Satori/PPTX layer steps consume the output in the scratchpad.
 *
 * Run: node --env-file=.env.local --import tsx scripts/gpt2-layer-proof.ts
 */
import { writeFile } from 'node:fs/promises'
import { createClient } from '@supabase/supabase-js'
import { generateGraphicImage } from '../src/lib/ai/generate-graphic-image'

const SCRATCH = '/private/tmp/claude-501/-Users-kenooimh-Documents-AI-tests-A47-b2b-site/44c52eae-66c6-4b94-8673-6d2821c20b3c/scratchpad/satori-test'
const WORKSPACE_ASSETS = [
  'cca82c6b-ecfd-4717-876c-9dd1c582377a/1ee6f7ea-9ea2-403f-adaa-8edad64e5063/95f0e680d0882cb9398141446e35352b7aa6b6ef.jpg',
  'cca82c6b-ecfd-4717-876c-9dd1c582377a/1ee6f7ea-9ea2-403f-adaa-8edad64e5063/d47a5e9e82164f619ca7054e58ea21f45c76a55c.jpg',
]

async function main() {
  const client = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  )

  const referenceImageUrls: string[] = []
  for (const path of WORKSPACE_ASSETS) {
    const { data, error } = await client.storage.from('brand-kit-assets').createSignedUrl(path, 3_600)
    if (error) console.warn('sign failed:', path, error.message)
    if (data?.signedUrl) referenceImageUrls.push(data.signedUrl)
  }
  console.log(`[proof] ${referenceImageUrls.length} brand reference(s) signed`)

  // Mirrors buildAiImagePrompt's shape: subject + mood + the verbatim no-text directive.
  const prompt = [
    'Editorial news photograph for a financial-markets story: stacked gold bars beside US dollar',
    'bills on a dark wooden desk, moody window light, professional broadcast-finance atmosphere.',
    'Slide meaning: gold and the US dollar move inversely — when the dollar weakens, gold rises.',
    'Dark charcoal palette with restrained teal accents. Composition leaves the lower third calm',
    'and uncluttered for later typography.',
    'Do not draw words, letters, logos, watermarks, captions, UI, typography, charts, or screenshots.',
  ].join('\n')

  const started = Date.now()
  const result = await generateGraphicImage({
    prompt,
    model: 'gpt-image-2',
    aspectRatio: '4:5',
    referenceImageUrls: referenceImageUrls.length ? referenceImageUrls : undefined,
    budgetMs: 170_000,
    quality: 'medium',
    resolution: '1K',
  })
  const elapsedS = Math.round((Date.now() - started) / 1000)

  await writeFile(`${SCRATCH}/gpt2-bg.png`, result.bytes)
  console.log(JSON.stringify({
    model: result.model,
    fellBackFrom: result.fellBackFrom ?? [],
    elapsedS,
    bytes: result.bytes.length,
    saved: `${SCRATCH}/gpt2-bg.png`,
  }, null, 2))
}

main().catch((error) => { console.error('[proof] failed:', error); process.exit(1) })
