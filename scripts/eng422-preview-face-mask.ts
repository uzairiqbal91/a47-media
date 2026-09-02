/**
 * ENG-422 — see what a style reference looks like AFTER masking, without spending a render.
 *
 * The masked bytes are inlined straight into the image-model call and never persisted, so there is
 * no way to inspect them from the product. This runs the real detection and the real mosaic over a
 * real reference and writes the result to disk so it can be looked at.
 *
 * Costs one Gemini vision call. No image generation, no credits, no Mission Control run.
 *
 *   npx tsx scripts/eng422-preview-face-mask.ts <brand_kit_asset_id | local-file-path> [outDir]
 *
 * With no argument it uses the ENG-422 reproduction reference (Habib Akiki, Daman Markets).
 */
import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'

import { detectReferenceFaces, mosaicFaces } from '@/lib/ai/mask-reference-faces'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

/** The style reference from prod run 86c897a4 — the one whose face reached a published-ready slide. */
const REPRO_ASSET_ID = 'a670095f-2416-43a2-817a-f1eaae0cf32a'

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

async function loadReference(target: string): Promise<{ bytes: Buffer; mimeType: string; label: string }> {
  if (fs.existsSync(target)) {
    const ext = path.extname(target).toLowerCase()
    return {
      bytes: fs.readFileSync(target),
      mimeType: ext === '.png' ? 'image/png' : 'image/jpeg',
      label: path.basename(target),
    }
  }
  const db = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
  )
  const { data: rows, error } = await db
    .from('brand_kit_assets')
    .select('id, storage_path')
    .eq('id', target)
    .limit(1)
  if (error) throw new Error(`asset lookup failed: ${error.message}`)
  const storagePath = rows?.[0]?.storage_path
  if (!storagePath) throw new Error(`no brand_kit_assets row with storage_path for ${target}`)

  const { data, error: dlError } = await db.storage.from(BRAND_KIT_BUCKET).download(storagePath)
  if (dlError || !data) throw new Error(`download failed: ${dlError?.message ?? 'no body'}`)
  return {
    bytes: Buffer.from(await data.arrayBuffer()),
    mimeType: storagePath.endsWith('.png') ? 'image/png' : 'image/jpeg',
    label: target,
  }
}

async function main(): Promise<void> {
  loadEnv()
  if (!process.env.OPENROUTER_API_KEY) throw new Error('OPENROUTER_API_KEY is required for detection')

  const target = process.argv[2] ?? REPRO_ASSET_ID
  const outDir = process.argv[3] ?? 'eng422-preview'
  fs.mkdirSync(outDir, { recursive: true })

  const { bytes, mimeType, label } = await loadReference(target)
  console.log(`reference ${label} — ${(bytes.length / 1024).toFixed(0)} KB, ${mimeType}`)

  const started = Date.now()
  const boxes = await detectReferenceFaces(bytes, mimeType)
  console.log(`detected ${boxes.length} face(s) in ${Date.now() - started}ms`)
  boxes.forEach((b, i) => console.log(
    `  face ${i + 1}: x=${b.x.toFixed(3)} y=${b.y.toFixed(3)} w=${b.width.toFixed(3)} h=${b.height.toFixed(3)}`,
  ))

  const masked = await mosaicFaces(bytes, boxes, mimeType)
  const ext = masked.mimeType === 'image/png' ? 'png' : 'jpg'
  const beforePath = path.join(outDir, `before.${ext}`)
  const afterPath = path.join(outDir, `after.${ext}`)
  fs.writeFileSync(beforePath, bytes)
  fs.writeFileSync(afterPath, masked.bytes)
  console.log(`\nbefore ${(bytes.length / 1024).toFixed(0)} KB → after ${(masked.bytes.length / 1024).toFixed(0)} KB (${masked.mimeType})`)
  console.log(`base64 payload: ${(masked.bytes.length * 4 / 3 / 1024).toFixed(0)} KB`)
  console.log(`\nwrote ${beforePath}\nwrote ${afterPath}`)
  if (masked.bytes === bytes) console.log('\nNOTE: bytes unchanged — nothing was masked.')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
