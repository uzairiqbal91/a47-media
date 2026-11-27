/**
 * ENG-2265 — record a `check_ad` run (over MCP, or the automatic check after `make_ad`) in
 * `ad_check_runs`, so real use shows on the Ad review page next to the re-run script's runs.
 *
 * Only for Ad review test videos (`ad_test_videos`): every run belongs to one test video (Ken, 23 Nov,
 * the smaller migration). Any other clip is not recorded.
 *
 * Best effort and called only after the result is saved: it never throws, so it can't change the
 * result, the quote or the charge. A missing table or column (production before its migration) is
 * logged once per process.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { adReviewBrandBlock, adReviewUserText, type AdReviewBrand, type AnyAdReview } from './ad-review'
import { checkRunRow, isMissingSchema, type AdCheckRunInput, type AdReviewPlan } from './ad-review-trace'

export type RecordedCheckSource = 'mcp' | 'auto'

/**
 * ENG-2264 — what the checker was handed besides the video: the saved plan (with the brand's lessons
 * and bans in force, ENG-2261) and the storage paths of the product photos it compared (ENG-2260).
 */
export interface CheckRunGiven {
  plan: AdReviewPlan | null
  productPhotoPaths: string[]
}

let warnedMissing = false

/**
 * The run's input as the checker had it. The user text is rebuilt from the same facts the checker
 * was sent, including the photo and proof-frame counts the review reports. The never list is not
 * given to the checker (it goes to the video model), so it is left out.
 */
export function checkRunInput(brand: AdReviewBrand, review: AnyAdReview, given: CheckRunGiven): AdCheckRunInput {
  const mode = review.mode === 'reel' ? 'reel' : 'ad'
  const productPhotos = mode === 'reel' ? [] : given.productPhotoPaths
  return {
    platform: review.platform,
    durationSeconds: review.durationSeconds,
    hasAudio: review.hasAudio,
    brandBlock: adReviewBrandBlock(brand),
    plan: given.plan,
    lessons: given.plan?.lessons ?? [],
    productPhotos,
    userText: adReviewUserText({
      brand,
      platform: review.platform,
      durationSeconds: review.durationSeconds,
      hasAudio: review.hasAudio,
      plan: given.plan,
      motion: review.motion ?? null,
      ...(mode === 'reel'
        ? { mode }
        : { productPhotos: review.productPhotos ?? 0, ...(review.proofFrames ? { proofFrames: review.proofFrames } : {}) }),
    }),
    motion: review.motion ?? null,
    mode,
  }
}

export async function recordCheckRun(
  client: SupabaseClient,
  params: {
    clipId: string
    source: RecordedCheckSource
    brand: AdReviewBrand
    review: AnyAdReview
    given: CheckRunGiven
    rawAnswers: string[]
  },
): Promise<void> {
  try {
    const { data: video, error: videoError } = await client
      .from('ad_test_videos')
      .select('id, client_workspace_id')
      .eq('video_generation_id', params.clipId)
      .maybeSingle()
    if (videoError) {
      console.error('[check-ad] test video lookup for the run trace failed:', videoError.message)
      return
    }
    const row = video as { id: string; client_workspace_id: string } | null
    if (!row) return
    const { error } = await client.from('ad_check_runs').insert({
      ...checkRunRow({
        videoId: row.id,
        workspaceId: row.client_workspace_id,
        input: checkRunInput(params.brand, params.review, params.given),
        result: params.review,
        rawAnswers: params.rawAnswers,
      }),
      source: params.source,
    })
    if (error) {
      if (isMissingSchema(error)) {
        if (!warnedMissing) console.warn('[check-ad] ad_check_runs is not set up here, so runs are not recorded:', error.message)
        warnedMissing = true
        return
      }
      console.error('[check-ad] run trace not saved:', error.message)
    }
  } catch (error) {
    console.error('[check-ad] run trace not saved:', error instanceof Error ? error.message : error)
  }
}
