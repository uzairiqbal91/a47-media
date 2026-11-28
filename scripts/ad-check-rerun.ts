/**
 * ENG-2015 — re-run the AI ad check on the Ad review test videos and keep a trace of each run.
 * Staging only. Paid: about $0.01–$0.03 per video (one Gemini call, two at most; since check
 * version 4 the call also carries close-together frames for visual quality).
 *
 *   npx tsx scripts/ad-check-rerun.ts                    # dry run: lists what it would check, no call
 *   npx tsx scripts/ad-check-rerun.ts --apply --cap 1.00 [--spent 0.05] [--video <ad_test_videos.id>] [--mode reel]
 *
 * `--mode reel` (ENG-2037) checks each video as an organic Reel instead of an ad; the run row says so.
 *
 * Each run adds one `ad_check_runs` row (append-only): what the checker was given, the parsed result,
 * the model's full answers, cost and time. `ad_test_videos.ai_check` is never changed. Each model call
 * is written to `workspace_cost_ledger` (operation `ad_review`), like `check_ad`. The run stops before
 * a video when the spend so far (`--spent` plus this run) could pass `--cap`.
 *
 * ENG-2260: an ad run also gets the video's product photos (the reference images it was made from,
 * read from its own storage; a captioned copy uses its source generation's). The dry run lists them.
 * ENG-2261: the plan also carries the brand's ad lessons and on-screen bans in force, for on-plan.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { AD_REVIEW_LEDGER_OPERATION, adReviewBrandBlock, adReviewUserText, reviewVideo } from '../src/lib/ads/ad-review'
import { loadAdReviewBrand } from '../src/lib/ads/ad-review-brand'
import { lessonsInForce, withLessons } from '../src/lib/ads/ad-review-plan'
import { loadProductPhotos, NO_PRODUCT_PHOTOS } from '../src/lib/ads/ad-review-product'
import { checkRunRow, planForReview, type AdCheckRunInput } from '../src/lib/ads/ad-review-trace'
import { recordOpenRouterCost } from '../src/lib/ai/openrouter-cost-ledger'

const STAGING_HOST = 'tizwxetsanhgrwuzldim.supabase.co'
const VIDEO_BUCKET = 'ai_videos'
/** The most one video can cost: two calls at well over today's cost each (version 4 adds frames). */
const WORST_CASE_PER_VIDEO_USD = 0.06

function arg(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? (process.argv[i + 1] ?? null) : null
}

function stagingClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY
  if (!url || new URL(url).hostname !== STAGING_HOST) throw new Error('Refusing: this script only runs against staging.')
  if (!key) throw new Error('SUPABASE_STAGING_SERVICE_ROLE_KEY is not set.')
  return createClient(url, key, { auth: { persistSession: false } })
}

interface Generation {
  id: string
  publisher_id: string
  storage_path: string | null
}

interface Row {
  id: string
  client_workspace_id: string
  brand_category: string
  template: string
  plan: unknown
  generation: Generation | Generation[] | null
}

async function main() {
  const apply = process.argv.includes('--apply')
  const cap = Number(arg('cap') ?? '1')
  let spent = Number(arg('spent') ?? '0')
  if (!Number.isFinite(cap) || !Number.isFinite(spent)) throw new Error('--cap and --spent take dollar amounts.')
  const only = arg('video')
  const mode = arg('mode') === 'reel' ? 'reel' : 'ad'
  const service = stagingClient()

  let q = service
    .from('ad_test_videos')
    .select('id, client_workspace_id, brand_category, template, plan, generation:ai_video_generations(id, publisher_id, storage_path)')
    .order('brand_category')
    .order('created_at')
  if (only) q = q.eq('id', only)
  const { data, error } = await q
  if (error) throw new Error(`ad_test_videos: ${error.message}`)
  const rows = (data ?? []) as unknown as Row[]
  console.log(`${rows.length} video(s). ${apply ? `Spend so far $${spent.toFixed(4)}, cap $${cap.toFixed(2)}.` : 'Dry run: no model call.'}`)

  for (const row of rows) {
    const gen = Array.isArray(row.generation) ? row.generation[0] : row.generation
    const label = `${row.brand_category} ${row.template} (${row.id})`
    if (!gen?.storage_path) {
      console.log(`${label}: no file, skipped.`)
      continue
    }
    // Free: a storage read, no model call.
    const photos = mode === 'reel' ? NO_PRODUCT_PHOTOS : await loadProductPhotos(service, gen.publisher_id, gen.id)
    if (!apply) {
      console.log(`${label}: would check ${gen.storage_path} with ${photos.paths.length} product photo(s) ${photos.paths.join(', ')}`)
      continue
    }
    if (spent + WORST_CASE_PER_VIDEO_USD > cap) {
      console.log(`Stopped before ${label}: $${spent.toFixed(4)} spent, the next video could pass the $${cap.toFixed(2)} cap.`)
      break
    }
    const dir = await mkdtemp(join(tmpdir(), 'ad-check-rerun-'))
    try {
      const { data: blob, error: dlError } = await service.storage.from(VIDEO_BUCKET).download(gen.storage_path)
      if (dlError || !blob) throw new Error(`could not read the file: ${dlError?.message ?? 'empty'}`)
      const videoPath = join(dir, 'ad.mp4')
      await writeFile(videoPath, Buffer.from(await blob.arrayBuffer()))
      const brand = await loadAdReviewBrand(service, row.client_workspace_id)
      const testPlan = planForReview(row.plan)
      const plan = testPlan && mode !== 'reel' ? withLessons(testPlan, await lessonsInForce(service, row.client_workspace_id)) : testPlan
      const rawAnswers: string[] = []
      const ledger: Array<Promise<unknown>> = []
      const review = await reviewVideo({
        videoPath,
        brand,
        platform: 'tiktok',
        mode,
        workspaceId: row.client_workspace_id,
        plan,
        productPhotos: photos.photos,
        onCompletion: (completion) => {
          rawAnswers.push(completion.content ?? '')
          ledger.push(
            recordOpenRouterCost(service, {
              workspaceId: row.client_workspace_id,
              operation: AD_REVIEW_LEDGER_OPERATION,
              completion,
            }).catch(() => undefined),
          )
        },
      })
      await Promise.all(ledger)
      // Unknown cost counts as the worst case against the cap.
      spent += review.costUsd ?? WORST_CASE_PER_VIDEO_USD
      const input: AdCheckRunInput = {
        platform: review.platform,
        durationSeconds: review.durationSeconds,
        hasAudio: review.hasAudio,
        brandBlock: adReviewBrandBlock(brand),
        plan,
        lessons: plan?.lessons ?? [],
        productPhotos: photos.paths,
        userText: adReviewUserText({ brand, platform: review.platform, durationSeconds: review.durationSeconds, hasAudio: review.hasAudio, plan, motion: review.motion, ...(mode === 'reel' ? { mode } : { productPhotos: photos.photos.length }) }),
        motion: review.motion ?? null,
        mode,
      }
      const { data: saved, error: insertError } = await service
        .from('ad_check_runs')
        .insert(checkRunRow({ videoId: row.id, workspaceId: row.client_workspace_id, input, result: review, rawAnswers }))
        .select('id')
        .single()
      if (insertError) console.error(`${label}: trace not saved: ${insertError.message}`)
      const marks = Object.entries(review.checks)
        .map(([id, c]) => `${id} ${c.status === 'warn' ? 'WARN' : c.status === 'skipped' ? 'SKIP' : c.pass ? 'PASS' : 'FAIL'}`)
        .join(' | ')
      console.log(
        `${label} → ${review.overall.toUpperCase()} ($${review.costUsd?.toFixed(4) ?? 'unknown'}, ${review.attempts} call) run ${saved?.id ?? 'not saved'}\n  ${marks}\n  payoff: ${review.checks.payoff.reason}${review.checks.payoff.at ? ` [at ${review.checks.payoff.at}]` : ''}\n  audio: ${review.checks.audio.reason}\n  visual: ${review.checks.visual.reason}${review.checks.visual.at ? ` [at ${review.checks.visual.at}]` : ''}${newerCheckLines(review)}`,
      )
    } catch (err) {
      console.error(`${label}: ${err instanceof Error ? err.message : err}`)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  if (apply) console.log(`Spend so far: $${spent.toFixed(4)} of the $${cap.toFixed(2)} cap.`)
}

/** ENG-2260 / ENG-2261 / ENG-2262 / ENG-2226 — the newer checks' reasons, when the result has them. */
function newerCheckLines(review: { checks: object }): string {
  const checks = review.checks as Record<string, { reason: string; at?: string } | undefined>
  const names: Array<[string, string]> = [['product_match', 'product match'], ['on_plan', 'on plan'], ['native', 'feels native'], ['claims', 'claims agree']]
  return names
    .map(([id, name]) => checks[id])
    .map((c, i) => (c ? `\n  ${names[i][1]}: ${c.reason}${c.at ? ` [at ${c.at}]` : ''}` : ''))
    .join('')
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
