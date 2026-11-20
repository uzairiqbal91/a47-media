/**
 * ENG-1832 — run the ad review check on finished videos and print pass/fail per check plus cost.
 *
 *   npx tsx --env-file=.env.local scripts/ad-review.ts --video ./ad.mp4 --brand-file ./brand.json [--platform tiktok] [--mode reel]
 *   npx tsx --env-file=.env.local scripts/ad-review.ts --video ./ad.mp4 --workspace <client_workspaces.id>
 *
 * `--video` may repeat. `--workspace` reads the brand's saved, current look from the database the env
 * points at (read only). `--brand-file` takes an `AdReviewBrand` JSON (see scripts/ad-review-fixtures).
 * `--json` prints the full results. Each check spends one video-model call (OpenRouter → Vertex).
 */
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { createClient } from '@supabase/supabase-js'

import { reviewCheck, reviewCheckIds, reviewVideo, type AdPlatform, type AdReviewBrand } from '../src/lib/ads/ad-review'
import { loadAdReviewBrand } from '../src/lib/ads/ad-review-brand'

function argValues(name: string): string[] {
  const values: string[] = []
  process.argv.forEach((arg, index) => {
    if (arg === `--${name}` && process.argv[index + 1]) values.push(process.argv[index + 1])
  })
  return values
}

async function brandFromArgs(): Promise<AdReviewBrand> {
  const [file] = argValues('brand-file')
  if (file) return JSON.parse(await readFile(file, 'utf8')) as AdReviewBrand
  const [workspaceId] = argValues('workspace')
  if (!workspaceId) throw new Error('Pass --brand-file <json> or --workspace <id>.')
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('--workspace needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.')
  return loadAdReviewBrand(createClient(url, key, { auth: { persistSession: false } }), workspaceId)
}

async function main() {
  const videos = argValues('video')
  if (videos.length === 0) throw new Error('Pass at least one --video <path>.')
  const platform = (argValues('platform')[0] ?? 'tiktok') as AdPlatform
  const mode = argValues('mode')[0] === 'reel' ? 'reel' : 'ad'
  const brand = await brandFromArgs()
  const results = []
  for (const videoPath of videos) {
    const review = await reviewVideo({ videoPath, brand, platform, mode })
    results.push({ video: basename(videoPath), brand: brand.name, ...review })
    const marks = reviewCheckIds(review).map((id) => {
      const check = reviewCheck(review, id)
      return `${id} ${check?.status === 'warn' ? 'WARN' : check?.status === 'skipped' ? 'SKIP' : check?.pass ? 'PASS' : 'FAIL'}`
    }).join(' | ')
    const cost = review.costUsd == null ? 'unknown' : `$${review.costUsd.toFixed(4)}`
    console.log(`${basename(videoPath)} → ${review.overall.toUpperCase()} (${cost}, ${review.attempts} call)\n  ${marks}\n  ${review.reason}`)
  }
  if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 2))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
