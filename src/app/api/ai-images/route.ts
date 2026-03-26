/**
 * AI Image Generation API
 * POST: Generate 1-4 images via BytePlus Seedream 5.0
 * GET:  Fetch user's image history
 */

export const maxDuration = 120 // 4 images × ~15s each + download/upload overhead

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  SEEDREAM_MODEL,
  SEEDREAM_ENDPOINT,
  MAX_PROMPT_LENGTH,
  MAX_NEGATIVE_PROMPT_LENGTH,
  MAX_BATCH_SIZE,
  VALID_SIZES,
  STORAGE_BUCKET,
  isAllowedImageHost,
} from '@/lib/ai/ai-image-models'

const ARK_API_KEY = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY

/** Validate that a reference image URL comes from THIS project's Supabase storage */
function isAllowedReferenceUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (!supabaseUrl) return false
    const expectedHost = new URL(supabaseUrl).hostname
    return hostname === expectedHost
  } catch {
    return false
  }
}

const MAX_RETRIES = 3

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function sleepWithJitter(ms: number): Promise<void> {
  const jitter = ms * (0.5 + Math.random())
  return new Promise(resolve => setTimeout(resolve, jitter))
}

async function generateSingleImage(
  prompt: string,
  watermark: boolean,
  negativePrompt?: string,
  referenceImageUrl?: string,
): Promise<{ tempUrl: string }> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const res = await fetch(SEEDREAM_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ARK_API_KEY}`,
      },
      body: JSON.stringify({
        model: SEEDREAM_MODEL,
        prompt: prompt.trim(),
        size: '2K',
        response_format: 'url',
        sequential_image_generation: 'disabled',
        stream: false,
        watermark,
        ...(negativePrompt ? { negative_prompt: negativePrompt.trim() } : {}),
        ...(referenceImageUrl ? { image: referenceImageUrl } : {}),
      }),
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => 'Unknown error')
      console.error(`[AI Images] Seedream error ${res.status} (attempt ${attempt + 1}): ${errText.slice(0, 500)}`)
      console.error(`[AI Images] Request params: size=2K, model=${SEEDREAM_MODEL}`)
      if (isRetryableStatus(res.status) && attempt < MAX_RETRIES) {
        console.warn(`[AI Images] Retrying...`)
        await sleepWithJitter(1000 * Math.pow(2, attempt))
        continue
      }
      throw new Error(`Seedream API error ${res.status}: ${errText.slice(0, 200)}`)
    }

    const data = await res.json()
    const tempUrl = data?.data?.[0]?.url
    if (!tempUrl) {
      throw new Error('No URL in Seedream response')
    }

    if (!isAllowedImageHost(tempUrl)) {
      throw new Error('SSRF blocked: unexpected host in response URL')
    }

    return { tempUrl }
  }

  throw new Error('Seedream API: max retries exceeded')
}

async function downloadAndReupload(
  tempUrl: string,
  userId: string,
  imageId: string,
  serviceClient: SupabaseClient,
): Promise<string> {
  const imageRes = await fetch(tempUrl)
  if (!imageRes.ok) {
    throw new Error(`Failed to download image: ${imageRes.status}`)
  }

  const buffer = Buffer.from(await imageRes.arrayBuffer())
  const contentType = imageRes.headers.get('content-type') || 'image/png'
  const ext = contentType.includes('jpeg') ? 'jpg' : 'png'

  const storagePath = `${userId}/${imageId}.${ext}`

  const { error: uploadError } = await serviceClient.storage
    .from(STORAGE_BUCKET)
    .upload(storagePath, buffer, {
      contentType,
      upsert: false,
    })

  if (uploadError) {
    throw new Error(`Storage upload failed: ${uploadError.message}`)
  }

  const { data: publicUrlData } = serviceClient.storage
    .from(STORAGE_BUCKET)
    .getPublicUrl(storagePath)

  return publicUrlData.publicUrl
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!ARK_API_KEY) {
      return NextResponse.json({ error: 'Image generation not configured' }, { status: 503 })
    }

    const body = await request.json()
    const {
      prompt,
      size = '2K',
      count = 1,
      negative_prompt,
      reference_image_url,
      watermark = false,
    } = body

    // Validate prompt
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      return NextResponse.json({ error: 'A prompt is required' }, { status: 400 })
    }
    if (prompt.length > MAX_PROMPT_LENGTH) {
      return NextResponse.json({ error: `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
    }

    // Validate size
    if (!VALID_SIZES.has(size)) {
      return NextResponse.json({ error: 'Invalid size' }, { status: 400 })
    }

    // Validate count
    const batchCount = Math.min(Math.max(Math.floor(count), 1), MAX_BATCH_SIZE)

    // Validate negative prompt
    if (negative_prompt && negative_prompt.length > MAX_NEGATIVE_PROMPT_LENGTH) {
      return NextResponse.json({ error: `Negative prompt must be ${MAX_NEGATIVE_PROMPT_LENGTH} characters or fewer` }, { status: 400 })
    }

    // Validate reference image URL (SSRF guard)
    if (reference_image_url && !isAllowedReferenceUrl(reference_image_url)) {
      return NextResponse.json({ error: 'Reference image must be from our storage' }, { status: 400 })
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
    const creditCost = batchCount  // 1 credit per image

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
      size,
      status: 'pending' as const,
      reference_image_url: reference_image_url || null,
    }))

    const { data: insertedRows, error: insertError } = await supabase
      .from('ai_image_generations')
      .insert(pendingRows)
      .select()

    if (insertError || !insertedRows) {
      console.error('[AI Images] Insert error:', insertError)
      // Refund credits since we couldn't create the records
      try {
        await serviceClient.rpc('refund_credits', {
          p_publisher_id: user.id,
          p_amount: creditCost,
          p_description: `AI Image refund: failed to create records`,
          p_related_id: null,
          p_video_gen_id: null,
        })
      } catch (err) {
        console.error('[AI Images] Refund after insert failure failed:', err)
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

          const { tempUrl } = await generateSingleImage(
            prompt.trim(),
            watermark,
            negative_prompt?.trim(),
            reference_image_url || undefined,
          )

          const permanentUrl = await downloadAndReupload(tempUrl, user.id, row.id, serviceClient)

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
      try {
        await serviceClient.rpc('refund_credits', {
          p_publisher_id: user.id,
          p_amount: failedCount,
          p_description: `AI Image refund: ${failedCount} image(s) failed`,
          p_related_id: null,
          p_video_gen_id: null,
        })
      } catch (err) {
        console.error('[AI Images] Refund for failed images failed:', err)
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
      .is('deleted_at', null)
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
