/**
 * ENG-422 — does Seedream accept a base64 data URI as a reference image?
 *
 * This decides where face masking has to live.
 *
 * `generateGraphicImage` inlines references as base64 for the GPT and Gemini rungs, which is where
 * masking currently runs. The Seedream rungs instead hand raw URLs to BytePlus (`{ image: [...] }`)
 * and never touch that code, so masking silently does not apply to them — including the carousel's
 * Stage-1 content-asset generation, which is pinned to `seedream`.
 *
 *   Accepts a data URI  → inline the masked bytes for Seedream too. Small change, no storage.
 *   Rejects a data URI  → masking must move to reference-RESOLUTION time, with the masked
 *                         derivative stored so every provider can be handed a URL.
 *
 * Costs up to three Seedream generations. Deliberately small (1K) and prompt-trivial.
 *
 *   npx tsx scripts/eng422-seedream-datauri-probe.ts [image-path]
 */
import fs from 'node:fs'
import sharp from 'sharp'

/**
 * `seedream.ts` reads its API key into a module-level const at import time, so the env has to be in
 * place BEFORE that module is evaluated. Static imports hoist above everything, which is why these
 * two are loaded dynamically after `loadEnv()` instead.
 */
type Seedream = typeof import('@/lib/ai/seedream')
let seedream: Seedream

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

async function attempt(label: string, ref: string, model?: string, size = '2k'): Promise<void> {
  const started = Date.now()
  try {
    const { tempUrl } = await seedream.generateSingleImage(
      'A plain navy blue rectangle. Nothing else.',
      size, false, undefined, [ref], model,
    )
    console.log(`  ${label}: ACCEPTED in ${((Date.now() - started) / 1000).toFixed(1)}s`)
    console.log(`    → ${tempUrl.slice(0, 90)}…`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.log(`  ${label}: REJECTED after ${((Date.now() - started) / 1000).toFixed(1)}s`)
    console.log(`    → ${message.slice(0, 300)}`)
  }
}

async function main(): Promise<void> {
  loadEnv()
  seedream = await import('@/lib/ai/seedream')
  const { SEEDREAM_PRO_MODEL } = await import('@/lib/ai/ai-image-models')
  if (!seedream.isSeedreamConfigured()) throw new Error('Seedream is not configured — no BytePlus key in env')

  const src = process.argv[2]
  // A tiny synthetic reference keeps the payload small: this probe is about whether the FIELD
  // accepts a data URI at all, not about how large a payload the endpoint will tolerate.
  const bytes = src
    ? fs.readFileSync(src)
    : await sharp({ create: { width: 512, height: 512, channels: 3, background: { r: 20, g: 40, b: 90 } } })
        .jpeg({ quality: 70 }).toBuffer()
  const dataUri = `data:image/jpeg;base64,${bytes.toString('base64')}`
  console.log(`reference payload: ${(bytes.length / 1024).toFixed(0)} KB → data URI ${(dataUri.length / 1024).toFixed(0)} KB\n`)

  console.log('Seedream (Lite) — the model Stage 1 is pinned to:')
  await attempt('data URI      ', dataUri)
  await attempt('bare base64   ', bytes.toString('base64'))

  console.log('\nSeedream Pro:')
  await attempt('data URI      ', dataUri, SEEDREAM_PRO_MODEL)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
