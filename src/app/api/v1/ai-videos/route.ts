import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { classifySeedance25InputTier, seedance2OptionsFromStored, seedanceReferenceFileName, submitSeedanceJob, submitSeedance2Job, withSeedanceRuntimeOptions } from '@/lib/ai/ai-video-providers'
import { foldNegativeIntoPrompt, seedancePromptWithNegatives } from '@/lib/ai/seedance-prompt-kit'
import type { Seedance2Options, Seedance2Reference, Seedance2ReferenceRole } from '@/lib/ai/ai-video-providers'
import { submitWanJob, storeWanTaskUnlessCancelled, getDashScopeUserMessage, buildWanInput, buildWanOptions } from '@/lib/ai/dashscope-video-provider'
import { generateGeminiVideo, reconcileGeminiCredit } from '@/lib/ai/gemini-video-provider'
import { isOwnSupabaseUpload } from '@/lib/ai/upload-url-guard'
import { deleteVideoFromStorage } from '@/lib/storage/upload-video'
import { studioDurableValue, withStudioVideoPlayback } from '@/lib/storage/studio-signed-playback'
import type { WanModel, WanOptions } from '@/lib/ai/dashscope-video-provider'
import { AI_VIDEO_MODELS, contentBlockedMessage, isValidModelId, isHiddenVideoModel, HIDDEN_VIDEO_MODEL_UNAVAILABLE, calculateVideoCreditCost, isSeedanceResolution, getModelProvider, isSeedance2, isSeedance25, getModelDurationBounds, getModelAudioDefault, getModelResolutionChoices, isModelReadyForSubmission, klingCharacterOrientation, klingMotionCapSeconds, resolveModelResolution, resolveModelImageUrl, validateVideoModelMediaShape, resolveStrictFrameRatio, seedanceReferenceVideoHoldSeconds, WAN3_REFERENCE_VIDEO_HOLD_SECONDS } from '@/lib/ai/ai-video-models'
import type { SeedanceResolution } from '@/lib/ai/ai-video-models'
import type { SeedanceOptions } from '@/lib/ai/ai-video-providers'
import { refundVideoCredits } from '@/lib/credits/refund-video-credits'
import { isChargeHeld } from '@/lib/ai/queue-charge-check'
import { callbackUrlForRow, isIndeterminateSubmitError, isSubmitIndeterminate, markSubmitIndeterminate } from '@/lib/ai/submit-indeterminate'
import { accountForSeedanceJob, getAccountCount, getAccountCounts, getKeyForAccount, pickFillFirstAccount, portraitAccountCandidates } from '@/lib/ai/byteplus-accounts'
import { getFalH3MaxConcurrent, getProviderConcurrencyCap, isFalH3Model } from '@/lib/ai/provider-concurrency'
import { submitKlingJob, classifyKlingFailure, klingSubmitOptionsFromStored, type KlingModelId } from '@/lib/ai/kling-video-provider'
import { FalKlingApiError, attachKlingExecutionMetadata, falCallbackUrlForRow, inspectFalMotionVideoDuration, submitFalKlingJob, useFalForNewKlingJobs, validateFalKlingImageAspectRatios } from '@/lib/ai/fal-kling-video-provider'
import { attachMinimaxH3ExecutionMetadata, minimaxH3OptionsFromStored, resolveMinimaxH3Endpoint, submitFalMinimaxH3Job } from '@/lib/ai/fal-minimax-h3-video'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { reportBrokenVideoAccount, reportProviderQuotaExhausted } from '@/lib/ops/report-provider-quota'
import { calculateSeedance25ReservationCredits, seedance25PolicyVersionForResolution } from '@/lib/ai/seedance-2-5-pricing'
import { HELD_USAGE_CENTS_OPTION } from '@/lib/ai/seedance-charge-note'
import { mergeAiVideoMetadata, type AiVideoMetadataRow } from '@/lib/ai/ai-video-metadata'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { normalizeVideoSubmission } from '@/lib/ai/normalize-video-submission'
import {
  ALREADY_STARTING_CODE,
  INVALID_IDEMPOTENCY_KEY_MESSAGE,
  claimMediaGenerationRequest,
  coordinateMediaRequestClaim,
  lookupMediaIdempotency,
  parseIdempotencyKey,
  releaseMediaRequestClaim,
  releaseUnwrittenMediaClaim,
  replayFromLookup,
  type OpenMediaClaim,
} from '@/lib/ai/media-request-claim'
import { autoVideoInputsSchema, autoVideoPlanSchema } from '@/lib/ai/ai-video-auto-contracts'
import { getAutoVideoModelAvailability, submissionDraftFromAutoPlan } from '@/lib/ai/ai-video-auto-plan'
import { verifyAutoVideoUploads, verifyHappyHorseR2VImages } from '@/lib/ai/ai-video-auto-media'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { completePreviewMockRows, previewMockHttpResult, previewMockWriteShouldFail, PREVIEW_MOCK_OPTION } from '@/lib/ai/preview-mock-video-start'
import { AD_VIDEO_FORCE_FAIL_OPTION, AD_VIDEO_FORCE_FAIL_VALUE } from '@/lib/ads/force-ad-video-fail'
import { forcedAdCopyrightApplies } from '@/lib/ads/park-forced-ad-video'
import { A47_PAID_CENTS, staffForA47Pays, workspaceForA47Pays, type VideoStartServerOptions } from '@/lib/ads/a47-pays-remake'
import { existingPortraitAccount, faceLibraryFailureMessage, prepareStaffSeedanceReferences } from '@/lib/ai/byteplus-library'
import { registerDetectedFacePortraits, retrySeedanceReferencesAsPortraits, uploadScannedPortraits, waitForAssetPool } from '@/lib/ai/seedance-face-portrait'
import { claimSeedanceFaceSlot, falSeedanceOverflowCredits, overflowVendorWhenByteplusFull, releaseSeedanceFaceClaim } from '@/lib/ai/seedance-face-route'
import {
  higgsfieldSubmissionFromPublisherOptions,
  powerStudioUsesHiggsfieldSeedance,
  submitPowerStudioHiggsfieldJobs,
} from '@/lib/ai/power-studio-seedance-higgsfield'
import { isHiggsfieldConfigured } from '@/lib/studio/higgsfield-client'
import {
  genjutsuBillingPolicy,
  genjutsuClipTooLongMessage,
  genjutsuBillableSeconds,
  genjutsuClipTooLong,
  genjutsuCreditCost,
  isGenjutsuModel,
  normalizeGenjutsuInput,
  readGenjutsuSourceSeconds,
  submitGenjutsuJobs,
} from '@/lib/ai/genjutsu-video'
import { recordVideoGenerationCost } from '@/lib/costs/video-cost'
import { MINIMAX_H3_BILLING_POLICY } from '@/lib/usage/prices'
import { VIDEO_ACTIVE_CAP_CODE, maxConcurrentVideos } from '@/lib/ai/video-active-cap'

// 300s: Gemini Omni Flash is SYNCHRONOUS — the request blocks for the full generation
// (~34s measured) + up to a 60s file-poll. generateGeminiVideo self-bounds to OVERALL_BUDGET_MS
// (280s) so it always returns before this ceiling (a hard kill would skip the refund path).
// Async BytePlus/DashScope submits return in ~1-2s, unaffected by the higher ceiling.
export const maxDuration = 300

const autoEnvelopeSchema = z.object({
  // Validate version shape here; the shared materializer rejects unsupported versions as stale.
  autoPlan: autoVideoPlanSchema.extend({
    version: z.number().int().nonnegative(),
    policyVersion: z.number().int().nonnegative(),
  }),
  autoInputs: autoVideoInputsSchema,
}).strict()

function autoPlanStale() {
  return NextResponse.json({
    code: 'AUTO_PLAN_STALE',
    error: 'Video configuration changed. Configure it again.',
  }, { status: 409 })
}

function videoActiveCapResponse(activeCount: number, quantity: number, maxConcurrent: number) {
  return NextResponse.json(
    {
      error: activeCount >= maxConcurrent
        ? `You already have ${activeCount} video${activeCount !== 1 ? 's' : ''} generating. Please wait for one to finish.`
        : `You have ${activeCount} active and requested ${quantity}. Maximum ${maxConcurrent} concurrent videos allowed.`,
      // ENG-2243: an ad automation reads this code and waits for a free slot instead of failing.
      code: VIDEO_ACTIVE_CAP_CODE,
    },
    { status: 429 }
  )
}

function videoHourlyCapResponse(maxHourly: number) {
  return NextResponse.json(
    { error: `You've hit the hourly limit (${maxHourly} videos). Please wait before generating more.` },
    { status: 429 }
  )
}

function parseIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (!raw) return fallback
  const n = parseInt(raw, 10)
  if (Number.isNaN(n) || n < 0) return fallback
  return n
}

// Must match RAISE EXCEPTION text in deduct_credits() — see 20260312_ai_video_credits.sql
const INSUFFICIENT_CREDITS_ERROR = 'Insufficient credits'

// Server-side cap on Gemini reference images (UI allows 4). Each ref is fetched + base64-inlined
// into serverless memory, so an unbounded array is a memory/latency amplifier — cap it before charge.
const GEMINI_MAX_REFERENCE_IMAGES = 4

function isValidFrameUrl(url: string | undefined, userId: string): boolean {
  return !url || isOwnSupabaseUpload(url, userId)
}
// isOwnSupabaseUpload (strict, parse-based ownership guard for Gemini inputs) now lives in
// '@/lib/ai/upload-url-guard' so its bypass-defense is independently unit-testable.

// Auto-fail rows stuck in flight for >30 min (orphaned by crashes/timeouts).
//
// QUEUED rows get a longer leash (ENG-205 U6): a row that is `pending` with no
// external_task_id was never submitted to any provider — it is waiting on OUR drain, which is
// legitimate for Kling's 5-slot package ceiling, where a modest burst can queue past 30
// minutes with nothing wrong. Reaping those refunded users for videos that were about to
// render. They now age out at 2 hours instead — bounded (a dead drain cannot hold a charge
// forever) but far past any healthy backlog. Google rows are excluded from the leash: their
// synchronous leg legitimately sits `pending` while rendering, and recoverStuckGoogleJobs
// owns their recovery at a 10-minute TTL.
const QUEUED_ROW_TTL_MS = 2 * 60 * 60 * 1000

async function cleanupStaleJobs(
  userId: string,
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
) {
  const now = Date.now()
  const thirtyMinAgo = new Date(now - 30 * 60 * 1000).toISOString()

  const { data: staleRows } = await serviceClient
    .from('ai_video_generations')
    .select('id, credit_cost, status, external_task_id, provider, created_at, processing_started_at, options')
    .eq('publisher_id', userId)
    .in('status', ['pending', 'processing', 'downloading'])
    .lt('created_at', thirtyMinAgo)

  if (!staleRows || staleRows.length === 0) return

  const THIRTY_MIN_MS = 30 * 60 * 1000

  const reapRows = staleRows.filter(r => {
    // An unanswered submit is not stale: the provider may still deliver it. The queue cron's
    // settle step decides it; this sweep must never refund it (ENG-1335).
    if (isSubmitIndeterminate(r.options)) return false
    // Held because no charge is on record: staff decide it, never this sweep (ENG-2374).
    if (isChargeHeld(r.options)) return false
    // A DashScope task is settled by DashScope's own answer, which poll-dashscope reads every
    // minute: never failed or refunded on time alone while it may still be rendering (ENG-1533).
    if (r.provider === 'dashscope' && r.status === 'processing' && r.external_task_id) return false
    const isQueued = r.status === 'pending' && !r.external_task_id && r.provider !== 'google'
    if (isQueued) return now - new Date(r.created_at).getTime() > QUEUED_ROW_TTL_MS
    // In flight: age THIS ATTEMPT from processing_started_at, never the row's created_at.
    // Widening the queued leash to QUEUED_ROW_TTL_MS is exactly what broke created_at as a
    // proxy — a row may now legitimately sit pending for up to 2h, get submitted, and be one
    // minute into rendering while created_at already reads "stale". Ageing it by created_at
    // would reap a live render and refund a video the provider is still producing.
    // Every submit path stamps processing_started_at (drain + direct), and the drain's own
    // stale query already ages from it (drain-pending-jobs.ts) — this matches that rule.
    const attemptStart = r.processing_started_at
      ? new Date(r.processing_started_at).getTime()
      : new Date(r.created_at).getTime()
    return now - attemptStart > THIRTY_MIN_MS
  })
  if (reapRows.length === 0) return

  const dashscopeIds = reapRows.filter(r => r.provider === 'dashscope').map(r => r.id)
  const otherIds = reapRows.filter(r => r.provider !== 'dashscope').map(r => r.id)
  const failTimedOut = (ids: string[], onlyWithoutTask: boolean) => {
    if (ids.length === 0) return Promise.resolve()
    let query = serviceClient
      .from('ai_video_generations')
      .update({ status: 'failed', error_message: 'Generation timed out' })
      .eq('publisher_id', userId)
      .in('status', ['pending', 'processing', 'downloading'])
      .in('id', ids)
    // A DashScope task id can arrive after the read. Do not fail that row on time alone.
    if (onlyWithoutTask) query = query.is('external_task_id', null)
    return query
  }
  await failTimedOut(dashscopeIds, true)
  await failTimedOut(otherIds, false)

  const { data: failedRows } = await serviceClient
    .from('ai_video_generations')
    .select('id, credit_cost')
    .eq('publisher_id', userId)
    .eq('status', 'failed')
    .eq('error_message', 'Generation timed out')
    .in('id', reapRows.map(r => r.id))

  await Promise.all(
    (failedRows ?? []).map(row =>
      refundVideoCredits(serviceClient, row.id, userId, row.credit_cost, 'generation timed out')
    )
  )
}

// GET /api/ai-videos — list the user's paginated videos + available concurrent slots
export async function GET(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const PAGE_SIZE = 50
  const offset = Math.max(0, parseInt(request.nextUrl.searchParams.get('offset') ?? '0', 10) || 0)
  const sort = request.nextUrl.searchParams.get('sort') === 'oldest' ? 'oldest' : 'newest'

  const [{ data, error, count: totalCount }, { count: activeCount, error: activeError }] = await Promise.all([
    supabase
      .from('ai_video_generations')
      .select('*', { count: 'exact' })
      .eq('publisher_id', user.id)
      // Exclude Story Studio clips (they live in their own project view). Keep
      // NULL legacy rows AND any future non-story-studio source — i.e. source
      // IS DISTINCT FROM 'story-studio', not NULL-only.
      .or('source.is.null,source.neq.story-studio')
      .neq('status', 'failed')
      .order('created_at', { ascending: sort === 'oldest' })
      .range(offset, offset + PAGE_SIZE - 1),
    supabase
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'processing', 'downloading']),
  ])

  // ENG-2488 — the database's message stays in the log; the public API answers a plain sentence.
  // ENG-2502 — the active count too: unread, it would report every slot free.
  if (error || activeError) {
    console.error('[ai-videos] list read failed:', (error ?? activeError)?.message)
    return NextResponse.json({ error: 'Could not load your videos. Please try again.' }, { status: 500 })
  }

  let videoRows = (data ?? []) as AiVideoGeneration[]
  videoRows = await withStudioVideoPlayback(await createServiceClient(), user, videoRows)
  const videoIds = videoRows.map(video => video.id)
  const { data: metadataRows } = videoIds.length
    ? await (supabase.from('media_asset_metadata' as never) as any)
      .select('generation_id,display_name,is_favorite')
      .eq('publisher_id', user.id)
      .eq('media_type', 'video')
      .in('generation_id', videoIds)
    : { data: [] }

  const maxConcurrent = maxConcurrentVideos()
  const availableSlots = Math.max(0, maxConcurrent - (activeCount ?? 0))

  // Strip internal fields from client response
  const videos = mergeAiVideoMetadata(videoRows, (metadataRows ?? []) as AiVideoMetadataRow[])
    .map(video => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { account_index, provider, ...rest } = video as AiVideoGeneration & { account_index?: number; provider?: string }
      return rest
    })

  const hasMore = (totalCount ?? 0) > offset + PAGE_SIZE

  return NextResponse.json({ videos, availableSlots, maxConcurrent, hasMore, total: totalCount ?? 0 })
}

// POST /api/ai-videos — submit a new generation job
export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  return runPublisherVideoPost(req, user.id, { guestOwnAccount: true })
}

/**
 * Shared by the cookie route and Bearer `/api/v1`. `publisherId` is the human who is charged.
 * `server` is set only by our own code (ENG-2321): nothing in the request reaches it.
 */
export async function runPublisherVideoPost(req: NextRequest, publisherId: string, server: VideoStartServerOptions = {}) {
  let releaseFaceClaim: (() => Promise<void>) | null = null
  const openClaim: OpenMediaClaim = { requestId: '', charged: false, rowsWritten: false, deducting: false }
  let claimAmount = 0
  let serviceClient: Awaited<ReturnType<typeof createServiceClient>> | null = null
  try { // rpc-trycatch-ok: handler-wide error boundary; the deduct_credits inside checks { error }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  if (!body || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
  }

  const raw = body as Record<string, unknown>
  const hasAutoField = 'autoPlan' in raw || 'autoInputs' in raw
  const hasManualField = ['prompt', 'negativePrompt', 'model', 'options', 'parentVideoId', 'draftPreview'].some(key => key in raw)
  if (hasAutoField && hasManualField) {
    return NextResponse.json({ error: 'Auto and Manual fields cannot be combined' }, { status: 400 })
  }

  let autoEnvelope: z.infer<typeof autoEnvelopeSchema> | undefined
  let draft = raw
  if (hasAutoField) {
    if (process.env.AI_VIDEO_AUTO_ROUTER_ENABLED !== 'true') {
      return NextResponse.json({ error: 'Not found' }, { status: 404 })
    }
    const parsed = autoEnvelopeSchema.safeParse(raw)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid Auto video request' }, { status: 400 })
    }
    autoEnvelope = parsed.data
    if (autoEnvelope.autoInputs.references.some(ref => !isOwnSupabaseUpload(ref.url, publisherId))) return autoPlanStale()
    try {
      draft = { ...submissionDraftFromAutoPlan(autoEnvelope.autoPlan, autoEnvelope.autoInputs, getAutoVideoModelAvailability()) }
    } catch { return autoPlanStale() }
  }
  const { negativePrompt, model, options, parentVideoId } = draft
  // A blank Genjutsu note is stored as one character so the prompt column check passes.
  // The provider call drops that placeholder.
  let prompt = draft.prompt
  if (typeof model === 'string' && isGenjutsuModel(model) && (typeof prompt !== 'string' || prompt.trim().length === 0)) {
    prompt = '.'
  }

  // Server-side validation
  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    return NextResponse.json({ error: 'Prompt is required' }, { status: 400 })
  }
  if (!model || typeof model !== 'string' || !isValidModelId(model)) {
    return NextResponse.json({ error: 'Invalid model' }, { status: 400 })
  }

  const modelConfig = AI_VIDEO_MODELS[model]
  const provider = modelConfig.provider
  const klingUsesFal = provider === 'kling' && useFalForNewKlingJobs()
  // MiniMax H3 only runs through fal, so its rows always take the fal queue lane.
  let executionProvider = klingUsesFal || provider === 'minimax' ? 'fal' : provider

  if (isHiddenVideoModel(model)) {
    return NextResponse.json({ error: HIDDEN_VIDEO_MODEL_UNAVAILABLE }, { status: 400 })
  }

  if (!isModelReadyForSubmission(model)) {
    return NextResponse.json({ error: 'This video model is not ready for submission' }, { status: 409 })
  }

  // Model-aware prompt length check
  if (prompt.length > modelConfig.maxPromptChars) {
    return NextResponse.json({ error: `Prompt exceeds ${modelConfig.maxPromptChars} characters` }, { status: 400 })
  }

  // Negative prompt limit
  const maxNegativeChars = modelConfig.maxNegativePromptChars
  if (negativePrompt !== undefined && negativePrompt !== null) {
    if (typeof negativePrompt !== 'string' || negativePrompt.length > maxNegativeChars) {
      return NextResponse.json({ error: `Negative prompt exceeds ${maxNegativeChars} characters` }, { status: 400 })
    }
  }

  const safeOptions = (options && typeof options === 'object' && !Array.isArray(options))
    ? (options as Record<string, unknown>)
    : {}
  let hasWan3VideoReference = false
  let wan3ReferenceVideoDurationSec = 0

  const negativePromptStr = (typeof negativePrompt === 'string' ? negativePrompt : undefined)

  const draftPreview = raw.draftPreview === true
  if (draftPreview && model !== 'seedance-2-5') {
    return NextResponse.json({ error: 'Preview is only available for Seedance 2.5' }, { status: 400 })
  }

  const normalizedResult = normalizeVideoSubmission({
    prompt,
    negativePrompt: negativePromptStr,
    model,
    options: safeOptions,
  }, {
    pricingMode: autoEnvelope ? 'auto_conservative' : 'manual',
    seedanceDraftPreview: draftPreview,
    publisherId,
  })
  if (!normalizedResult.ok) {
    if (autoEnvelope) return autoPlanStale()
    return NextResponse.json({ error: normalizedResult.message }, {
      status: normalizedResult.code === 'model_not_ready' ? 409 : 400,
    })
  }
  const submission = normalizedResult.value

  // The pure normalizer only describes request shape. Every provider input must still be
  // re-authorized against the submitting user before a credit-capable client is created.
  if (submission.referencedUploads.some(upload => !isOwnSupabaseUpload(upload.url, publisherId))) {
    return NextResponse.json({ error: 'Input files must be uploaded through the upload endpoint' }, { status: 400 })
  }

  const hasWan27InputContract = 'wan27InputContract' in modelConfig && modelConfig.wan27InputContract === true
  if (!hasWan27InputContract) {
    const mediaShapeError = validateVideoModelMediaShape(model, safeOptions)
    if (mediaShapeError) {
      return NextResponse.json({ error: mediaShapeError }, { status: 400 })
    }
  }

  // Hidden Wan 3.0 and non-Wan-2.7 DashScope models retain their existing guards. Wan 2.7
  // canonicalizes every input (including reference voices) in the normalizer above.
  if (provider === 'dashscope' && !hasWan27InputContract) {
    if (modelConfig.requiresImage) {
      // One alias precedence, shared with the persist step below — see resolveModelImageUrl.
      const imgUrl = resolveModelImageUrl(safeOptions) ?? ''
      if (!isOwnSupabaseUpload(imgUrl, publisherId)) {
        return NextResponse.json({ error: 'Image URLs must be uploaded through the upload endpoint' }, { status: 400 })
      }
    }
    if (modelConfig.requiresReferences && Array.isArray(safeOptions.media)) {
      const media = safeOptions.media as unknown[]
      for (const entry of media) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
          return NextResponse.json({ error: 'Each reference must be an object with a URL' }, { status: 400 })
        }
        const m = entry as Record<string, unknown>
        if (typeof m.url !== 'string' || !isOwnSupabaseUpload(m.url, publisherId)) {
          return NextResponse.json({ error: 'Reference URLs must be uploaded through the upload endpoint' }, { status: 400 })
        }
        if (model === 'wan3.0-r2v') {
          const isVideo = m.type === 'video' || m.type === 'reference_video'
          const isImage = m.type === 'image' || m.type === 'reference_image'
          if (!isVideo && !isImage) {
            return NextResponse.json({ error: 'WAN 3.0 references must be images or videos' }, { status: 400 })
          }
          if (isVideo) {
            if (typeof m.durationSec !== 'number'
              || !Number.isFinite(m.durationSec)
              || m.durationSec < 1
              || m.durationSec > 15) {
              return NextResponse.json({ error: 'Reference video duration must be between 1 and 15 seconds' }, { status: 400 })
            }
            hasWan3VideoReference = true
            wan3ReferenceVideoDurationSec += m.durationSec
          }
        }
      }
      if (wan3ReferenceVideoDurationSec > 15) {
        return NextResponse.json({ error: 'Combined reference video duration must not exceed 15 seconds' }, { status: 400 })
      }
    }
    const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
    if (safeOptions.audioUrl && supportsAudio) {
      if (typeof safeOptions.audioUrl !== 'string' || !isOwnSupabaseUpload(safeOptions.audioUrl, publisherId)) {
        return NextResponse.json({ error: 'Invalid audio URL' }, { status: 400 })
      }
    }
  }

  // Validate frame/reference URLs for Seedance
  if (provider === 'byteplus') {
    const firstFrameUrl = (typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl) || undefined
    const lastFrameUrl = (typeof safeOptions.lastFrameUrl === 'string' && safeOptions.lastFrameUrl) || undefined
    const referenceImageUrl = (typeof safeOptions.referenceImageUrl === 'string' && safeOptions.referenceImageUrl) || undefined

    if (!isValidFrameUrl(firstFrameUrl, publisherId) || !isValidFrameUrl(lastFrameUrl, publisherId) || !isValidFrameUrl(referenceImageUrl, publisherId)) {
      return NextResponse.json({ error: 'Image URLs must be uploaded through the upload endpoint' }, { status: 400 })
    }

    if (lastFrameUrl && !firstFrameUrl) {
      return NextResponse.json({ error: 'Last frame requires a first frame' }, { status: 400 })
    }

  }

  // Validate Seedance 2.0 multimodal references. This runs HERE — above `createServiceClient()`
  // and the charge — because every other media guard does, and because URL ownership is the
  // half that must not be reachable after service access. It is deliberately ONE copy: an
  // earlier draft added a second ownership loop up in the byteplus block, which both shadowed
  // this block's specific messages ("Each reference must have a URL" became a re-upload
  // instruction for a field the caller never sent) and let `url: ''` through, since
  // isValidFrameUrl treats an absent URL as nothing to check.
  const isSeedance2Model = isSeedance2(model)
  let validatedReferences: Seedance2Reference[] = []
  let hasSeedanceVideoReference = false

  if (isSeedance2Model && Array.isArray(safeOptions.references)) {
    const refs = safeOptions.references as unknown[]
    const VALID_ROLES: Seedance2ReferenceRole[] = ['first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio']

    // normalizeVideoSubmission already checked each clip's length and every count against the
    // model's own limits (ENG-1193). This loop only proves each URL is the caller's own upload.
    for (const entry of refs) {
      // The array comes off the request body, so `as Array<Record<string, unknown>>` is a
      // compile-time assertion only: a `references: [null]` post would TypeError on `.url`
      // and surface as a 500 echoing the internal message instead of this 400.
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        return NextResponse.json({ error: 'Each reference must be an object with a URL' }, { status: 400 })
      }
      const ref = entry as Record<string, unknown>
      if (!ref.url || typeof ref.url !== 'string') {
        return NextResponse.json({ error: 'Each reference must have a URL' }, { status: 400 })
      }
      if (!ref.role || !VALID_ROLES.includes(ref.role as Seedance2ReferenceRole)) {
        return NextResponse.json({ error: `Invalid reference role: ${ref.role}` }, { status: 400 })
      }
      // SSRF: validate URL is user's own upload or BytePlus CDN
      if (!isValidFrameUrl(ref.url as string, publisherId)) {
        return NextResponse.json({ error: 'Reference URLs must be uploaded through the upload endpoint' }, { status: 400 })
      }
      if (ref.type === 'video') hasSeedanceVideoReference = true
    }

    validatedReferences = (refs as Array<Record<string, unknown>>).map(r => {
      const fileName = seedanceReferenceFileName(r.fileName)
      return {
        type: r.type as 'image' | 'video' | 'audio',
        url: r.url as string,
        role: r.role as Seedance2ReferenceRole,
        ...(typeof r.durationSec === 'number' && { durationSec: r.durationSec }),
        ...(fileName ? { fileName } : {}),
      }
    })
  }

  // Validate Gemini attach images — must be the user's own Supabase uploads (before any charge)
  if (provider === 'google') {
    const geminiRefs = Array.isArray(safeOptions.referenceUrls)
      ? (safeOptions.referenceUrls as unknown[]).filter((u): u is string => typeof u === 'string')
      : []
    if (geminiRefs.length > GEMINI_MAX_REFERENCE_IMAGES) {
      return NextResponse.json({ error: `Maximum ${GEMINI_MAX_REFERENCE_IMAGES} reference images allowed` }, { status: 400 })
    }
    const attachUrls = [
      ...(typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl ? [safeOptions.firstFrameUrl] : []),
      ...(typeof safeOptions.editVideoUrl === 'string' && safeOptions.editVideoUrl ? [safeOptions.editVideoUrl] : []),
      ...geminiRefs,
    ]
    for (const u of attachUrls) {
      if (!isOwnSupabaseUpload(u, publisherId)) {
        return NextResponse.json({ error: 'Input images must be uploaded through the upload endpoint' }, { status: 400 })
      }
    }
  }

  // Validate Kling frames + reference images — user's own Supabase uploads only, before any
  // charge. Capability gating is config-flag driven (R12): supportsFirstLastFrame
  // and supportsReferenceImages/maxReferenceImages come off the registry entry, never model-ID
  // string comparisons.
  const isKlingMotion = 'motionControl' in modelConfig && modelConfig.motionControl === true
  let motionObservedDurationSec: number | undefined

  if (provider === 'kling' && isKlingMotion) {
    // Motion Control: required appearance image + required motion video, both the user's
    // own uploads. The video rides the signed-URL flow, so it gets the strict parse-based
    // ownership guard (same as Gemini's edit video); the image is a frame upload.
    const motionImage = (typeof safeOptions.motionImageUrl === 'string' && safeOptions.motionImageUrl) || undefined
    const motionVideo = (typeof safeOptions.motionVideoUrl === 'string' && safeOptions.motionVideoUrl) || undefined
    // isOwnSupabaseUpload, not a bare startsWith: the strict guard parses the URL and rejects
    // `..` / `//` traversal, userinfo (`@`) tricks and non-https, where a prefix match accepts
    // `.../<me>/uploads/../<someone-else>/uploads/x.png` — the URL client normalises the dots
    // away before the fetch. Same guard the motion VIDEO check one line below already uses.
    if (!motionImage || !isOwnSupabaseUpload(motionImage, publisherId)) {
      return NextResponse.json({ error: 'Motion Control needs an appearance image uploaded through the upload endpoint' }, { status: 400 })
    }
    if (!motionVideo || !isOwnSupabaseUpload(motionVideo, publisherId)) {
      return NextResponse.json({ error: 'Motion Control needs a motion video uploaded through the upload endpoint' }, { status: 400 })
    }
    const orientation = klingCharacterOrientation(safeOptions.characterOrientation)
    if (!orientation) {
      return NextResponse.json({ error: 'Character orientation must be "video" or "image"' }, { status: 400 })
    }
    if (klingUsesFal) {
      try {
        motionObservedDurationSec = await inspectFalMotionVideoDuration(motionVideo)
      } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to inspect Motion Control video' }, { status: 400 })
      }
      const cap = klingMotionCapSeconds(orientation)
      if (motionObservedDurationSec < 3 || motionObservedDurationSec > cap) {
        return NextResponse.json({ error: `Motion Control video must be between 3 and ${cap} seconds for ${orientation} orientation` }, { status: 400 })
      }
    }
  }

  if (provider === 'kling' && !isKlingMotion) {
    const klingFirst = (typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl) || undefined
    const klingLast = (typeof safeOptions.lastFrameUrl === 'string' && safeOptions.lastFrameUrl) || undefined
    const klingRefs = Array.isArray(safeOptions.referenceImageUrls)
      ? (safeOptions.referenceImageUrls as unknown[]).filter((u): u is string => typeof u === 'string')
      : []

    for (const u of [klingFirst, klingLast, ...klingRefs]) {
      // Strict parse-based ownership (see the Motion Control note above) — a prefix match
      // lets `..` traversal walk out of the caller's own upload folder.
      if (u && !isOwnSupabaseUpload(u, publisherId)) {
        return NextResponse.json({ error: 'Image URLs must be uploaded through the upload endpoint' }, { status: 400 })
      }
    }
    if (klingLast && !klingFirst) {
      return NextResponse.json({ error: 'Last frame requires a first frame' }, { status: 400 })
    }
    const supportsFirstLast = 'supportsFirstLastFrame' in modelConfig && modelConfig.supportsFirstLastFrame === true
    if (klingLast && !supportsFirstLast) {
      return NextResponse.json({ error: 'This model does not support first + last frame' }, { status: 400 })
    }
    const supportsRefImages = 'supportsReferenceImages' in modelConfig && modelConfig.supportsReferenceImages === true
    if (klingRefs.length > 0 && !supportsRefImages) {
      return NextResponse.json({ error: 'Reference images are not supported on this model' }, { status: 400 })
    }
    const maxRefImages = ('maxReferenceImages' in modelConfig && typeof modelConfig.maxReferenceImages === 'number')
      ? modelConfig.maxReferenceImages
      : 0
    if (klingRefs.length > maxRefImages) {
      return NextResponse.json({ error: `Maximum ${maxRefImages} reference images allowed` }, { status: 400 })
    }

    if (klingUsesFal) {
      const aspectError = await validateFalKlingImageAspectRatios(
        [klingFirst, klingLast, ...klingRefs].filter((url): url is string => Boolean(url)),
      )
      if (aspectError) return NextResponse.json({ error: aspectError }, { status: 400 })
    }
  }

  if (provider === 'kling' && isKlingMotion && klingUsesFal) {
    const aspectError = await validateFalKlingImageAspectRatios([safeOptions.motionImageUrl as string])
    if (aspectError) return NextResponse.json({ error: aspectError }, { status: 400 })
  }

  // Reject unsupported requested resolutions before service-role access or credit deduction.
  // Casing differences are harmless (for example 720P vs 720p), but silently replacing 1080p
  // with 720p makes the receipt disagree with the operator's request and hides capability drift.
  let resolution = resolveModelResolution(model, safeOptions.resolution)
  if (!resolution) {
    return NextResponse.json(
      { error: `Resolution must be one of: ${getModelResolutionChoices(model).join(', ')}` },
      { status: 400 },
    )
  }

  // Validate optional parentVideoId — must be owned by this user
  let validatedParentVideoId: string | null = null
  if (parentVideoId && typeof parentVideoId === 'string') {
    const parentLookup = await createServiceClient()
    const { data: parentRow } = await parentLookup
      .from('ai_video_generations')
      .select('id')
      .eq('id', parentVideoId)
      .eq('publisher_id', publisherId)
      .single()

    if (parentRow) {
      validatedParentVideoId = parentRow.id
    }
  }

  if (model === 'happyhorse-1.1-r2v') {
    const verificationLimit = checkRateLimit(`ai-videos:happyhorse-verify:${publisherId}`, 5, 60_000)
    if (!verificationLimit.allowed) {
      return NextResponse.json(
        { error: 'Too many HappyHorse reference checks. Please wait and try again.' },
        { status: 429, headers: { 'Retry-After': String(verificationLimit.retryAfterSec) } },
      )
    }
  }

  const client = await createServiceClient()
  serviceClient = client
  if (model === 'happyhorse-1.1-r2v') {
    try {
      const verified = await verifyHappyHorseR2VImages(client, publisherId, safeOptions.media)
      if (!verified.ok) {
        return NextResponse.json({ error: 'A HappyHorse reference image failed storage validation' }, { status: 400 })
      }
    } catch {
      return NextResponse.json({ error: 'A HappyHorse reference image failed storage validation' }, { status: 400 })
    }
  }
  if (autoEnvelope) {
    try {
      const verified = await verifyAutoVideoUploads(client, publisherId, autoEnvelope.autoInputs.references)
      if (!verified.ok) return autoPlanStale()
    } catch { return autoPlanStale() }
  }

  // External Mission Control users cannot generate. After storage checks so a stale
  // upload is refused before the allowlist lookup, and before any credit charge.
  {
    const capabilityDenial = await forbidIfLimited(client, publisherId, server.guestOwnAccount === true ? 'own_account' : undefined)
    if (capabilityDenial) return capabilityDenial
  }

  // A retry of a submit that already started replays it here, before the caps below would count
  // its own videos against it. The claim further down covers a retry that races the first call.
  const parsedKey = parseIdempotencyKey(raw.idempotencyKey)
  if (parsedKey === 'invalid') {
    return NextResponse.json({ error: INVALID_IDEMPOTENCY_KEY_MESSAGE }, { status: 400 })
  }
  const idempotencyKey = parsedKey
  if (idempotencyKey) {
    const replay = replayFromLookup(await lookupMediaIdempotency(client, 'video', publisherId, idempotencyKey))
    if (replay) return NextResponse.json({ ids: replay.ids, status: replay.status }, { status: 202 })
  }

  // Clean up stale jobs
  await cleanupStaleJobs(publisherId, client)

  // Extract and clamp quantity (model-aware max)
  const maxQuantityForModel = (modelConfig.options as Record<string, { max?: number }>).quantity?.max ?? 2
  let quantity = Math.min(Math.max(Number(safeOptions.quantity ?? 1), 1), maxQuantityForModel)

  // Per-user concurrency + hourly rate limits
  const maxConcurrent = maxConcurrentVideos()
  const maxHourly = parseIntEnv('MAX_USER_HOURLY_VIDEOS', 50)
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()

  // Provider-scoped active count (ENG-205 KTD1). fal is split again: MiniMax H3
  // does not consume Kling's ceiling (ENG-1135).
  const falH3Lane = executionProvider === 'fal' && isFalH3Model(model)
  let providerActiveQuery = client
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .eq('provider', executionProvider)
    .in('status', ['processing', 'downloading'])
  if (executionProvider === 'fal') {
    providerActiveQuery = falH3Lane
      ? providerActiveQuery.like('model', 'minimax-h3%')
      : providerActiveQuery.not('model', 'like', 'minimax-h3%')
  }

  const [{ count: activeCount }, { count: recentCount }, { count: providerActiveCount }] = await Promise.all([
    client
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', publisherId)
      .in('status', ['pending', 'processing', 'downloading']),
    client
      .from('ai_video_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', publisherId)
      .gte('created_at', oneHourAgo),
    providerActiveQuery,
  ])

  if (activeCount === null || recentCount === null) {
    return NextResponse.json(
      { error: 'Unable to verify rate limits. Please try again.' },
      { status: 503 }
    )
  }

  // A cheap early refusal. The binding check is claim_media_generation_request below, which
  // counts and claims atomically so parallel submits cannot both pass.
  if (activeCount + quantity > maxConcurrent) return videoActiveCapResponse(activeCount, quantity, maxConcurrent)
  if (recentCount + quantity > maxHourly) return videoHourlyCapResponse(maxHourly)

  // Provider concurrent limit — queueing providers only (BytePlus and Kling; DashScope
  // still submits direct, Google is synchronous). Kling's over-limit behaviour is the reason
  // this gate must be proactive: past the ceiling Kling ACCEPTS the submit (HTTP 200, code 0)
  // and fails the task asynchronously, so waiting for a rejection means charged rows marked
  // processing for work that was never going to run (R9).
  // Fail CLOSED on an unknown count: countActiveByProvider() documents its null return as
  // "so callers can fail closed (refuse admission) rather than admit into an unknown state",
  // and the drain honours that. Admitting straight to the provider when we cannot prove there
  // is a free slot is the exact over-admission R9 warns about — and for Kling it is invisible,
  // because past the ceiling Kling accepts the submit and kills the task asynchronously.
  // Queueing on an unknown count is free: the drain re-counts and releases the row next cycle.
  const providerCap = falH3Lane
    ? getFalH3MaxConcurrent()
    : getProviderConcurrencyCap(executionProvider)
  const shouldQueue = (executionProvider === 'byteplus' || executionProvider === 'kling' || executionProvider === 'fal')
    && providerCap !== null
    && (providerActiveCount === null || providerActiveCount >= providerCap)

  // Validate and clamp duration/resolution for cost calculation. Bounds come from the model's
  // OWN registry entry (R12/ENG-205 U3), not provider conditionals — the old ternary chains
  // made every new provider silently inherit the last branch's defaults (Kling would have
  // gotten DashScope's 2s floor, '720P' casing, and audio-on default).
  //
  // Gemini Omni still charges the 10s cap UPFRONT for both generate and edit: its registry
  // entry pins duration to [10,10], so the clamp below reproduces the old hardcoded
  // GEMINI_MAX_DURATION_SECONDS pin. We must NOT bill edit off the client-supplied
  // `duration` (a crafted request could send duration:1 for a 10s edit and underpay). Fair
  // edit billing is applied AFTER generation by refunding down to the SOURCE length Google
  // reports for the uploaded clip (videoMetadata — server-observed, unspoofable). See the
  // google dispatch branch below.
  const { min: minDurationForModel, max: maxDurationForModel } = getModelDurationBounds(model)
  // Seedance 2.0 supports -1 for smart duration
  const rawDuration = Number(safeOptions.duration ?? 5)
  // Kling Motion Control: output length follows the motion video, unknowable at submit, and
  // Kling bills BY OUTPUT — so charge the ORIENTATION CAP upfront (image→10s, video→30s,
  // server-pinned, never the client's duration) and reconcile down to the observed output on
  // completion. Same secure shape as Gemini's cap-then-refund.
  let duration = isKlingMotion
    ? klingMotionCapSeconds(safeOptions.characterOrientation)
    : (isSeedance2Model && rawDuration === -1)
      ? -1
      : Math.min(Math.max(Math.round(rawDuration), minDurationForModel), maxDurationForModel)
  // `resolution` was resolved against this model's registry before service-role access. An
  // omitted value uses the registry default; an explicit unsupported value has already 400ed.
  // Calculate total credit cost (model-aware)
  // Smart duration (-1): charge the model's max duration upfront, then reconcile after completion.
  const billableDuration = duration === -1 ? maxDurationForModel : duration
  if (hasWan3VideoReference && wan3ReferenceVideoDurationSec + billableDuration > 30) {
    return NextResponse.json({ error: 'WAN 3.0 input and output video duration must not exceed 30 seconds' }, { status: 400 })
  }
  let seedance25Tier = isSeedance25(model)
    ? classifySeedance25InputTier(validatedReferences)
    : undefined
  const referenceVideoDurationSec = validatedReferences.reduce(
    (sum, reference) => reference.role === 'reference_video' ? sum + (reference.durationSec ?? 0) : sum,
    0,
  )
  let perVideoCost = seedance25Tier
    ? calculateSeedance25ReservationCredits(billableDuration, seedance25Tier, referenceVideoDurationSec, undefined, isSeedance25(model) ? model : undefined)
    : calculateVideoCreditCost(model, billableDuration, resolution, hasWan3VideoReference ? WAN3_REFERENCE_VIDEO_HOLD_SECONDS : hasSeedanceVideoReference ? seedanceReferenceVideoHoldSeconds(model, safeOptions.omniReferenceTaskType === 'extend' || safeOptions.omniReferenceTaskType === 'edit') : 0, typeof safeOptions.generateAudio === 'boolean' ? safeOptions.generateAudio : undefined)
  let totalCost = perVideoCost * quantity

  // Route-level billing, persistence, and dispatch all consume the single normalized result.
  // The preceding checks are retained temporarily as defense-in-depth while callers migrate.
  duration = submission.duration
  resolution = submission.resolution
  quantity = submission.quantity
  seedance25Tier = submission.seedance25Tier
  perVideoCost = submission.perVideoCost
  totalCost = submission.totalCost

  // Genjutsu bills the file we can read, not the length the browser claimed.
  if (isGenjutsuModel(model)) {
    const videoUrl = typeof submission.providerOptions.videoUrl === 'string'
      ? submission.providerOptions.videoUrl
      : ''
    let sourceSeconds: number
    try {
      sourceSeconds = await readGenjutsuSourceSeconds(videoUrl)
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Could not read the clip.' },
        { status: 400 },
      )
    }
    const billedSeconds = genjutsuBillableSeconds(model, sourceSeconds)
    if (billedSeconds == null) {
      return NextResponse.json({ error: 'The clip must be at least 4 seconds.' }, { status: 400 })
    }
    if (genjutsuClipTooLong(model, sourceSeconds)) {
      return NextResponse.json({ error: genjutsuClipTooLongMessage(model) }, { status: 400 })
    }
    const probedCost = genjutsuCreditCost(model, resolution, billedSeconds)
    duration = billedSeconds
    perVideoCost = probedCost
    totalCost = probedCost * quantity
    submission.duration = billedSeconds
    submission.perVideoCost = probedCost
    submission.totalCost = totalCost
    submission.providerOptions = {
      ...submission.providerOptions,
      sourceDurationSec: sourceSeconds,
      billedSeconds,
    }
  }

  // Power Studio Seedance 2.5 temporarily executes on Higgsfield. The registry provider stays
  // byteplus so AI Videos is unchanged; only this request's executionProvider flips.
  // Higgsfield accepts 480p and 720p. 1080p stays on BytePlus.
  const useHiggsfield = powerStudioUsesHiggsfieldSeedance(raw.client_source, model)
    && submission.resolution !== '1080p'
  let higgsfieldJob: { endpoint: string; body: Record<string, unknown> } | null = null
  if (useHiggsfield) {
    if (!isHiggsfieldConfigured()) {
      return NextResponse.json({ error: 'Power Studio video is temporarily sent through Higgsfield, and that connection is not set up.' }, { status: 503 })
    }
    const references = Array.isArray(submission.providerOptions.references)
      ? submission.providerOptions.references as Array<{ url?: unknown; role?: unknown; type?: unknown }>
      : []
    const built = higgsfieldSubmissionFromPublisherOptions(prompt.trim(), {
      ratio: typeof submission.providerOptions.ratio === 'string' ? submission.providerOptions.ratio : undefined,
      duration: submission.duration,
      resolution: submission.resolution,
      generateAudio: submission.providerOptions.generate_audio === true,
      references,
    })
    if (!built.submission) {
      return NextResponse.json({ error: built.error }, { status: 400 })
    }
    higgsfieldJob = built.submission
    executionProvider = 'higgsfield'
    submission.seedanceDraftRole = undefined
  }

  // A Seedance 2.0 / 2.5 image or video with a real face is registered as a virtual portrait,
  // then swapped for asset:// before we charge. No face stays a normal URL. Audio is never a portrait.
  // A file still being checked stays pending and keeps the credit. A rejected file stops here.
  let pinnedPortraitAccount: number | null = null
  let deferPortraitUpload = false
  // Higgsfield cannot fetch asset:// portraits, so Power Studio skips that swap.
  if (!useHiggsfield && provider === 'byteplus' && isSeedance2Model && Array.isArray(submission.providerOptions.references)) {
    const references = submission.providerOptions.references as Seedance2Reference[]
    if (references.length > 0) {
      // Overflow and a waiting upload both keep the references as they are.
      let prepared: Awaited<ReturnType<typeof prepareStaffSeedanceReferences>> = { references, pending: false, rejected: null }
      let registered: Awaited<ReturnType<typeof registerDetectedFacePortraits>> = { rejected: null, scans: [] }
      try {
        const scanned = await registerDetectedFacePortraits(client, publisherId, references, undefined, false)
        registered = scanned
        const hasFace = scanned.scans.some(scan => scan.verdict === 'portrait')
        const claimed = hasFace ? await claimSeedanceFaceSlot(client, publisherId, quantity) : null
        if (hasFace && !claimed) {
          return NextResponse.json({ error: 'Could not check the video line. Try again.' }, { status: 503 })
        }
        if (claimed?.claimId) {
          const claimId = claimed.claimId
          releaseFaceClaim = () => releaseSeedanceFaceClaim(client, claimId)
        }
        let overflowVendor: 'higgsfield' | 'fal' | null = claimed?.vendor === 'higgsfield' || claimed?.vendor === 'fal'
          ? claimed.vendor
          : null
        let assetPoolFull = false
        if (!overflowVendor && hasFace) {
          const existingAccount = await existingPortraitAccount(client, publisherId, references)
          const portraitCounts = await getAccountCounts(client)
          const accountIndex = accountForSeedanceJob({
            counts: portraitCounts,
            hasPortrait: true,
            existingPortraitAccount: existingAccount,
            portraitCandidates: portraitAccountCandidates(getAccountCount()),
          })
          if (accountIndex === null) {
            deferPortraitUpload = true
          } else {
            const uploaded = await uploadScannedPortraits(client, publisherId, references, scanned.scans, accountIndex)
            if (uploaded.rejected) {
              return NextResponse.json({ error: uploaded.rejected }, { status: 400 })
            }
            if (uploaded.quotaFull) {
              // ENG-1688: BytePlus has no asset room for the portrait. That is "BytePlus is full"
              // too, so it takes the same overflow offer; the confirmed press lands here again.
              assetPoolFull = true
              overflowVendor = await overflowVendorWhenByteplusFull(client)
              if (!overflowVendor) {
                return NextResponse.json({ error: 'Could not check the video line. Try again.' }, { status: 503 })
              }
              const release = releaseFaceClaim
              releaseFaceClaim = null
              if (release) await release()
            } else if (uploaded.rateLimited) {
              // ENG-2426: CreateAsset write QPM — keep faces already Active, create the video
              // row, and let the queue finish the rest (facePortraitChecked stays false).
              pinnedPortraitAccount = accountIndex
              deferPortraitUpload = true
              prepared = { references, pending: false, rejected: null }
              console.warn('[ai-videos] face CreateAsset rate-limited; queuing video for later portrait finish', {
                publisherId,
                accountIndex,
              })
            } else {
              pinnedPortraitAccount = accountIndex
              prepared = await prepareStaffSeedanceReferences(client, publisherId, references, accountIndex)
            }
          }
        } else if (!hasFace) {
          prepared = await prepareStaffSeedanceReferences(client, publisherId, references)
        }
        if (overflowVendor) {
          // ENG-1334: the overflow floor stays on the cap hold; only BytePlus bills the measured clip.
          const byteplusCreditCost = submission.seedance25CapPerVideoCost ?? perVideoCost
          // ENG-1140: the overflow quote is flat per second, so at 1080p it can sit below the
          // BytePlus hold. Never quote the overflow cheaper than the line the user was moved off.
          const quoted = Math.max(falSeedanceOverflowCredits(model, duration, resolution), byteplusCreditCost)
          if (raw.confirmOverflowCredits !== quoted) {
            return NextResponse.json({
              error: 'BytePlus is full. Confirm the higher price to continue.',
              needsOverflowConfirm: true,
              credits: quoted,
              vendor: overflowVendor,
            }, { status: 409 })
          }
          executionProvider = overflowVendor
          perVideoCost = quoted
          totalCost = perVideoCost * quantity
          submission.providerOptions = {
            ...submission.providerOptions,
            references,
            facePortraitChecked: true,
            referenceFaceScans: scanned.scans,
            seedanceFaceVendor: overflowVendor,
            byteplusCreditCost,
            // The queue never sends this row back to BytePlus: a free slot does not make asset room.
            ...(assetPoolFull ? { overflowReason: 'asset_pool_full' } : {}),
          }
        } else {
          if (prepared.rejected) {
            return NextResponse.json({ error: prepared.rejected }, { status: 400 })
          }
          // ENG-2426: keep swap/pending assignment inside the face try so a bad reference shape
          // surfaces as a face-library failure with a real reason, not a bare 500.
          const holdsPortrait = prepared.references.some(ref => typeof ref.url === 'string' && ref.url.startsWith('asset://'))
          submission.providerOptions = {
            ...submission.providerOptions,
            references: prepared.references,
            facePortraitChecked: !deferPortraitUpload,
            referenceFaceScans: registered.scans,
            ...(prepared.pending && !deferPortraitUpload ? { byteplusLibraryPending: true } : {}),
            ...(holdsPortrait ? { virtualPortraitRelease: 'pending' } : {}),
          }
        }
      } catch (err) {
        // ENG-2422 / ENG-2426: log the real provider failure; return a short sanitized reason so
        // automations can put it on last_run_note / the failed bell (preview logs are often 403).
        const detail = err instanceof Error
          ? {
            name: err.name,
            message: err.message,
            code: 'code' in err ? String((err as { code: unknown }).code) : undefined,
            stack: err.stack,
          }
          : err
        console.error('[ai-videos] face library lookup failed:', detail)
        return NextResponse.json({ error: faceLibraryFailureMessage(err) }, { status: 500 })
      }
    }
  }

  // ENG-2321: A47 pays for a staff brand's automatic ad remake. Staff is read again here, where the charge
  // is waived: not staff, or not readable, starts nothing. ENG-2470: an automation on an A47-paid
  // workspace names that workspace instead, and its payer is read again here the same way.
  const a47Pays = server.a47Pays === true
  if (a47Pays) {
    const workspaceId = typeof server.a47PaysWorkspaceId === 'string' ? server.a47PaysWorkspaceId : null
    const allowed = workspaceId
      ? await workspaceForA47Pays(client, workspaceId, publisherId)
      : await staffForA47Pays(client, publisherId)
    if (allowed !== true) {
      return NextResponse.json(
        {
          error: allowed === null
            ? 'Could not confirm who pays for this video, so nothing was started.'
            : workspaceId ? 'A47 does not pay for this workspace, so nothing was started.' : 'A47 pays only for staff accounts, so nothing was started.',
        },
        { status: allowed === null ? 503 : 403 },
      )
    }
  }

  // Upfront credit deduction. An idempotency key is claimed on this row first, so a replay
  // returns the existing generation and never reaches deduct_credits.
  const modelLabel = AI_VIDEO_MODELS[model].label
  const description = `${modelLabel} video — ${quantity > 1 ? `${quantity}× ` : ''}${duration}s @ ${resolution} — ${totalCost} cents of usage`
  const claimed = await coordinateMediaRequestClaim({
    key: idempotencyKey,
    lookup: () => lookupMediaIdempotency(client, 'video', publisherId, idempotencyKey ?? ''),
    claim: () => claimMediaGenerationRequest(client, {
      publisherId,
      kind: 'video',
      prompt: prompt.trim(),
      negativePrompt: negativePromptStr?.trim() || null,
      idempotencyKey,
      slots: quantity,
      maxActive: maxConcurrent,
      maxHourly,
      settings: {
        model,
        modelLabel,
        provider,
        duration,
        resolution,
        quantity,
        ...(autoEnvelope && {
          routingMode: 'auto',
          routerPolicyVersion: autoEnvelope.autoPlan.policyVersion,
          routerSource: autoEnvelope.autoPlan.source,
          routerOperation: autoEnvelope.autoPlan.operation,
          routerReasonCode: autoEnvelope.autoPlan.reasonCode,
        }),
        ...(a47Pays && { [A47_PAID_CENTS]: totalCost }),
      },
    }),
  })
  if (claimed.kind === 'replay') {
    return NextResponse.json({ ids: claimed.ids, status: claimed.status }, { status: 202 })
  }
  if (claimed.kind === 'busy') {
    return NextResponse.json(
      { error: 'This video is already starting.', code: ALREADY_STARTING_CODE },
      { status: 409 },
    )
  }
  if (claimed.kind === 'active_cap') return videoActiveCapResponse(claimed.active, quantity, maxConcurrent)
  if (claimed.kind === 'hourly_cap') return videoHourlyCapResponse(maxHourly)
  if (claimed.kind !== 'inserted') {
    return NextResponse.json({ error: 'Failed to prepare video generation' }, { status: 500 })
  }
  const mediaRequest = claimed.row
  openClaim.requestId = mediaRequest.id
  // ENG-2321: from here the person's price is 0, so the row's credit_cost is 0 and no refund or
  // settlement has anything to give back. The price A47 pays is on the claim above.
  if (a47Pays) {
    perVideoCost = 0
    totalCost = 0
  }
  claimAmount = totalCost
  // supabase-js .rpc() resolves with { error } on a Postgres RAISE EXCEPTION — it does NOT
  // throw — so a try/catch here would be dead code and let an insufficient-credits deduct
  // fall through to a free render. Inspect { error } explicitly. A throw from the client
  // itself is different: the charge may have landed, so the catch leaves this claim.
  openClaim.deducting = !a47Pays
  const { error: deductErr } = a47Pays ? { error: null } : await client.rpc('deduct_credits', {
    p_publisher_id: publisherId,
    p_amount: totalCost,
    p_description: description,
    p_media_request_id: mediaRequest.id,
  })
  openClaim.deducting = false
  if (deductErr) {
    await releaseMediaRequestClaim(client, publisherId, mediaRequest.id)
    openClaim.requestId = ''
    if (deductErr.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
      return NextResponse.json(
        { error: 'Insufficient credits', required: totalCost },
        { status: 402 }
      )
    }
    console.error('[ai-videos] credit deduction failed:', deductErr.message)
    return NextResponse.json({ error: 'Credit deduction failed' }, { status: 500 })
  }
  openClaim.charged = !a47Pays

  // Build provider-specific options for DB storage
  let providerOpts: Record<string, unknown>

  // Build webhook callback URL (shared by both Seedance 1.5 and 2.0). Like Kling's below, it is
  // deliberately NOT part of `providerOpts`: that object is persisted to the row and the list
  // endpoint returns `options` verbatim to the owner, so storing this would hand every signed-in
  // user the global BYTEPLUS_WEBHOOK_SECRET — and /api/webhook/byteplus-video authenticates on
  // that token alone, resolving the row from the request body with no ownership check. It is
  // spread in at submit time instead (the drain ensure-defaults it for queued rows).
  let callbackUrl: string | undefined
  const webhookSecret = process.env.BYTEPLUS_WEBHOOK_SECRET
  if (webhookSecret) {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
      || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
    if (siteUrl) {
      callbackUrl = `${siteUrl}/api/webhook/byteplus-video?token=${webhookSecret}`
    }
  }

  // Audio default comes from the model's registry entry, NOT a literal `true` — Kling's
  // entries default false because audio costs +50% there while our charge is resolution-only,
  // so a hardcoded `true` would silently halve Kling margin for every caller that omits the
  // field (agent submits, retries, minimal API calls). Models with no audio toggle resolve
  // undefined → true, preserving the old literal for providers whose branches ignore it.
  const generateAudio = typeof safeOptions.generateAudio === 'boolean' ? safeOptions.generateAudio
    : typeof safeOptions.generate_audio === 'boolean' ? safeOptions.generate_audio
    : (getModelAudioDefault(model) ?? true)

  if (provider === 'byteplus' && isSeedance2Model) {
    // Seedance 2.0 — content array format
    const validRatios = ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive']
    const requestedRatio = validRatios.includes(safeOptions.ratio as string) ? safeOptions.ratio as string : 'adaptive'
    const seedance2Opts: Seedance2Options = {
      // Resolved HERE, not only at the provider, because this object is what gets persisted as
      // `ai_video_generations.options`. Storing the caller's 9:16 while `adaptive` goes over the
      // wire makes the row lie about its own request: the history card badge renders
      // options.ratio verbatim, and "Try Again" prefills a ratio that was never used.
      ratio: resolveStrictFrameRatio(model, requestedRatio, validatedReferences),
      duration,
      resolution,
      generate_audio: generateAudio,
      watermark: false,
      references: validatedReferences,
      safetyIdentifier: publisherId.replace(/-/g, '').slice(0, 64),
    }
    providerOpts = seedance2Opts as unknown as Record<string, unknown>
  } else if (provider === 'byteplus') {
    // Seedance 1.5 — flat params format
    const seedanceOpts: SeedanceOptions = {
      ratio: (['16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'].includes(safeOptions.ratio as string)
        ? safeOptions.ratio as string
        : '16:9'),
      duration,
      resolution,
      generate_audio: generateAudio,
      watermark: false,
      firstFrameUrl: (typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl) || undefined,
      lastFrameUrl: (typeof safeOptions.lastFrameUrl === 'string' && safeOptions.lastFrameUrl) || undefined,
      referenceImageUrl: (typeof safeOptions.referenceImageUrl === 'string' && safeOptions.referenceImageUrl) || undefined,
    }

    providerOpts = seedanceOpts as unknown as Record<string, unknown>
  } else if (provider === 'kling') {
    // Kling — validated above; ratio validated against the model's own registry choices.
    // The secret-bearing callback URL is deliberately NOT stored here: `options` is
    // persisted to the row and returned to the row owner by the list endpoint, so a stored
    // callbackUrl would hand every user the global webhook secret. It is built at submit
    // time instead (dispatch branch below; the drain ensure-defaults it for queued rows).
    const ratioChoices: readonly string[] = ('ratio' in modelConfig.options)
      ? (modelConfig.options as { ratio: { choices: readonly string[] } }).ratio.choices
      : ['16:9']
    const klingRefs = Array.isArray(safeOptions.referenceImageUrls)
      ? (safeOptions.referenceImageUrls as unknown[]).filter((u): u is string => typeof u === 'string')
      : []
    providerOpts = {
      duration,
      resolution,
      ratio: ratioChoices.includes(safeOptions.ratio as string) ? safeOptions.ratio as string : '16:9',
      generateAudio,
      ...(isKlingMotion
        ? {
            // Validated above; the flag comes from the registry, never the client.
            motionControl: true,
            motionVideoUrl: safeOptions.motionVideoUrl as string,
            motionImageUrl: safeOptions.motionImageUrl as string,
            characterOrientation: safeOptions.characterOrientation as 'video' | 'image',
            ...(motionObservedDurationSec !== undefined && { motionObservedDurationSec }),
            // The reference clip's length is persisted for display and reuse.
            // VideoGeneratorForm sends it; without this spread the round-trip is broken.
            // Display-only: it is
            // never used for billing, which reconciles from the provider-reported output.
            ...(typeof safeOptions.motionVideoDurationSec === 'number'
              && safeOptions.motionVideoDurationSec > 0
              && { motionVideoDurationSec: safeOptions.motionVideoDurationSec }),
          }
        : {
            ...(typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl && { firstFrameUrl: safeOptions.firstFrameUrl }),
            ...(typeof safeOptions.lastFrameUrl === 'string' && safeOptions.lastFrameUrl && { lastFrameUrl: safeOptions.lastFrameUrl }),
            ...(klingRefs.length > 0 && { referenceImageUrls: klingRefs }),
          }),
    }
  } else if (provider === 'minimax') {
    providerOpts = submission.providerOptions
  } else if (provider === 'google') {
    const referenceUrls = Array.isArray(safeOptions.referenceUrls)
      ? (safeOptions.referenceUrls as unknown[]).filter((u): u is string => typeof u === 'string')
      : []
    // All three media inputs the google dispatch reads are persisted, not just two: the row is
    // what the lightbox renders, what Try Again replays, and what DELETE walks to reclaim
    // storage, so a field that reaches the provider but not the row is an orphaned upload and a
    // retry that silently degrades to pure text-to-video.
    providerOpts = {
      ratio: (['16:9', '9:16'].includes(safeOptions.ratio as string) ? safeOptions.ratio as string : '16:9'),
      ...(typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl && { firstFrameUrl: safeOptions.firstFrameUrl }),
      ...(referenceUrls.length > 0 && { referenceUrls }),
      ...(typeof safeOptions.editVideoUrl === 'string' && safeOptions.editVideoUrl && { editVideoUrl: safeOptions.editVideoUrl }),
    }
  } else {
    // DashScope (Wan 2.7)
    const wanOpts: WanOptions = {
      duration,
      resolution,
      watermark: false,
      prompt_extend: typeof safeOptions.promptExtend === 'boolean' ? safeOptions.promptExtend : false,
    }

    // Ratio — only for T2V and R2V (I2V derives ratio from input image)
    if (!modelConfig.requiresImage) {
      wanOpts.ratio = (['16:9', '4:3', '1:1', '3:4', '9:16'].includes(safeOptions.ratio as string)
        ? safeOptions.ratio as string
        : '16:9')
    }

    // Store I2V image URL and R2V media in options for retry/display. The alias is resolved by
    // the SAME helper the ownership guard above uses — persisting it last-write-wins while
    // validating it first-truthy-wins let a request carrying both keys get one URL checked and
    // the other one submitted to DashScope.
    const opts: Record<string, unknown> = { ...wanOpts }
    const persistedImgUrl = resolveModelImageUrl(safeOptions)
    if (persistedImgUrl) opts.imgUrl = persistedImgUrl
    if (Array.isArray(safeOptions.media)) opts.media = safeOptions.media

    // Audio URL — only for models with supportsAudio flag (e.g. Wan 2.7 T2V/I2V)
    const supportsAudio = 'supportsAudio' in modelConfig && modelConfig.supportsAudio === true
    if (safeOptions.audioUrl && supportsAudio) {
      const audioUrl = String(safeOptions.audioUrl)
      opts.audioUrl = audioUrl
    }

    providerOpts = opts
  }

  // The stored object is safe to return to the browser. Seedance callback/safety metadata is
  // derived only in-memory immediately before submission.
  // Attach Kling execution metadata AFTER this assignment. The normalizer does not know Fal vs
  // direct; attaching earlier on the discarded builder left production rows as provider=fal
  // with no transport, then submitted them to the empty direct-Kling pack.
  try {
    providerOpts = provider === 'kling'
      ? attachKlingExecutionMetadata(submission.providerOptions, model, klingUsesFal)
      : provider === 'minimax'
        ? attachMinimaxH3ExecutionMetadata(submission.providerOptions, model)
        : submission.providerOptions
  } catch (err) {
    // This runs after deduct_credits and before a generation row exists. A config
    // rejection here used to return 500 and keep the charge plus the idempotency key.
    const message = (err instanceof Error ? err.message : 'This video could not start.').slice(0, 200)
    const { error: refundErrResult } = a47Pays ? { error: null } : await client.rpc('refund_credits', {
      p_publisher_id: publisherId,
      p_amount: totalCost,
      p_description: `AI Video refund — did not start — ${totalCost} cents of usage`,
      p_media_request_id: mediaRequest.id,
    })
    if (refundErrResult) console.error('[ai-videos] pre-insert refund failed:', refundErrResult.message)
    await releaseMediaRequestClaim(client, publisherId, mediaRequest.id)
    openClaim.requestId = ''
    return NextResponse.json({ error: message }, { status: 400 })
  }
  // ENG-1334: the hold taken, kept because settlement rewrites credit_cost to the final charge.
  if (isSeedance25(model)) providerOpts = { ...providerOpts, [HELD_USAGE_CENTS_OPTION]: perVideoCost }
  // ENG-1956: a preview row never reaches a vendor; the queue drain skips this flag.
  if (previewVendorsMustMock()) providerOpts = { ...providerOpts, [PREVIEW_MOCK_OPTION]: true }
  // ENG-2217: proof switch. Skip BytePlus and leave the row processing. The automation
  // run fails it after the ledger row exists. Ignored unless every gate in forcedAdCopyrightApplies holds.
  const forceAdCopyright = await forcedAdCopyrightApplies(client, req.headers)
  if (forceAdCopyright) providerOpts = { ...providerOpts, [AD_VIDEO_FORCE_FAIL_OPTION]: AD_VIDEO_FORCE_FAIL_VALUE }
  if (higgsfieldJob) {
    providerOpts = {
      ...providerOpts,
      executionRoute: 'higgsfield',
      higgsfieldEndpoint: higgsfieldJob.endpoint,
    }
  }

  // Insert rows
  const rows = Array.from({ length: quantity }, () => ({
    publisher_id: publisherId,
    prompt: prompt.trim(),
    negative_prompt: negativePromptStr?.trim() || null,
    model,
    provider: executionProvider,
    options: studioDurableValue(providerOpts),
    status: (forceAdCopyright ? 'processing' : 'pending') as 'pending' | 'processing',
    ...(forceAdCopyright ? { processing_started_at: new Date().toISOString() } : {}),
    credit_cost: perVideoCost,
    ...(pinnedPortraitAccount !== null ? { account_index: pinnedPortraitAccount } : {}),
    media_request_id: mediaRequest.id,
    ...(seedance25Tier && {
      billing_input_tier: seedance25Tier,
      billing_policy_version: seedance25PolicyVersionForResolution(resolution, model),
      usage_reconciliation_status: 'pending',
    }),
    ...(isGenjutsuModel(model) && { billing_policy_version: genjutsuBillingPolicy(model) }),
    ...(provider === 'minimax' && { billing_policy_version: MINIMAX_H3_BILLING_POLICY }),
    ...(submission.seedanceDraftRole === 'preview' && { seedance_draft_role: 'preview' }),
    ...(hasWan3VideoReference && {
      usage_reconciliation_status: 'pending' as const,
    }),
  }))

  const { data: insertedRows, error: insertError } = await client
    .from('ai_video_generations')
    .insert(rows)
    .select('id')

  if (insertError || !insertedRows) {
    try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
      const { error: refundErrResult } = a47Pays ? { error: null } : await client.rpc('refund_credits', {
        p_publisher_id: publisherId,
        p_amount: totalCost,
        p_description: `AI Video refund — batch insert failed — ${totalCost} cents of usage`,
        p_media_request_id: mediaRequest.id,
      })
      if (refundErrResult) {
        console.error('[ai-videos] batch refund failed:', refundErrResult)
        await reportRefundFailure(client, {
          dedupeKey: crypto.randomUUID(), // batch insert failed — no row ids exist
          message: `AI Video batch refund of ${totalCost} cents after insert failure FAILED`,
          context: { rpc: 'refund_credits', publisherId: publisherId, amount: totalCost, error: refundErrResult.message },
        })
      }
    } catch (refundErr) {
      console.error('[ai-videos] batch refund threw:', refundErr)
      await reportRefundFailure(client, {
        dedupeKey: crypto.randomUUID(),
        message: `AI Video batch refund of ${totalCost} cents after insert failure THREW`,
        context: { rpc: 'refund_credits', publisherId: publisherId, amount: totalCost, error: refundErr instanceof Error ? refundErr.message : String(refundErr) },
      })
    }
    await releaseMediaRequestClaim(client, publisherId, mediaRequest.id)
    openClaim.requestId = ''
    return NextResponse.json({ error: 'Failed to create job' }, { status: 500 })
  }
  openClaim.rowsWritten = true
  const rowIds = insertedRows.map(r => r.id)

  if (forceAdCopyright) {
    return NextResponse.json({ ids: rowIds, status: 'processing' }, { status: 202 })
  }

  // Best-effort: set parent_video_id
  if (validatedParentVideoId) {
    await client
      .from('ai_video_generations')
      .update({ parent_video_id: validatedParentVideoId } as Record<string, unknown>)
      .in('id', rowIds)
      .then(() => {}, () => {})
  }

  if (previewVendorsMustMock()) {
    const mocked = await completePreviewMockRows(client, {
      rowIds,
      publisherId,
      perVideoCost,
      forceWriteFailure: previewMockWriteShouldFail(req.headers),
    })
    const http = previewMockHttpResult(mocked)
    return NextResponse.json(http.body, { status: http.httpStatus })
  }

  // Submit to provider
  if (executionProvider === 'higgsfield' && higgsfieldJob) {
    await submitPowerStudioHiggsfieldJobs(client, {
      rowIds,
      publisherId,
      perVideoCost,
      submission: higgsfieldJob,
    })
    return NextResponse.json({ ids: rowIds, status: 'pending' }, { status: 202 })
  }

  if ((executionProvider === 'fal' || executionProvider === 'higgsfield') && isSeedance2Model) {
    return NextResponse.json({ ids: rowIds, status: 'pending' }, { status: 202 })
  }

  if (isGenjutsuModel(model)) {
    const parsed = normalizeGenjutsuInput(model, submission.providerOptions, prompt.trim())
    if (!parsed.ok) {
      await Promise.all(rowIds.map(async (rowId) => {
        await client
          .from('ai_video_generations')
          .update({ status: 'failed', error_message: parsed.message })
          .eq('id', rowId)
          .eq('status', 'pending')
        await refundVideoCredits(client, rowId, publisherId, perVideoCost, parsed.message)
      }))
      return NextResponse.json({ ids: rowIds, status: 'failed' }, { status: 202 })
    }
    await submitGenjutsuJobs(client, {
      modelId: model,
      rowIds,
      publisherId,
      perVideoCost,
      input: parsed.value,
      resolution,
    })
    return NextResponse.json({ ids: rowIds, status: 'processing' }, { status: 202 })
  }

  if (provider === 'byteplus') {
    if (shouldQueue || providerOpts.byteplusLibraryPending === true || deferPortraitUpload) {
      console.log(providerOpts.byteplusLibraryPending === true
        ? `[ai-videos] Face library still checking, queuing ${rowIds.length} job(s)`
        : `[ai-videos] Provider queue active (byteplus ${providerActiveCount}/${providerCap}), queuing ${rowIds.length} job(s)`)
      return NextResponse.json({ ids: rowIds, status: 'pending' }, { status: 202 })
    }

    // BytePlus: multi-account key rotation
    const accountCounts = await getAccountCounts(client)
    const assignments = rowIds.map((rowId) => {
      const accountIndex = pinnedPortraitAccount !== null
        ? pickFillFirstAccount(accountCounts, { only: [pinnedPortraitAccount] })
        : pickFillFirstAccount(accountCounts)
      if (accountIndex !== null) {
        accountCounts.set(accountIndex, (accountCounts.get(accountIndex) || 0) + 1)
      }
      return { rowId, accountIndex }
    })

    await Promise.allSettled(
      assignments.map(async ({ rowId, accountIndex }) => {
        try {
          if (accountIndex === null) {
            console.log(`[ai-videos] All accounts full, leaving ${rowId} as pending`)
            return
          }
          const apiKey = getKeyForAccount(accountIndex)
          // Secret-bearing callback is added HERE, not in the stored `providerOpts` — see the
          // note where callbackUrl is built.
          let taskId: string
          if (isSeedance2Model) {
            const storedSeedance = seedance2OptionsFromStored(providerOpts)
            const seedanceSubmitOptions = submission.seedanceDraftRole === 'preview'
              ? { ...storedSeedance, draft: true, resolution: '480p' }
              : storedSeedance
            taskId = await submitSeedance2Job(
              modelConfig.modelId,
              seedancePromptWithNegatives(prompt.trim(), negativePromptStr),
              withSeedanceRuntimeOptions(seedanceSubmitOptions, publisherId, callbackUrlForRow(callbackUrl, rowId)),
              apiKey,
            )
          } else {
            const submitOpts = { ...providerOpts, ...(callbackUrl && { callbackUrl }) }
            taskId = await submitSeedanceJob(
              submission.prompt,
              submitOpts as unknown as SeedanceOptions,
              submission.negativePrompt,
              apiKey,
            )
          }
          await client
            .from('ai_video_generations')
            .update({ status: 'processing', external_task_id: taskId, account_index: accountIndex, processing_started_at: new Date().toISOString() })
            .eq('id', rowId)
        } catch (err) {
          console.error('[ai-videos] Seedance submission error for row', rowId, ':', err)
          const errDetail = err instanceof Error ? err.message : 'Unknown error'
          if (isIndeterminateSubmitError(err)) {
            // BytePlus may have the job: keep the charge, never resend, let the settle step decide (ENG-1335).
            await markSubmitIndeterminate(client, rowId, { provider: 'byteplus', accountIndex, reason: errDetail })
            return
          }
          if (
            accountIndex !== null
            && isSeedance2Model
            && (errDetail.includes('PrivacyInformation') || errDetail.includes('InputImageSensitiveContentDetected'))
          ) {
            try {
              const recovered = await retrySeedanceReferencesAsPortraits(client, publisherId, providerOpts, accountIndex)
              if (recovered.ok) {
                await client
                  .from('ai_video_generations')
                  .update({ status: 'pending', account_index: accountIndex, error_message: null, options: recovered.options })
                  .eq('id', rowId)
                console.log(`[ai-videos] real-person block on ${rowId}; queued the virtual portrait retry`)
                return
              }
              if (recovered.quotaFull) {
                // ENG-1688: BytePlus has no asset room. The row waits for the queue, which makes the
                // portrait again once there is room; the charge stays held, nothing is refunded.
                await client
                  .from('ai_video_generations')
                  .update({
                    status: 'pending',
                    account_index: accountIndex,
                    error_message: null,
                    options: waitForAssetPool(providerOpts),
                  })
                  .eq('id', rowId)
                  .eq('status', 'pending')
                console.log(`[ai-videos] real-person block on ${rowId}; BytePlus asset room full, queued`)
                return
              }
            } catch (recoverErr) {
              console.error('[ai-videos] virtual portrait retry failed:', recoverErr)
            }
          }
          await reportBrokenVideoAccount(client, errDetail)
          // Parse BytePlus error codes into user-friendly messages
          let errMsg = `Failed to submit: ${errDetail}`.slice(0, 200)
          if (errDetail.includes('InvalidParameter') && errDetail.includes('pixel count')) {
            errMsg = 'Video resolution not supported. Reference videos must be 480p–720p (640×640 to ~834×1112 pixels).'
          } else if (errDetail.includes('InputImageSensitiveContentDetected') || errDetail.includes('PrivacyInformation')) {
            // The virtual portrait retry above already ran, so this is BytePlus's own refusal (ENG-1331).
            errMsg = 'Seedance: real person detected. The request failed because the input image may contain real person.'
          } else if (errDetail.includes('resource download failed')) {
            errMsg = 'Failed to download reference file. The URL may have expired — please re-upload and try again.'
          }
          await client
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: errMsg })
            .eq('id', rowId)
          await refundVideoCredits(client, rowId, publisherId, perVideoCost, errMsg)
        }
      })
    )
  } else if (provider === 'kling') {
    if (shouldQueue) {
      console.log(`[ai-videos] Provider queue active (kling ${providerActiveCount}/${providerCap}), queuing ${rowIds.length} job(s)`)
      return NextResponse.json({ ids: rowIds, status: 'pending' }, { status: 202 })
    }

    const useFal = providerOpts.transport === 'fal'
    // Callback URLs are built here, at submit time — never persisted (see providerOpts above).
    let klingCallbackUrl: string | undefined
    const klingSecret = process.env.KLING_WEBHOOK_SECRET
    if (klingSecret) {
      const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
        || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
      if (siteUrl) {
        klingCallbackUrl = `${siteUrl}/api/webhook/kling-video?token=${klingSecret}`
      }
    }
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
      || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
    const falCallbackUrl = siteUrl ? `${siteUrl}/api/webhook/fal-kling-video` : undefined

    await Promise.allSettled(
      rowIds.map(async (rowId) => {
        try {
          const klingOptions = klingSubmitOptionsFromStored(providerOpts, { callbackUrl: klingCallbackUrl, externalTaskId: rowId })
          const taskId = useFal
            ? await submitFalKlingJob({
                endpointId: providerOpts.falEndpointId as import('@/lib/ai/fal-kling-video-provider').FalKlingEndpointId,
                prompt: prompt.trim(),
                options: klingOptions,
                negativePrompt: negativePromptStr,
                webhookUrl: falCallbackUrlForRow(falCallbackUrl, rowId),
              })
            : await submitKlingJob(modelConfig.modelId as KlingModelId, prompt.trim(), klingOptions, negativePromptStr)
          await client
            .from('ai_video_generations')
            .update({ status: 'processing', external_task_id: taskId, processing_started_at: new Date().toISOString() })
            .eq('id', rowId)
        } catch (err) {
          console.error('[ai-videos] Kling submission error for row', rowId, ':', err)
          const message = err instanceof Error ? err.message : 'Unknown error'
          if (err instanceof FalKlingApiError && err.failureClass === 'indeterminate') {
            // fal may have the job: keep the charge, never resend, let the settle step decide (ENG-1335).
            await markSubmitIndeterminate(client, rowId, { provider: 'fal', accountIndex: null, reason: message })
            return
          }
          const failureClass = err instanceof FalKlingApiError ? err.failureClass : classifyKlingFailure({
            message,
            serviceCode: (err as { serviceCode?: number })?.serviceCode,
            httpStatus: (err as { httpStatus?: number })?.httpStatus,
          })

          if (err instanceof FalKlingApiError && err.httpStatus === 402) {
            await reportProviderQuotaExhausted(client, 'fal', message)
          }

          await reportBrokenVideoAccount(client, message)

          if (failureClass === 'retryable') {
            // Transient (rate limit / concurrency / 5xx): leave the row pending with the
            // charge held — the drain resubmits when a slot frees. Never a user refusal (R9).
            console.warn('[ai-videos] Kling transient submit failure, leaving row queued:', rowId)
            return
          }

          const errMsg = failureClass === 'moderation'
            ? contentBlockedMessage(model, message)
            : `Failed to submit: ${message}`.slice(0, 200)
          await client
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: errMsg })
            .eq('id', rowId)
          await refundVideoCredits(client, rowId, publisherId, perVideoCost, errMsg)
        }
      })
    )
  } else if (provider === 'minimax') {
    if (shouldQueue) {
      console.log(`[ai-videos] Provider queue active (fal ${providerActiveCount}/${providerCap}), queuing ${rowIds.length} job(s)`)
      return NextResponse.json({ ids: rowIds, status: 'pending' }, { status: 202 })
    }

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL
      || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '')
    const falCallbackUrl = siteUrl ? `${siteUrl}/api/webhook/fal-kling-video` : undefined
    const h3Options = minimaxH3OptionsFromStored(providerOpts)

    await Promise.allSettled(
      rowIds.map(async (rowId) => {
        try {
          const taskId = await submitFalMinimaxH3Job({
            endpointId: resolveMinimaxH3Endpoint(model, h3Options.references),
            prompt: prompt.trim(),
            options: h3Options,
            negativePrompt: negativePromptStr,
            webhookUrl: falCallbackUrlForRow(falCallbackUrl, rowId),
          })
          await client
            .from('ai_video_generations')
            .update({ status: 'processing', external_task_id: taskId, processing_started_at: new Date().toISOString() })
            .eq('id', rowId)
        } catch (err) {
          console.error('[ai-videos] MiniMax submission error for row', rowId, ':', err)
          const message = err instanceof Error ? err.message : 'Unknown error'
          const failureClass = err instanceof FalKlingApiError ? err.failureClass : 'config'
          if (failureClass === 'indeterminate') {
            // The POST may have reached fal. Keep the charge held and flag the row for
            // reconciliation: never retry (duplicate render) and never refund (free render).
            await markSubmitIndeterminate(client, rowId, { provider: 'fal', accountIndex: null, reason: message })
            return
          }
          if (err instanceof FalKlingApiError && err.httpStatus === 402) {
            await reportProviderQuotaExhausted(client, 'fal', message)
          }
          if (failureClass === 'retryable') {
            console.warn('[ai-videos] MiniMax transient submit failure, leaving row queued:', rowId)
            return
          }
          const errMsg = failureClass === 'moderation'
            ? contentBlockedMessage(model, message)
            : `Failed to submit: ${message}`.slice(0, 200)
          await client
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: errMsg })
            .eq('id', rowId)
          await refundVideoCredits(client, rowId, publisherId, perVideoCost, errMsg)
        }
      })
    )
  } else if (provider === 'google') {
    // Gemini Omni Flash is SYNCHRONOUS — generate + reupload to Supabase, then mark
    // completed HERE (no webhook/poll leg). The key-bearing Google URL never touches
    // the DB or client; reupload_status:'completed' tells the reupload cron to skip it.
    // Omni has no negative-prompt API field — fold the user's negatives INTO the prompt as an
    // inline `Avoid:` line via the shared kit helper (one source of truth for the convention).
    const geminiPrompt = foldNegativeIntoPrompt(prompt, negativePromptStr)
    // Optional attach (validated above): starting frame → image_to_video, refs →
    // reference_to_video, editVideoUrl → edit (video-to-video via Files API).
    const geminiFirstFrame = (typeof safeOptions.firstFrameUrl === 'string' && safeOptions.firstFrameUrl) || undefined
    const geminiEditVideo = (typeof safeOptions.editVideoUrl === 'string' && safeOptions.editVideoUrl) || undefined
    const geminiReferenceUrls = Array.isArray(safeOptions.referenceUrls)
      ? (safeOptions.referenceUrls as unknown[]).filter((u): u is string => typeof u === 'string')
      : []
    await Promise.allSettled(
      rowIds.map(async (rowId) => {
        try {
          const result = await generateGeminiVideo(geminiPrompt, {
            ratio: (providerOpts as { ratio: string }).ratio,
            publisherId: publisherId,
            rowId,
            serviceClient: client,
            firstFrameUrl: geminiFirstFrame,
            referenceUrls: geminiReferenceUrls,
            editVideoUrl: geminiEditVideo,
          })
          // Fair billing (secure): the 10-credit cap was charged upfront (client duration never
          // trusted). reconcileGeminiCredit computes the refund down to the ACTUAL produced length
          // (server-observed usage tokens) — undefined-safe, and refund can never exceed the cap.
          const { creditCost: reconciledCost, refund } = reconcileGeminiCredit(
            perVideoCost,
            result.outputSeconds,
            (sec) => calculateVideoCreditCost(model, sec, resolution),
          )
          // Persist completion FIRST, guarded by a status CAS. A google row stays 'pending' for its
          // whole synchronous lifetime, so a concurrent user-cancel (which flips it to 'cancelled' +
          // full-refunds) makes this claim 0 rows — we must NOT resurrect it (a free, already-refunded
          // video). Record the FULL cap here; the reconcile refund below lowers it only if it applies.
          const { data: claimed, error: completeErr } = await client
            .from('ai_video_generations')
            .update({
              status: 'completed',
              video_url: result.videoUrl,
              provider_video_url: result.videoUrl,
              storage_path: result.storagePath,
              storage_provider: result.storageProvider,
              ...(result.durationSec ? { duration_sec: result.durationSec } : {}),
              reupload_status: 'completed',
              credit_cost: perVideoCost,
              completed_at: new Date().toISOString(),
              completed_via: 'sync',
            })
            .eq('id', rowId)
            .eq('status', 'pending')
            .select('id')
            .maybeSingle()
          if (completeErr) {
            // DB write failed after a successful generate+reupload — leave the row 'pending' for the
            // stale-recovery cron to fail+refund; don't refund here (keep a single refund path).
            console.error('[ai-videos] Gemini completion write failed for row', rowId, ':', completeErr)
            return
          }
          if (!claimed) {
            // Row was cancelled/deleted mid-generation (already refunded). Don't resurrect it;
            // best-effort delete the now-orphaned reuploaded object.
            await deleteVideoFromStorage(result.storagePath, result.storageProvider, client)
              .catch(err => console.error('[ai-videos] Gemini orphan cleanup failed for row', rowId, ':', err))
            return
          }
          recordVideoGenerationCost(client, rowId, { outputSeconds: result.outputSeconds })
          // Row claimed + completed. NOW reconcile-refund down to the real output length, and lower
          // the recorded credit_cost only when the refund actually applied — a failed refund must
          // leave credit_cost at the cap the wallet still holds (never a silent over-charge).
          if (refund > 0) {
            const applied = await refundVideoCredits(client, rowId, publisherId, refund, `reconciled to ${reconciledCost}-cent output`)
            if (applied) {
              const { error: costErr } = await client
                .from('ai_video_generations')
                .update({ credit_cost: reconciledCost })
                .eq('id', rowId)
              if (costErr) console.error('[ai-videos] Gemini credit_cost reconcile write failed for row', rowId, ':', costErr)
            }
          }
        } catch (err) {
          console.error('[ai-videos] Gemini submission error for row', rowId, ':', err)
          const errMsg = `Failed to generate: ${err instanceof Error ? err.message : 'Unknown error'}`.slice(0, 200)
          if (isIndeterminateSubmitError(err)) {
            // Google may have made and billed it: no refund; ops decide (ENG-1335). Same CAS as below.
            await markSubmitIndeterminate(client, rowId, { provider: 'google', accountIndex: null, reason: errMsg, fromStatuses: ['pending'] })
            return
          }
          // Same CAS guard: a mid-flight cancel (row → 'cancelled') must not be clobbered to 'failed'.
          const { error: failErr } = await client
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: errMsg })
            .eq('id', rowId)
            .eq('status', 'pending')
          if (failErr) console.error('[ai-videos] Gemini failure write failed for row', rowId, ':', failErr)
          // Idempotent per row (refund_credits one-shot), so a no-op if a concurrent cancel already refunded.
          await refundVideoCredits(client, rowId, publisherId, perVideoCost, errMsg)
        }
      })
    )
  } else {
    // DashScope: submit directly (no multi-account rotation yet)
    await Promise.allSettled(
      rowIds.map(async (rowId) => {
        // Claim the row before sending it, as the drain does: the queue cron reads `pending`
        // rows too, and without this claim both could submit the same row (ENG-1533). The stamp
        // also gives the stale sweeps this attempt's start.
        const { data: claimed } = await client
          .from('ai_video_generations')
          .update({ status: 'processing', processing_started_at: new Date().toISOString() })
          .eq('id', rowId)
          .eq('status', 'pending')
          .select('id')
          .maybeSingle()
        if (!claimed) return
        try {
          const wanInput = buildWanInput(
            model as WanModel,
            prompt.trim(),
            negativePromptStr,
            providerOpts as Record<string, unknown>
          )
          const wanOpts = buildWanOptions(providerOpts as Record<string, unknown>)
          const taskId = await submitWanJob(model as WanModel, wanInput, wanOpts)
          // The claim above already moved the row to processing. Matching `pending` here
          // would miss, then cancel the task we just created (ENG-1619 + ENG-1533).
          const stored = await storeWanTaskUnlessCancelled(client, rowId, taskId, 'processing')
          if (stored === 'missed') return
        } catch (err) {
          console.error('[ai-videos] DashScope submission error for row', rowId, ':', err)
          const errDetail = err instanceof Error ? err.message : 'Unknown error'
          // Parse DashScope error code for user-friendly message
          let userMsg = `Failed to submit: ${errDetail}`.slice(0, 200)
          const codeMatch = errDetail.match(/DashScope submit failed: \d+ ([A-Za-z0-9._-]+)/)
          if (codeMatch) {
            userMsg = getDashScopeUserMessage(codeMatch[1])
          }
          // The row was claimed to processing before the send. A `pending` filter would
          // match nothing, so a real DashScope refusal would keep the charge (ENG-1533).
          const { data: failed } = await client
            .from('ai_video_generations')
            .update({ status: 'failed', error_message: userMsg })
            .eq('id', rowId)
            .eq('status', 'processing')
            .is('external_task_id', null)
            .select('id')
            .maybeSingle()
          if (failed) await refundVideoCredits(client, rowId, publisherId, perVideoCost, userMsg)
        }
      })
    )
  }

  return NextResponse.json({ ids: rowIds, status: 'processing' }, { status: 202 })
  } catch (err: unknown) {
    console.error('[ai-videos] Unhandled POST error:', err instanceof Error ? err.stack : err)
    const client = serviceClient
    if (client && openClaim.requestId) {
      const amount = claimAmount
      const requestId = openClaim.requestId
      try { // rpc-trycatch-ok: releaseUnwrittenMediaClaim checks the refund's { error }; the try guards a throw
        await releaseUnwrittenMediaClaim(client, {
          publisherId,
          claim: openClaim,
          refund: async () => client.rpc('refund_credits', {
            p_publisher_id: publisherId,
            p_amount: amount,
            p_description: `AI Video refund — submit stopped before the video was saved — ${amount} cents of usage`,
            p_media_request_id: requestId,
          }),
          onRefundProblem: (problem) => reportRefundFailure(client, {
            dedupeKey: requestId,
            message: `AI Video refund of ${amount} cents after a thrown submit FAILED`,
            context: {
              rpc: 'refund_credits',
              publisherId,
              amount,
              error: problem instanceof Error ? problem.message : String(problem),
            },
          }),
        })
      } catch (releaseErr) {
        console.error('[ai-videos] claim release failed:', releaseErr)
      }
    }
    // ENG-2502 — only unexpected throws land here (database, vendor and config text); every refusal
    // written for the person is answered where it happens. The error is logged above.
    return NextResponse.json({ error: 'This video could not start. Please try again.' }, { status: 500 })
  } finally {
    if (releaseFaceClaim) {
      try {
        await releaseFaceClaim()
      } catch (releaseErr) {
        console.error('[ai-videos] face claim release failed:', releaseErr)
      }
    }
  }
}
