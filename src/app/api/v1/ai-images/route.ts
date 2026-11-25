/**
 * AI Image Generation API
 * POST: Generate 1-4 images via BytePlus Seedream, GPT Image 2, or direct Gemini Nano Banana models
 * GET:  Fetch user's image history
 */

// 300s is the whole request: references download → generate → upload → DB write → refund path.
// Both slow models are capped at ONE image per request (`maxBatchFor`) precisely so this ceiling
// holds — GPT Image 2 aborts at 270s (openrouter.ts) and Gemini at 240s (below), each leaving
// headroom for the rest. A batch of these would not fit, and overrunning strands rows in
// `processing` with the usage kept until the stranded-task reaper refunds it.
export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { INSUFFICIENT_CREDITS_ERROR } from '@/lib/api/v1/publisher-media-start-schemas'
import {
  MAX_PROMPT_LENGTH,
  MAX_NEGATIVE_PROMPT_LENGTH,
  MAX_BATCH_SIZE,
  imageCreditsPerImage,
  maxBatchFor,
  MAX_REFERENCE_IMAGE_SIZE,
  STORAGE_BUCKET,
  VALID_MODELS,
  VALID_GPT_QUALITIES,
  VALID_GPT_SIZES,
  SEEDREAM_MODEL,
  SEEDREAM_PRO_MODEL,
  SEEDREAM_5_5_MODEL,
  maxReferenceImagesFor,
  overCapMessage,
  NANO_BANANA_FLASH_MODEL,
  NANO_BANANA_PRO_MODEL,
  isGptImageModelId,
  persistImageModel,
  RETIRED_IMAGE_MODELS,
  resolveImageModelChoice,
  isImageModelId,
  type RetiredImageModelId,
} from '@/lib/ai/ai-image-models'
import type { GptImage2Quality, GptImage2Size, ImageModelId } from '@/lib/ai/ai-image-models'
import { isSeedreamConfigured, generateSingleImage, downloadAndReupload } from '@/lib/ai/seedream'
import { generateGptImage } from '@/lib/ai/gpt-image'
import { callGeminiImageGen } from '@/lib/ai/gemini-image'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { IMAGE_SIGNED_TTL_SECONDS, studioDurablePointer, studioSignedResponseUrl, studioUrlForVendorFetch, withStudioImagePlayback } from '@/lib/storage/studio-signed-playback'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { refundImageCredits } from '@/lib/credits/refund-image-credits'
import { mergeAiImageMetadata, type AiImageMetadataRow } from '@/lib/ai/ai-image-metadata'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'
import {
  autoImageInputFingerprint,
  eligibleAutoImageModels,
  normalizeAutoImageSubmission,
  type AutoImageInputs,
  type ImageModelAvailability,
} from '@/lib/ai/ai-image-auto-plan'
import { isOwnStudioImageReferenceUrl } from '@/lib/ai/upload-url-guard'
import { previewPngBuffer } from '@/lib/ops/preview-media-fixtures'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'
import { formatUsageDollars, isExactCostImageModel } from '@/lib/usage/prices'
import { measureAiCost } from '@/lib/usage/cost-scope'

/** ENG-1609 — `ai_call_usage.tag` on a Dashboard image generation. */
const AI_IMAGE_USAGE_TAG = 'dashboard.ai-image'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import {
  ALREADY_STARTING_CODE,
  INVALID_IDEMPOTENCY_KEY_MESSAGE,
  claimMediaGenerationRequest,
  coordinateMediaRequestClaim,
  lookupMediaIdempotency,
  parseIdempotencyKey,
  releaseMediaRequestClaim,
  releaseUnwrittenMediaClaim,
  type OpenMediaClaim,
} from '@/lib/ai/media-request-claim'
import { replayImageSubmit } from '@/lib/ai/ai-image-replay'

const AutoImagePlanSchema = z.object({
  version: z.literal(1),
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  // ENG-1138 — a plan approved before a model was retired still parses, so it can be called stale below.
  model: z.enum([...VALID_MODELS, ...Object.keys(RETIRED_IMAGE_MODELS) as RetiredImageModelId[]]),
  aspectRatio: z.string(),
  quality: z.string(),
  size: z.string(),
  imageCount: z.number().int().min(1).max(MAX_BATCH_SIZE),
  reasonCode: z.enum([
    'general_quality',
    'batch_generation',
    'reference_editing',
    'prompt_fidelity',
    'text_rendering',
    'fast_single_image',
    'automatic_fallback',
  ]),
  reason: z.string(),
  warnings: z.array(z.string()),
  estimatedCredits: z.number().int().nonnegative(),
  source: z.enum(['ai', 'deterministic']),
  intent: z.enum([
    'new_image',
    'reference_edit',
    'precise_composition',
    'text_layout',
    'product_brand',
    'character_consistency',
    'fast_draft',
  ]).optional(),
}).strict()

const aiImageRequestSchema = z.object({
  autoPlan: AutoImagePlanSchema.optional(),
}).passthrough()

function configuredAutoImageModels(): ImageModelAvailability {
  if (previewVendorsMustMock()) {
    return Object.fromEntries(VALID_MODELS.map((model) => [model, true])) as ImageModelAvailability
  }
  const seedream = isSeedreamConfigured()
  const gemini = Boolean(process.env.GEMINI_API_KEY)
  return {
    seedream,
    'seedream-pro': seedream,
    'seedream-5-5': seedream,
    'gpt-image-2.5-flare': Boolean(process.env.OPENROUTER_API_KEY),
    'gpt-image-2.5-sunburst': Boolean(process.env.OPENROUTER_API_KEY),
    'nano-banana-flash': gemini,
    'nano-banana-pro': gemini,
  }
}

function logAutoGenerationRejection(outcome: 'validation_rejected' | 'stale_plan_rejected') {
  console.info('[ai-image-auto-generation]', {
    outcome,
    source: null,
    selectedModel: null,
  })
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  
  // ENG-885: Consumer media generation forbids external users only (staff + regular creators allowed)
  {
    const capabilityDenial = await forbidIfLimited(await createServiceClient(), user.id, 'own_account')
    if (capabilityDenial) return capabilityDenial
  }
  
  return runPublisherImagePost(request, user.id)
}

/** Shared by the cookie route and Bearer `/api/v1`. `publisherId` is the human who is charged. */
export async function runPublisherImagePost(request: NextRequest, publisherId: string): Promise<NextResponse> {
  // Visible to the handler-wide catch: a throw after the claim and before picture rows must
  // refund a charge that landed and clear the key. MCP start_image uses this function.
  const openClaim: OpenMediaClaim = { requestId: '', charged: false, rowsWritten: false, deducting: false }
  let claimAmount = 0
  let serviceClient: Awaited<ReturnType<typeof createServiceClient>> | null = null
  try { // rpc-trycatch-ok: handler-wide error boundary; the deduct_credits inside checks { error }

    const body = await request.json()
    const parsedRequest = aiImageRequestSchema.safeParse(body)
    if (!parsedRequest.success) {
      logAutoGenerationRejection('validation_rejected')
      return NextResponse.json({ error: 'Invalid image configuration' }, { status: 400 })
    }

    let {
      prompt,
      size = '2K',
      count = 1,
      negative_prompt,
      reference_image_url,
      reference_image_urls,
      watermark = false,
      model = 'seedream',
      quality = 'medium',
      gpt_size = '1:1',
      client_source,
    } = body
    // ENG-1138 — a retired id (an old client, a saved node, a remix of an old image) runs on its replacement.
    if (typeof model === 'string') model = resolveImageModelChoice(model)

    // Provenance for library filters (e.g. Power Studio). Free string column — not autoPlan.source.
    const generationSource =
      client_source === 'power-studio' ? 'power-studio' : null

    const autoPlan = parsedRequest.data.autoPlan

    // Normalize reference images: accept both single URL and array. Auto fingerprints this exact,
    // ordered list before any model-specific cap can alter it.
    const rawRefUrls: string[] = Array.isArray(reference_image_urls)
      ? reference_image_urls
      : reference_image_url
        ? [reference_image_url]
        : []

    if (autoPlan) {
      if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
        logAutoGenerationRejection('validation_rejected')
        return NextResponse.json({ error: 'A prompt is required' }, { status: 400 })
      }
      if (prompt.length > MAX_PROMPT_LENGTH) {
        logAutoGenerationRejection('validation_rejected')
        return NextResponse.json({ error: `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
      }
      if (!Number.isInteger(count) || count < 1 || count > MAX_BATCH_SIZE || !rawRefUrls.every(url => typeof url === 'string')) {
        logAutoGenerationRejection('validation_rejected')
        return NextResponse.json({ error: 'Invalid image configuration' }, { status: 400 })
      }

      const autoInputs: AutoImageInputs = {
        prompt: prompt.trim(),
        referenceImages: rawRefUrls,
        imageCount: count,
      }
      if (autoImageInputFingerprint(autoInputs) !== autoPlan.inputFingerprint || !isImageModelId(autoPlan.model)) {
        logAutoGenerationRejection('stale_plan_rejected')
        return NextResponse.json(
          { error: 'Image configuration is stale. Configure again.' },
          { status: 409 },
        )
      }

      let normalizedAutoPlan: ReturnType<typeof normalizeAutoImageSubmission>
      try {
        normalizedAutoPlan = normalizeAutoImageSubmission(autoPlan)
      } catch {
        logAutoGenerationRejection('validation_rejected')
        return NextResponse.json({ error: 'Invalid approved image configuration.' }, { status: 400 })
      }

      const exactSettings = autoPlan.model === normalizedAutoPlan.model
        && autoPlan.aspectRatio === normalizedAutoPlan.aspectRatio
        && autoPlan.quality === normalizedAutoPlan.quality
        && autoPlan.size === normalizedAutoPlan.size
        && autoPlan.imageCount === normalizedAutoPlan.imageCount
        && autoPlan.imageCount === count
        && autoPlan.estimatedCredits === count * imageCreditsPerImage(
          normalizedAutoPlan.model,
          isGptImageModelId(normalizedAutoPlan.model) ? normalizedAutoPlan.quality : null,
        )
      if (!exactSettings) {
        logAutoGenerationRejection('validation_rejected')
        return NextResponse.json({ error: 'Invalid approved image configuration.' }, { status: 400 })
      }

      let eligibleModels: ImageModelId[]
      try {
        eligibleModels = eligibleAutoImageModels(autoInputs, configuredAutoImageModels())
          .map(candidate => candidate.model)
      } catch {
        logAutoGenerationRejection('validation_rejected')
        return NextResponse.json({ error: 'Invalid approved image configuration.' }, { status: 400 })
      }
      if (!eligibleModels.includes(normalizedAutoPlan.model)) {
        logAutoGenerationRejection('validation_rejected')
        return NextResponse.json(
          { error: 'Approved image configuration is no longer available.' },
          { status: 400 },
        )
      }

      model = normalizedAutoPlan.model
      size = normalizedAutoPlan.size
      count = normalizedAutoPlan.imageCount
      quality = normalizedAutoPlan.quality
      gpt_size = normalizedAutoPlan.aspectRatio
      negative_prompt = undefined
      watermark = false
    }

    // ── Validate model param FIRST (closed enum, before any usage is taken) ──
    if (!(VALID_MODELS as readonly string[]).includes(model)) {
      return NextResponse.json({ error: 'Invalid model' }, { status: 400 })
    }

    const isGpt = isGptImageModelId(model)
    const isGemini = model === 'nano-banana-pro' || model === 'nano-banana-flash'
    const usesAspectRatio = isGpt || isGemini

    // GPT quality is unique; GPT and Gemini share the studio's aspect-ratio vocabulary.
    if (isGpt) {
      if (!(VALID_GPT_QUALITIES as readonly string[]).includes(quality)) {
        return NextResponse.json({ error: 'Invalid quality' }, { status: 400 })
      }
    }
    if (usesAspectRatio) {
      if (!(VALID_GPT_SIZES as readonly string[]).includes(gpt_size)) {
        return NextResponse.json({ error: 'Invalid size' }, { status: 400 })
      }
    }

    const isPro = model === 'seedream-pro'
    // ENG-2140 — Seedream 5.5 shares Pro's request shape and 10-reference cap.
    const isSeedream55 = model === 'seedream-5-5'
    const seedreamModel = isSeedream55 ? SEEDREAM_5_5_MODEL : isPro ? SEEDREAM_PRO_MODEL : SEEDREAM_MODEL
    const effectiveSize = usesAspectRatio ? gpt_size : size

    // Seedream only accepts '2K' — reject aspect ratio values intended for GPT Image 2
    if (!usesAspectRatio && effectiveSize !== '2K') {
      return NextResponse.json({ error: 'Invalid size for model' }, { status: 400 })
    }

    // Check provider is configured
    const previewMock = previewVendorsMustMock()
    if (!previewMock && isGemini && !process.env.GEMINI_API_KEY) {
      return NextResponse.json({ error: 'Gemini image generation not configured' }, { status: 503 })
    }
    if (!previewMock && !usesAspectRatio && !isSeedreamConfigured()) {
      return NextResponse.json({ error: 'Image generation not configured' }, { status: 503 })
    }

    const maxRefs = maxReferenceImagesFor(model as ImageModelId)

    // Pro hard-errors above its cap upstream, so over-cap blocks here (400) rather than
    // silently trimming; GPT keeps its existing silent slice (surgical — UI blocks both).
    if ((isPro || isSeedream55) && rawRefUrls.length > maxRefs) {
      return NextResponse.json({
        error: overCapMessage(model as ImageModelId, rawRefUrls.length),
      }, { status: 400 })
    }
    const refUrls: string[] = rawRefUrls.slice(0, maxRefs)

    // Keep the legacy Manual validation order unchanged. Auto validated the same fields before
    // checking its fingerprint and server-side eligibility above.
    if (!autoPlan) {
      if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
        return NextResponse.json({ error: 'A prompt is required' }, { status: 400 })
      }
      if (prompt.length > MAX_PROMPT_LENGTH) {
        return NextResponse.json({ error: `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
      }
    }

    // Validate count — see `maxBatchFor`: GPT Image 2 and Nano Banana models are 1 per request
    const maxBatch = maxBatchFor(model as ImageModelId)
    const batchCount = Math.min(Math.max(Math.floor(count), 1), maxBatch)

    // Validate negative prompt
    if (negative_prompt && negative_prompt.length > MAX_NEGATIVE_PROMPT_LENGTH) {
      return NextResponse.json({ error: `Negative prompt must be ${MAX_NEGATIVE_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
    }

    // Validate reference image URLs (SSRF guard + cross-user scoping) — applies to both providers
    for (const refUrl of refUrls) {
      if (typeof refUrl !== 'string' || !isOwnStudioImageReferenceUrl(refUrl, publisherId)) {
        if (autoPlan) logAutoGenerationRejection('validation_rejected')
        return NextResponse.json({ error: 'All reference images must be from your own storage' }, { status: 400 })
      }
    }

    const idempotencyKey = parseIdempotencyKey(body.idempotencyKey)
    if (idempotencyKey === 'invalid') {
      return NextResponse.json({ error: INVALID_IDEMPOTENCY_KEY_MESSAGE }, { status: 400 })
    }

    // Service role, filtered by the charged publisher. Bearer calls have no cookie session.
    const client = await createServiceClient()
    serviceClient = client
    const MAX_USER_CONCURRENT = parseInt(process.env.MAX_USER_CONCURRENT_IMAGES || '4')

    // ENG-1142: take usage (US cents) before generation, atomically. Fixed-price models are charged
    // their price. GPT images (Flare) HOLD a ceiling here and each settles down to its exact
    // OpenRouter cost × 2.25 once it succeeds (`settleExactCost`, dedupe = the row id).
    const creditsPerImage = imageCreditsPerImage(model, isGpt ? quality : null)
    const creditCost = batchCount * creditsPerImage
    const settlesExactCost = isExactCostImageModel(model)
    const imageModel = isGpt
      ? persistImageModel(model)
      : isGemini
        ? model === 'nano-banana-flash' ? NANO_BANANA_FLASH_MODEL : NANO_BANANA_PRO_MODEL
        : seedreamModel
    // ENG-1781 — the cap and the idempotency key are claimed atomically in the database before
    // any usage is taken. A retry with the same key gets the first request's pictures, uncharged.
    const claimed = await coordinateMediaRequestClaim({
      key: idempotencyKey,
      lookup: () => lookupMediaIdempotency(client, 'image', publisherId, idempotencyKey ?? ''),
      claim: () => claimMediaGenerationRequest(client, {
        publisherId,
        kind: 'image',
        prompt: prompt.trim(),
        negativePrompt: negative_prompt?.trim() || null,
        idempotencyKey,
        slots: batchCount,
        maxActive: MAX_USER_CONCURRENT,
        settings: {
          model: imageModel,
          size: effectiveSize,
          quality: isGpt ? quality : null,
          imageCount: batchCount,
        },
      }),
    })
    if (claimed.kind === 'replay') {
      const images = await replayImageSubmit(client, publisherId, claimed.ids)
      if (!images) return NextResponse.json({ error: 'Failed to read image generation' }, { status: 500 })
      return NextResponse.json({ images, replayed: true })
    }
    if (claimed.kind === 'busy') {
      return NextResponse.json(
        { error: 'This image is already starting.', code: ALREADY_STARTING_CODE },
        { status: 409 },
      )
    }
    if (claimed.kind === 'active_cap') {
      return NextResponse.json({
        error: `You already have ${claimed.active} images being generated. Please wait for them to finish before submitting more.`,
      }, { status: 429 })
    }
    if (claimed.kind !== 'inserted') {
      return NextResponse.json({ error: 'Failed to prepare image generation' }, { status: 500 })
    }
    const mediaRequest = claimed.row
    openClaim.requestId = mediaRequest.id
    claimAmount = creditCost

    openClaim.deducting = true
    const { error: deductError } = await client.rpc('deduct_credits', {
      p_publisher_id: publisherId,
      p_amount: creditCost,
      p_description: `AI Image generation: ${batchCount} image(s)`,
      p_related_id: null,
      p_media_request_id: mediaRequest.id,
    })
    openClaim.deducting = false

    if (deductError) {
      console.error('[AI Images] Credit deduction failed:', deductError)
      await releaseMediaRequestClaim(client, publisherId, mediaRequest.id)
      openClaim.requestId = ''
      // ENG-2251: only a real shortfall is a 402 ("See plans"); any other charge failure is a 500.
      if (!deductError.message?.includes(INSUFFICIENT_CREDITS_ERROR)) {
        return NextResponse.json({ error: 'Could not charge this image. Please try again.' }, { status: 500 })
      }
      return NextResponse.json(
        { error: `Not enough usage left. ${batchCount} image(s) need ${formatUsageDollars(creditCost)}.` },
        { status: 402 }
      )
    }
    openClaim.charged = true

    // Insert pending rows
    const pendingRows = Array.from({ length: batchCount }, () => ({
      publisher_id: publisherId,
      prompt: prompt.trim(),
      negative_prompt: negative_prompt?.trim() || null,
      size: effectiveSize,
      model: imageModel,
      quality: isGpt ? quality : null,
      status: 'pending' as const,
      reference_image_url: refUrls.length > 0 ? JSON.stringify(refUrls.map(studioDurablePointer)) : null,
      media_request_id: mediaRequest.id,
      source: generationSource,
    }))

    const { data: insertedRows, error: insertError } = await client
      .from('ai_image_generations')
      .insert(pendingRows)
      .select()

    if (insertError || !insertedRows) {
      console.error('[AI Images] Insert error:', insertError?.code, insertError?.message)
      // Give the usage back since we couldn't create the records
      try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
        const { error: refundError } = await client.rpc('refund_credits', {
          p_publisher_id: publisherId,
          p_amount: creditCost,
          p_description: `AI Image refund: failed to create records`,
          p_related_id: null,
          p_video_gen_id: null,
          p_media_request_id: mediaRequest.id,
        })
        if (refundError) {
          console.error('[AI Images] Refund after insert failure failed:', refundError)
          await reportRefundFailure(client, {
            dedupeKey: crypto.randomUUID(), // no rows exist — each incident is its own alert
            message: `AI Images refund of ${creditCost} cents after insert failure FAILED`,
            context: { rpc: 'refund_credits', publisherId: publisherId, amount: creditCost, error: refundError.message },
          })
        }
      } catch (err) {
        console.error('[AI Images] Refund after insert failure threw:', err)
        await reportRefundFailure(client, {
          dedupeKey: crypto.randomUUID(),
          message: `AI Images refund of ${creditCost} cents after insert failure THREW`,
          context: { rpc: 'refund_credits', publisherId: publisherId, amount: creditCost, error: err instanceof Error ? err.message : String(err) },
        })
      }
      await releaseMediaRequestClaim(client, publisherId, mediaRequest.id)
      openClaim.requestId = ''
      return NextResponse.json({ error: 'Failed to create image records' }, { status: 500 })
    }
    openClaim.rowsWritten = true

    // Download and inline the references ONCE for the whole batch. Every row in a batch is the
    // same prompt against the same references, so doing this inside the per-row map re-fetched the
    // identical objects N times and held N copies of every base64 string live in one function.
    // Hoisting it also means a broken reference fails the batch before any provider call is paid for.
    let sharedRefBase64s: Array<{ base64: string; mimeType: string }> | undefined
    let referenceLoadError: string | undefined
    if (usesAspectRatio && refUrls.length > 0) {
      try {
        sharedRefBase64s = await Promise.all(
          refUrls.map(async (url) => {
            const res = await fetch(await studioUrlForVendorFetch(url), { redirect: 'error' })
            if (!res.ok) throw new Error(`Failed to download reference image: ${res.status}`)
            const buf = Buffer.from(await res.arrayBuffer())
            if (buf.byteLength > MAX_REFERENCE_IMAGE_SIZE) {
              throw new Error(`Reference image exceeds ${MAX_REFERENCE_IMAGE_SIZE} bytes`)
            }
            const ct = res.headers.get('content-type') || 'image/png'
            return { base64: buf.toString('base64'), mimeType: ct }
          })
        )
      } catch (err) {
        // Recorded, not thrown: every row still runs the per-row catch below, which marks it
        // `failed` and feeds the refund. Throwing here would leave the rows in `pending`.
        referenceLoadError = err instanceof Error ? err.message : 'Failed to load reference images'
      }
    }

    // Fire all API calls in parallel
    let failedCount = 0
    /**
     * ENG-1644 — a picture someone cancelled. The cancel only STOPS a picture (it returns no usage),
     * and the stranded-row sweep skips cancelled rows, so this request returns its usage, through the
     * per-picture refund (`refund_image_credits` flips `credits_refunded` once; never twice).
     */
    const cancelledPicture = async (id: string) => {
      // Only a row that READS cancelled: a write that matched no row may also be one that already
      // landed as `completed` (its reply lost) — a delivered picture is never refunded.
      const { data: current } = await client
        .from('ai_image_generations')
        .select('status')
        .eq('id', id)
        .maybeSingle()
      if ((current as { status?: string } | null)?.status === 'cancelled') {
        await refundImageCredits(client, id, publisherId, creditsPerImage, 'cancelled')
      }
      return { id, status: 'cancelled' as const }
    }
    const results = await Promise.allSettled(
      insertedRows.map(async (row) => {
        try {
          // Update to processing — ENG-1644: only a picture still pending. One cancelled before it
          // started is never made (a paid call nobody gets), and is refunded.
          const { data: started, error: startError } = await client
            .from('ai_image_generations')
            .update({ status: 'processing' })
            .eq('id', row.id)
            .eq('status', 'pending')
            .select('id')
            .maybeSingle()
          if (startError) throw new Error(`Could not start the picture: ${startError.message}`)
          if (!started) return await cancelledPicture(row.id)

          let permanentUrl: string
          let storagePath: string
          // Exact OpenRouter cost of this one image (GPT only); null = nothing to settle.
          let measured: { costUsd: number; complete: boolean } | null = null

          if (previewMock) {
            storagePath = `${publisherId}/${row.id}.png`
            permanentUrl = await uploadImageToStorage(
              previewPngBuffer(), 'image/png', storagePath, client, STORAGE_BUCKET,
            )
          } else if (usesAspectRatio) {
            // GPT/Gemini path: shared base64 references → generate → upload.
            if (referenceLoadError) throw new Error(referenceLoadError)

            let buffer: Buffer
            let contentType: string
            if (isGpt) {
              const generated = await measureAiCost(() => generateGptImage(
                prompt.trim(),
                model,
                quality as GptImage2Quality,
                gpt_size as GptImage2Size,
                sharedRefBase64s,
                { publisherId },
                AI_IMAGE_USAGE_TAG,
              ))
              ;({ buffer, contentType } = generated.value)
              // No metered call at all means the cost is unknown, not zero: keep the hold.
              measured = { costUsd: generated.costUsd, complete: generated.complete && generated.calls > 0 }
            } else {
              const { base64Data, mimeType } = await callGeminiImageGen(prompt.trim(), {
                model: model === 'nano-banana-flash' ? 'nano-banana-flash' : 'nano-banana-pro',
                aspectRatio: gpt_size,
                referenceImageBase64s: sharedRefBase64s,
                // Leaves ~60s of the 300s ceiling for the upload, DB write and refund path.
                timeoutMs: 240_000,
                maxRetries: 1,
                attribution: { publisherId },
              })
              buffer = Buffer.from(base64Data, 'base64')
              contentType = mimeType
            }

            const ext = contentType.includes('png') ? 'png' : 'jpg'
            storagePath = `${publisherId}/${row.id}.${ext}`
            permanentUrl = await uploadImageToStorage(
              buffer, contentType, storagePath, client, STORAGE_BUCKET,
            )
          } else {
            // Seedream path: CDN URL → download → reupload
            const { tempUrl } = await generateSingleImage(
              prompt.trim(),
              effectiveSize,
              watermark,
              negative_prompt?.trim(),
              refUrls.length > 0 ? refUrls : undefined,
              seedreamModel === SEEDREAM_MODEL ? undefined : seedreamModel,
              { tag: AI_IMAGE_USAGE_TAG, attribution: { publisherId } },
            )
            storagePath = `${publisherId}/${row.id}.png`
            permanentUrl = await downloadAndReupload(tempUrl, storagePath, client, STORAGE_BUCKET)
          }

          const { data: completedRow, error: completeError } = await client
            .from('ai_image_generations')
            .update({ status: 'completed', image_url: permanentUrl, storage_path: storagePath })
            .eq('id', row.id)
            .in('status', ['pending', 'processing'])
            .select('id')
            .maybeSingle()
          if (completeError) throw new Error(`Failed to save the picture: ${completeError.message}`)
          if (!completedRow) {
            // Cancelled while it was being made: not delivered, so its usage is returned.
            return await cancelledPicture(row.id)
          }

          // Never throws; a failed settle keeps the hold and raises a staff alert.
          if (settlesExactCost && measured) {
            await settleExactCost(client, {
              publisherId,
              dedupeKey: row.id,
              holdCents: creditsPerImage,
              costUsd: measured.costUsd,
              complete: measured.complete,
              description: 'AI Image: unused hold returned (exact cost)',
              mediaRequestId: mediaRequest.id,
            })
          }

          try {
            return {
              id: row.id,
              status: 'completed' as const,
              image_url: await studioSignedResponseUrl(
                client,
                STORAGE_BUCKET,
                storagePath,
                IMAGE_SIGNED_TTL_SECONDS,
              ),
            }
          } catch (signError) {
            console.error(`[AI Images] Sign-at-read failed for ${row.id}:`, signError)
            return { id: row.id, status: 'completed' as const, image_url: permanentUrl }
          }
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : 'Unknown error'
          console.error(`[AI Images] Generation failed for ${row.id}:`, errorMessage)

          const { data: failedRow, error: failedError } = await client
            .from('ai_image_generations')
            .update({ status: 'failed', error_message: errorMessage })
            .eq('id', row.id)
            .in('status', ['pending', 'processing'])
            .select('id')
            .maybeSingle()
          if (failedError) {
            console.error(`[AI Images] failed to mark ${row.id} failed:`, failedError.message)
            // ENG-1644 — an errored write is not a cancel. Read the row back: a write that landed
            // (only its reply was lost) is refunded with the batch below; a cancelled one through its
            // own refund; one still in flight (or unreadable) is left to the stranded-row sweep,
            // which refunds it once — counting it here as well would refund it twice.
            const { data: current } = await client
              .from('ai_image_generations')
              .select('status')
              .eq('id', row.id)
              .maybeSingle()
            const status = (current as { status?: string } | null)?.status
            if (status === 'cancelled') return await cancelledPicture(row.id)
            if (status !== 'failed') return { id: row.id, status: 'failed' as const, error_message: errorMessage }
          } else if (!failedRow) {
            return await cancelledPicture(row.id)
          }
          failedCount++
          return { id: row.id, status: 'failed' as const, error_message: errorMessage }
        }
      })
    )

    const imageResults = results.map((r) =>
      r.status === 'fulfilled' ? r.value : { id: 'unknown', status: 'failed' as const, error_message: 'Unexpected error' }
    )

    // Give back the full per-image usage for failed images
    if (failedCount > 0) {
      const failedCredits = failedCount * creditsPerImage
      try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
        const { error: refundError } = await client.rpc('refund_credits', {
          p_publisher_id: publisherId,
          p_amount: failedCredits,
          p_description: `AI Image refund: ${failedCount} image(s) failed`,
          p_related_id: null,
          p_video_gen_id: null,
          p_media_request_id: mediaRequest.id,
        })
        if (refundError) {
          console.error('[AI Images] Refund for failed images failed:', refundError)
          await reportRefundFailure(client, {
            dedupeKey: insertedRows[0].id, // the batch's first row id — stable per request
            message: `AI Images refund of ${failedCredits} cents for failed images FAILED`,
            context: { rpc: 'refund_credits', publisherId: publisherId, amount: failedCredits, error: refundError.message },
          })
        }
      } catch (err) {
        console.error('[AI Images] Refund for failed images threw:', err)
        await reportRefundFailure(client, {
          dedupeKey: insertedRows[0].id,
          message: `AI Images refund of ${failedCredits} cents for failed images THREW`,
          context: { rpc: 'refund_credits', publisherId: publisherId, amount: failedCredits, error: err instanceof Error ? err.message : String(err) },
        })
      }
    }

    if (autoPlan) {
      const successfulImages = imageResults.filter(image => image.status === 'completed').length
      if (successfulImages > 0) {
        console.info('[ai-image-auto-generation]', {
          outcome: 'completed',
          selectedModel: model as ImageModelId,
          successfulImages,
        })
      }
    }

    return NextResponse.json({
      images: imageResults,
    })
  } catch (error) {
    console.error('[AI Images] Error:', error)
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
            p_description: 'AI Image refund: submit stopped before pictures were saved',
            p_related_id: null,
            p_video_gen_id: null,
            p_media_request_id: requestId,
          }),
          onRefundProblem: (problem) => reportRefundFailure(client, {
            dedupeKey: requestId,
            message: `AI Images refund of ${amount} cents after a thrown submit FAILED`,
            context: {
              rpc: 'refund_credits',
              publisherId,
              amount,
              error: problem instanceof Error ? problem.message : String(problem),
            },
          }),
        })
      } catch (releaseErr) {
        console.error('[AI Images] claim release failed:', releaseErr)
      }
    }
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function GET(request: Request) {
  try {
    const studioOnly = new URL(request.url).searchParams.get('scope') === 'studio'
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const history = supabase
      .from('ai_image_generations')
      .select('*')
      .eq('publisher_id', user.id)
      .neq('status', 'failed')
      .is('deleted_at', null)
    const { data: images, error: imagesError } = await (studioOnly
      // Image Studio first paint is `source is null`. This keeps that window, including the 50-row cap.
      ? history.is('source', null)
      // Exclude Story Studio keyframes/references (own project view). Keep NULL
      // legacy rows AND any future non-story-studio source — IS DISTINCT FROM.
      : history.or('source.is.null,source.neq.story-studio'))
      .order('created_at', { ascending: false })
      .limit(50)

    if (imagesError) {
      console.error('[AI Images] Fetch error:', imagesError)
      return NextResponse.json({ error: 'Failed to fetch images' }, { status: 500 })
    }

    let imageRows = (images ?? []) as AiImageGeneration[]
    imageRows = await withStudioImagePlayback(await createServiceClient(), user, imageRows)
    const imageIds = imageRows.map(image => image.id)
    const { data: metadataRows, error: metadataError } = imageIds.length
      ? await (supabase.from('media_asset_metadata' as never) as any)
        .select('generation_id,display_name,is_favorite')
        .eq('publisher_id', user.id)
        .eq('media_type', 'image')
        .in('generation_id', imageIds)
      : { data: [], error: null }

    if (metadataError) {
      console.error('[AI Images] Metadata fetch error:', metadataError)
      return NextResponse.json({ error: 'Failed to fetch image metadata' }, { status: 500 })
    }

    return NextResponse.json({
      images: mergeAiImageMetadata(imageRows, (metadataRows ?? []) as AiImageMetadataRow[]),
    })
  } catch (error) {
    console.error('[AI Images] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
