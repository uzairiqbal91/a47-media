/**
 * AI Image Generation API
 * POST: Generate 1-4 images via BytePlus Seedream 5.0 or GPT Image 2 (OpenRouter)
 * GET:  Fetch user's image history
 */

export const maxDuration = 300 // GPT Image 2 via OpenRouter takes 60-130s per image

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import {
  MAX_PROMPT_LENGTH,
  MAX_NEGATIVE_PROMPT_LENGTH,
  IMAGE_CREDITS_PER_IMAGE,
  maxBatchFor,
  MAX_REFERENCE_IMAGE_SIZE,
  STORAGE_BUCKET,
  VALID_MODELS,
  VALID_GPT_QUALITIES,
  VALID_GPT_SIZES,
  SEEDREAM_MODEL,
  SEEDREAM_PRO_MODEL,
  maxReferenceImagesFor,
  overCapMessage,
} from '@/lib/ai/ai-image-models'
import type { GptImage2Quality, GptImage2Size, ImageModelId } from '@/lib/ai/ai-image-models'
import { isSeedreamConfigured, generateSingleImage, downloadAndReupload } from '@/lib/ai/seedream'
import { generateGptImage2 } from '@/lib/ai/gpt-image'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

/**
 * Validate that a reference image URL comes from THIS project's Supabase storage
 * AND is scoped to the authenticated user's own path. Prevents cross-user access
 * via the public bucket (mirror of the AI-videos `isValidFrameUrl` pattern).
 */
function isAllowedReferenceUrl(url: string, userId: string): boolean {
  try {
    const parsed = new URL(url)
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (!supabaseUrl) return false
    const expectedHost = new URL(supabaseUrl).hostname
    if (parsed.hostname !== expectedHost) return false
    // Path: /storage/v1/object/(public|sign)/<bucket>/<userId>/...
    const expectedPrefix = `/storage/v1/object/public/${STORAGE_BUCKET}/${userId}/`
    const expectedSignedPrefix = `/storage/v1/object/sign/${STORAGE_BUCKET}/${userId}/`
    return parsed.pathname.startsWith(expectedPrefix) || parsed.pathname.startsWith(expectedSignedPrefix)
  } catch {
    return false
  }
}

export async function POST(request: NextRequest) {
  try { // rpc-trycatch-ok: handler-wide error boundary; the deduct_credits inside checks { error }
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const {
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
    } = body

    // ── Validate model param FIRST (closed enum, before any credit deduction) ──
    if (!(VALID_MODELS as readonly string[]).includes(model)) {
      return NextResponse.json({ error: 'Invalid model' }, { status: 400 })
    }

    // GPT Image 2 specific validation
    if (model === 'gpt-image-2') {
      if (!(VALID_GPT_QUALITIES as readonly string[]).includes(quality)) {
        return NextResponse.json({ error: 'Invalid quality' }, { status: 400 })
      }
      if (!(VALID_GPT_SIZES as readonly string[]).includes(gpt_size)) {
        return NextResponse.json({ error: 'Invalid size' }, { status: 400 })
      }
    }

    const isGpt = model === 'gpt-image-2'
    const isPro = model === 'seedream-pro'
    const effectiveSize = isGpt ? gpt_size : size

    // Seedream only accepts '2K' — reject aspect ratio values intended for GPT Image 2
    if (!isGpt && effectiveSize !== '2K') {
      return NextResponse.json({ error: 'Invalid size for model' }, { status: 400 })
    }

    // Check provider is configured
    if (!isGpt && !isSeedreamConfigured()) {
      return NextResponse.json({ error: 'Image generation not configured' }, { status: 503 })
    }

    // Normalize reference images: accept both single URL and array
    const maxRefs = maxReferenceImagesFor(model as ImageModelId)
    const rawRefUrls: string[] = Array.isArray(reference_image_urls)
      ? reference_image_urls
      : reference_image_url
        ? [reference_image_url]
        : []

    // Pro hard-errors above its cap upstream, so over-cap blocks here (400) rather than
    // silently trimming; GPT keeps its existing silent slice (surgical — UI blocks both).
    if (isPro && rawRefUrls.length > maxRefs) {
      return NextResponse.json({
        error: overCapMessage(model as ImageModelId, rawRefUrls.length),
      }, { status: 400 })
    }
    const refUrls: string[] = rawRefUrls.slice(0, maxRefs)

    // Validate prompt
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      return NextResponse.json({ error: 'A prompt is required' }, { status: 400 })
    }
    if (prompt.length > MAX_PROMPT_LENGTH) {
      return NextResponse.json({ error: `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
    }

    // Validate count — GPT Image 2 limited to 1 per request (takes 60-200s per image)
    const maxBatch = maxBatchFor(model as ImageModelId)
    const batchCount = Math.min(Math.max(Math.floor(count), 1), maxBatch)

    // Validate negative prompt
    if (negative_prompt && negative_prompt.length > MAX_NEGATIVE_PROMPT_LENGTH) {
      return NextResponse.json({ error: `Negative prompt must be ${MAX_NEGATIVE_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
    }

    // Validate reference image URLs (SSRF guard + cross-user scoping) — applies to both providers
    for (const refUrl of refUrls) {
      if (typeof refUrl !== 'string' || !isAllowedReferenceUrl(refUrl, user.id)) {
        return NextResponse.json({ error: 'All reference images must be from your own storage' }, { status: 400 })
      }
    }

    // Check per-user concurrency (max 4 concurrent)
    const MAX_USER_CONCURRENT = parseInt(process.env.MAX_USER_CONCURRENT_IMAGES || '4')

    const concurrencyResult = await supabase
      .from('ai_image_generations')
      .select('*', { count: 'exact', head: true })
      .eq('publisher_id', user.id)
      .in('status', ['pending', 'processing'])

    const activeCount = concurrencyResult.count ?? 0
    if (activeCount + batchCount > MAX_USER_CONCURRENT) {
      return NextResponse.json({
        error: `You already have ${activeCount} images being generated. Please wait for them to finish before submitting more.`,
      }, { status: 429 })
    }

    // Deduct credits before generation (1 credit per image, atomic)
    const serviceClient = await createServiceClient()
    const creditCost = batchCount * IMAGE_CREDITS_PER_IMAGE

    const { error: deductError } = await serviceClient.rpc('deduct_credits', {
      p_publisher_id: user.id,
      p_amount: creditCost,
      p_description: `AI Image generation: ${batchCount} image(s)`,
      p_related_id: null,
    })

    if (deductError) {
      console.error('[AI Images] Credit deduction failed:', deductError)
      return NextResponse.json(
        { error: `Insufficient credits. You need ${creditCost} credits to generate ${batchCount} image(s).` },
        { status: 402 }
      )
    }

    // Insert pending rows
    const pendingRows = Array.from({ length: batchCount }, () => ({
      publisher_id: user.id,
      prompt: prompt.trim(),
      negative_prompt: negative_prompt?.trim() || null,
      size: effectiveSize,
      model: isGpt ? 'gpt-image-2' : isPro ? SEEDREAM_PRO_MODEL : SEEDREAM_MODEL,
      quality: isGpt ? quality : null,
      status: 'pending' as const,
      reference_image_url: refUrls.length > 0 ? JSON.stringify(refUrls) : null,
    }))

    const { data: insertedRows, error: insertError } = await supabase
      .from('ai_image_generations')
      .insert(pendingRows)
      .select()

    if (insertError || !insertedRows) {
      console.error('[AI Images] Insert error:', insertError?.code, insertError?.message)
      // Refund credits since we couldn't create the records
      try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
        const { error: refundError } = await serviceClient.rpc('refund_credits', {
          p_publisher_id: user.id,
          p_amount: creditCost,
          p_description: `AI Image refund: failed to create records`,
          p_related_id: null,
          p_video_gen_id: null,
        })
        if (refundError) {
          console.error('[AI Images] Refund after insert failure failed:', refundError)
          await reportRefundFailure(serviceClient, {
            dedupeKey: crypto.randomUUID(), // no rows exist — each incident is its own alert
            message: `AI Images refund of ${creditCost} credits after insert failure FAILED`,
            context: { rpc: 'refund_credits', publisherId: user.id, amount: creditCost, error: refundError.message },
          })
        }
      } catch (err) {
        console.error('[AI Images] Refund after insert failure threw:', err)
        await reportRefundFailure(serviceClient, {
          dedupeKey: crypto.randomUUID(),
          message: `AI Images refund of ${creditCost} credits after insert failure THREW`,
          context: { rpc: 'refund_credits', publisherId: user.id, amount: creditCost, error: err instanceof Error ? err.message : String(err) },
        })
      }
      return NextResponse.json({ error: 'Failed to create image records' }, { status: 500 })
    }

    // Fire all API calls in parallel
    let failedCount = 0
    const results = await Promise.allSettled(
      insertedRows.map(async (row) => {
        try {
          // Update to processing
          await serviceClient
            .from('ai_image_generations')
            .update({ status: 'processing' })
            .eq('id', row.id)

          let permanentUrl: string

          if (isGpt) {
            // GPT Image 2 path: download refs → base64 → generate → validate → upload
            let refBase64s: Array<{ base64: string; mimeType: string }> | undefined
            if (refUrls.length > 0) {
              refBase64s = await Promise.all(
                refUrls.map(async (url) => {
                  const res = await fetch(url)
                  if (!res.ok) throw new Error(`Failed to download reference image: ${res.status}`)
                  const buf = Buffer.from(await res.arrayBuffer())
                  if (buf.byteLength > MAX_REFERENCE_IMAGE_SIZE) {
                    throw new Error(`Reference image exceeds ${MAX_REFERENCE_IMAGE_SIZE} bytes`)
                  }
                  const ct = res.headers.get('content-type') || 'image/png'
                  return { base64: buf.toString('base64'), mimeType: ct }
                })
              )
            }

            const { buffer, contentType } = await generateGptImage2(
              prompt.trim(),
              quality as GptImage2Quality,
              gpt_size as GptImage2Size,
              refBase64s,
            )
            const ext = contentType.includes('png') ? 'png' : 'jpg'
            permanentUrl = await uploadImageToStorage(
              buffer, contentType, `${user.id}/${row.id}.${ext}`, serviceClient, STORAGE_BUCKET,
            )
          } else {
            // Seedream path: CDN URL → download → reupload
            const { tempUrl } = await generateSingleImage(
              prompt.trim(),
              effectiveSize,
              watermark,
              negative_prompt?.trim(),
              refUrls.length > 0 ? refUrls : undefined,
              isPro ? SEEDREAM_PRO_MODEL : undefined,
            )
            permanentUrl = await downloadAndReupload(tempUrl, `${user.id}/${row.id}.png`, serviceClient, STORAGE_BUCKET)
          }

          await serviceClient
            .from('ai_image_generations')
            .update({ status: 'completed', image_url: permanentUrl })
            .eq('id', row.id)

          return { id: row.id, status: 'completed' as const, image_url: permanentUrl }
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : 'Unknown error'
          console.error(`[AI Images] Generation failed for ${row.id}:`, errorMessage)

          await serviceClient
            .from('ai_image_generations')
            .update({ status: 'failed', error_message: errorMessage })
            .eq('id', row.id)

          failedCount++
          return { id: row.id, status: 'failed' as const, error_message: errorMessage }
        }
      })
    )

    const imageResults = results.map((r) =>
      r.status === 'fulfilled' ? r.value : { id: 'unknown', status: 'failed' as const, error_message: 'Unexpected error' }
    )

    // Refund credits for failed images
    if (failedCount > 0) {
      try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
        const { error: refundError } = await serviceClient.rpc('refund_credits', {
          p_publisher_id: user.id,
          p_amount: failedCount,
          p_description: `AI Image refund: ${failedCount} image(s) failed`,
          p_related_id: null,
          p_video_gen_id: null,
        })
        if (refundError) {
          console.error('[AI Images] Refund for failed images failed:', refundError)
          await reportRefundFailure(serviceClient, {
            dedupeKey: insertedRows[0].id, // the batch's first row id — stable per request
            message: `AI Images refund of ${failedCount} credit(s) for failed images FAILED`,
            context: { rpc: 'refund_credits', publisherId: user.id, amount: failedCount, error: refundError.message },
          })
        }
      } catch (err) {
        console.error('[AI Images] Refund for failed images threw:', err)
        await reportRefundFailure(serviceClient, {
          dedupeKey: insertedRows[0].id,
          message: `AI Images refund of ${failedCount} credit(s) for failed images THREW`,
          context: { rpc: 'refund_credits', publisherId: user.id, amount: failedCount, error: err instanceof Error ? err.message : String(err) },
        })
      }
    }

    return NextResponse.json({
      images: imageResults,
    })
  } catch (error) {
    console.error('[AI Images] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: images, error: imagesError } = await supabase
      .from('ai_image_generations')
      .select('*')
      .eq('publisher_id', user.id)
      .neq('status', 'failed')
      .is('deleted_at', null)
      // Exclude Story Studio keyframes/references (own project view). Keep NULL
      // legacy rows AND any future non-story-studio source — IS DISTINCT FROM.
      .or('source.is.null,source.neq.story-studio')
      .order('created_at', { ascending: false })
      .limit(50)

    if (imagesError) {
      console.error('[AI Images] Fetch error:', imagesError)
      return NextResponse.json({ error: 'Failed to fetch images' }, { status: 500 })
    }

    return NextResponse.json({
      images: images ?? [],
    })
  } catch (error) {
    console.error('[AI Images] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
