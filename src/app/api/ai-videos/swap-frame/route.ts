/**
 * Swap Frame API — AI-driven visual correction for generated videos
 *
 * POST: Analyzes video frames vs original prompt via Gemini Flash vision,
 *       generates a corrected first frame via Seedream 5.0, uploads to storage.
 *
 * Flow: Validate → Rate limit → Gemini analysis → Seedream generation → Upload → Return URL
 *
 * No credits charged (bundled with video regeneration).
 * Bypasses AI image concurrency limits (utility step, not standalone image gen).
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter, callOpenRouterVision, GEMINI_FLASH_MODEL } from '@/lib/ai/openrouter'
import {
  SEEDREAM_MODEL,
  SEEDREAM_ENDPOINT,
  isAllowedImageHost,
  isBytePlusCdnHost,
} from '@/lib/ai/ai-image-models'

export const maxDuration = 120

const ARK_API_KEY = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY

// In-memory rate limiter — resets on deploy, acceptable for v1
const swapFrameRateLimit = new Map<string, number[]>()
const MAX_SWAP_PER_HOUR = parseInt(process.env.MAX_SWAP_FRAME_PER_HOUR || '30', 10)

function checkRateLimit(userId: string): boolean {
  const now = Date.now()
  const hourAgo = now - 3_600_000
  const attempts = (swapFrameRateLimit.get(userId) || []).filter(t => t > hourAgo)
  if (attempts.length === 0) {
    swapFrameRateLimit.delete(userId)
    return true
  }
  swapFrameRateLimit.set(userId, attempts)
  return attempts.length < MAX_SWAP_PER_HOUR
}

function recordAttempt(userId: string): void {
  const attempts = swapFrameRateLimit.get(userId) || []
  attempts.push(Date.now())
  swapFrameRateLimit.set(userId, attempts)
}

// Retry logic for Seedream (reused from ai-images route)
const MAX_RETRIES = 3

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500
}

function sleepWithJitter(ms: number): Promise<void> {
  const jitter = ms * (0.5 + Math.random())
  return new Promise(resolve => setTimeout(resolve, jitter))
}

// Known Seedream error codes mapped to user-friendly messages
const SEEDREAM_USER_ERRORS: Record<string, string> = {
  OutputImageSensitiveContentDetected: 'The generated image was flagged by the content safety filter. Try describing the scene differently — avoid specific character names or copyrighted references.',
  InputImageSensitiveContentDetected: 'The input was flagged by the content safety filter. Try a different description.',
  InvalidParameter: 'The prompt could not be processed. Try simplifying or shortening it.',
  OversizeImage: 'The reference image is too large for the content safety filter. The image will be generated without a reference.',
}

function parseSeedreamError(errText: string): { code: string; userMessage: string } | null {
  try {
    const parsed = JSON.parse(errText)
    const code = parsed?.error?.code || ''
    const userMsg = SEEDREAM_USER_ERRORS[code]
    if (userMsg) return { code, userMessage: userMsg }
  } catch { /* not JSON */ }
  return null
}

/** Strip text/caption/speech-bubble instructions from prompt before sending to Seedream.
 *  Returns { cleaned, hadText } so caller can skip reference image if text was stripped. */
function stripTextFromPrompt(prompt: string): { cleaned: string; hadText: boolean } {
  const cleaned = prompt
    // Remove quoted text instructions: "Welcome to the hackathon!", 'text saying X', etc.
    .replace(/(?:with\s+)?(?:a\s+)?(?:speech\s+bubble|text\s+(?:overlay|bubble|saying|reading|that\s+(?:says|reads)))\s*[:\-]?\s*["'][^"']*["']/gi, '')
    .replace(/(?:caption|subtitle|title|heading|banner)\s*[:\-]?\s*["'][^"']*["']/gi, '')
    // Remove "with text 'X'" or "saying 'X'" patterns
    .replace(/\b(?:saying|reading|displaying|showing)\s+["'][^"']*["']/gi, '')
    // Remove "Welcome to X!" style standalone text references
    .replace(/["'][^"']{0,100}["']\s*(?:text|caption|written|displayed)/gi, '')
    // Clean up double spaces and trailing commas
    .replace(/,\s*,/g, ',')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return { cleaned, hadText: cleaned !== prompt.trim() }
}

async function generateCorrectedFrame(prompt: string, startTime: number, refImageUrl?: string): Promise<string> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // Bail out gracefully before Vercel kills the function
    if (Date.now() - startTime > 110_000) {
      throw new Error('Request is taking too long. Please try again.')
    }

    const fetchController = new AbortController()
    const fetchTimeout = setTimeout(() => fetchController.abort(), 30_000)
    let res: Response
    try {
      res = await fetch(SEEDREAM_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${ARK_API_KEY}`,
        },
        body: JSON.stringify({
          model: SEEDREAM_MODEL,
          prompt: `${prompt.trim()}. No text, no words, no letters, no captions, no speech bubbles, no watermarks, no typography anywhere in the image.`,
          negative_prompt: 'text, words, letters, numbers, captions, subtitles, titles, watermark, logo, typography, writing, signage, speech bubble, comic bubble, text overlay, banner text, dialogue box',
          size: '2K',
          ...(refImageUrl ? { image: refImageUrl } : {}),
          response_format: 'url',
          sequential_image_generation: 'disabled',
          stream: false,
          watermark: false,
        }),
        signal: fetchController.signal,
      })
    } catch (fetchErr) {
      clearTimeout(fetchTimeout)
      if ((fetchErr as Error).name === 'AbortError' && attempt < MAX_RETRIES) {
        console.warn(`[Swap Frame] Seedream timeout (attempt ${attempt + 1})`)
        await sleepWithJitter(1000 * Math.pow(2, attempt))
        continue
      }
      throw new Error('Image generation timed out. Please try again.')
    } finally {
      clearTimeout(fetchTimeout)
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => 'Unknown error')
      console.error(`[Swap Frame] Seedream error ${res.status} (attempt ${attempt + 1}): ${errText.slice(0, 500)}`)

      // Check for known content safety errors — surface user-friendly message
      const knownError = parseSeedreamError(errText)
      if (knownError) {
        throw new Error(knownError.userMessage)
      }

      if (isRetryableStatus(res.status) && attempt < MAX_RETRIES) {
        await sleepWithJitter(1000 * Math.pow(2, attempt))
        continue
      }
      throw new Error('Image generation failed. Please try again with a different description.')
    }

    const data = await res.json()
    const tempUrl = data?.data?.[0]?.url
    if (!tempUrl) {
      throw new Error('Image generation returned no result. Please try again.')
    }

    if (!isAllowedImageHost(tempUrl)) {
      throw new Error('SSRF blocked: unexpected host in Seedream response URL')
    }

    return tempUrl
  }

  throw new Error('Image generation timed out. Please try again.')
}

const SWAP_FRAME_SYSTEM_PROMPT = `You are a video generation QA specialist. Analyze these frames from an AI-generated video and compare against the original intended prompt.

Your task:
1. Identify the PRIMARY visual mismatch between what was generated and what was intended
2. Generate a corrected Seedream 5.0 image generation prompt that fixes ONLY the mismatch while preserving everything else (composition, lighting, style, background, camera angle)

The corrected prompt should describe a single still image (not a video) that matches the original intent.

CRITICAL: The generated image will be used as a video first frame. NEVER include any text, words, titles, captions, watermarks, subtitles, speech bubbles, signs with readable text, or typography in the prompt. If the original prompt mentions text like "Welcome to..." or "text saying...", STRIP IT completely. The image must be purely visual with no rendered text of any kind.

Respond ONLY in valid JSON (no markdown, no backticks):
{
  "mismatchSummary": "Brief 1-sentence description of what went wrong",
  "correctedPrompt": "Full detailed Seedream image generation prompt that fixes the mismatch",
  "confidence": 0.85
}`

export async function POST(request: NextRequest) {
  try {
    // 1. Auth
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!ARK_API_KEY) {
      return NextResponse.json({ error: 'Image generation not configured' }, { status: 503 })
    }

    // 2. Parse body
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }

    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 })
    }

    const { videoId, refinedPrompt, referenceFrameUrl, frames, retryCount, previousMismatch, imagePrompt } = body as Record<string, unknown>

    if (!videoId || typeof videoId !== 'string') {
      return NextResponse.json({ error: 'videoId is required' }, { status: 400 })
    }

    // Direct mode: refinedPrompt provided → skip Gemini analysis, generate image directly
    const hasRefinedPrompt = typeof refinedPrompt === 'string' && refinedPrompt.trim().length > 0

    // Validate refinedPrompt length (client textarea has maxLength=1500, enforce server-side)
    if (hasRefinedPrompt && (refinedPrompt as string).trim().length > 1500) {
      return NextResponse.json({ error: 'Prompt too long (max 1500 characters)' }, { status: 400 })
    }

    // Frames only required when no refined prompt (standalone Gemini analysis mode)
    const filteredFrames = Array.isArray(frames) ? frames.filter((f): f is string => typeof f === 'string') : []
    if (!hasRefinedPrompt && filteredFrames.length === 0) {
      return NextResponse.json({ error: 'Either refinedPrompt or frames must be provided' }, { status: 400 })
    }

    if (filteredFrames.length > 4) {
      return NextResponse.json({ error: 'Maximum 4 frames allowed' }, { status: 400 })
    }

    // 3. Rate limit
    if (!checkRateLimit(user.id)) {
      return NextResponse.json(
        { error: 'Too many swap frame attempts. Please wait before trying again.' },
        { status: 429 }
      )
    }

    // 4. Fetch video + verify ownership
    const { data: video, error: fetchError } = await supabase
      .from('ai_video_generations')
      .select('id, publisher_id, prompt, model, options, status')
      .eq('id', videoId)
      .single()

    if (fetchError || !video) {
      return NextResponse.json({ error: 'Video not found' }, { status: 404 })
    }

    if (video.publisher_id !== user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    if (video.status !== 'completed') {
      return NextResponse.json({ error: 'Can only swap frames on completed videos' }, { status: 400 })
    }

    // 5. Validate model is Seedance (Wan 2.6 doesn't support firstFrameUrl)
    if (!video.model?.includes('seedance')) {
      return NextResponse.json(
        { error: 'Frame swap is only available for Seedance videos' },
        { status: 400 }
      )
    }

    const requestStartTime = Date.now()
    let mismatchSummary = ''
    let correctedPrompt: string

    // Optional: client can pass an edited image prompt directly (skip LLM conversion)
    const hasImagePrompt = typeof imagePrompt === 'string' && imagePrompt.trim().length > 0

    if (hasImagePrompt) {
      // ── User-edited image prompt: use as-is ──
      correctedPrompt = (imagePrompt as string).trim()
    } else if (hasRefinedPrompt) {
      // ── Direct mode: convert video prompt → static image prompt via LLM ──
      // Video prompts contain motion/camera/audio directions that confuse Seedream
      const videoPromptText = (refinedPrompt as string).trim()
      try {
        correctedPrompt = await callOpenRouter(
          `You convert video generation prompts into static image generation prompts for Seedream 5.0.

RULES:
- Remove ALL motion directions (camera movements, dollies, pans, zooms, tracking shots)
- Remove ALL audio/dialogue references (speech, narration, music, ambient sounds, "he says...")
- Remove ALL temporal language (then, slowly, gradually, transitions)
- Keep ALL visual details: subject appearance, clothing, expression, pose, background, lighting, colors, composition
- Output ONLY the converted image prompt, nothing else
- NEVER include any text, words, titles, captions, or typography in the prompt
- The result should describe a single still frame`,
          videoPromptText,
          { model: GEMINI_FLASH_MODEL, temperature: 0.2, maxTokens: 1024, timeout: 10_000, tag: 'utility.swap-frame' }
        )
        if (!correctedPrompt || correctedPrompt.length < 10) {
          correctedPrompt = videoPromptText // fallback to raw prompt
        }
      } catch (err) {
        console.error('[Swap Frame] Video→image prompt conversion failed, using raw prompt:', (err as Error).message)
        correctedPrompt = videoPromptText
      }
    } else {
      // ── Analysis mode: capture frames → Gemini analysis → corrected prompt ──

      // Validate frames (base64, JPEG SOI marker, max 667KB each)
      const MAX_FRAME_B64_LENGTH = 667_000
      for (const b64 of filteredFrames) {
        if (b64.length > MAX_FRAME_B64_LENGTH) {
          return NextResponse.json({ error: 'Frame too large (max 500KB per frame)' }, { status: 400 })
        }
        if (!b64.startsWith('/9j/')) {
          return NextResponse.json({ error: 'Invalid frame format (JPEG required)' }, { status: 400 })
        }
      }

      const retryNum = typeof retryCount === 'number' ? retryCount : 0
      const prevMismatch = typeof previousMismatch === 'string' ? previousMismatch : ''

      let userMessage = `Original intended prompt: "${video.prompt}"\n\nAnalyze these frames and identify what went wrong.`

      if (retryNum > 0 && prevMismatch) {
        userMessage += `\n\nPrevious attempt identified: "${prevMismatch}" — but the user rejected that correction. Try a DIFFERENT interpretation of what went wrong.`
      }

      const imagesToAnalyze = filteredFrames.slice(0, 4).map(b64 => ({
        base64: b64,
        mimeType: 'image/jpeg' as const,
      }))

      const analysisRaw = await callOpenRouterVision(
        SWAP_FRAME_SYSTEM_PROMPT,
        imagesToAnalyze,
        userMessage,
        {
          model: GEMINI_FLASH_MODEL,
          temperature: 0.4,
          maxTokens: 1024,
          timeout: 30_000,
        }
      )

      try {
        const cleaned = analysisRaw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim()
        const parsed = JSON.parse(cleaned)
        mismatchSummary = parsed.mismatchSummary || 'Visual mismatch detected'
        correctedPrompt = parsed.correctedPrompt
        if (!correctedPrompt) {
          throw new Error('Missing correctedPrompt in response')
        }
      } catch {
        console.error('[Swap Frame] Failed to parse Gemini response:', analysisRaw.slice(0, 500))
        return NextResponse.json(
          { error: 'Failed to analyze the video. Please try again.' },
          { status: 500 }
        )
      }
    }

    // Validate reference frame URL if provided (SSRF: must be user's own Supabase upload or BytePlus CDN)
    const refUrl = typeof referenceFrameUrl === 'string' && referenceFrameUrl.trim() ? referenceFrameUrl.trim() : undefined
    const FRAME_URL_PREFIX = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`
    if (refUrl && !refUrl.startsWith(`${FRAME_URL_PREFIX}${user.id}/uploads/`) && !isBytePlusCdnHost(refUrl)) {
      return NextResponse.json({ error: 'Invalid reference frame URL' }, { status: 400 })
    }

    // Strip any text/caption/speech-bubble references from prompt before image generation
    // If text was stripped, skip reference image — it likely contains the text we're removing
    const stripped = stripTextFromPrompt(correctedPrompt)
    correctedPrompt = stripped.cleaned
    if (correctedPrompt.length < 10) {
      return NextResponse.json(
        { error: 'Prompt is too short after removing text instructions. Please provide more visual description.' },
        { status: 400 }
      )
    }
    const effectiveRef = stripped.hadText ? undefined : refUrl
    if (stripped.hadText && refUrl) {
      console.log('[Swap Frame] Text detected in prompt — skipping reference image to avoid text reproduction')
    }

    // Generate corrected frame via Seedream 5.0 (with reference image for scene preservation)
    console.log(`[Swap Frame] Generating image for video ${videoId}. Reference: ${effectiveRef ? 'yes' : 'no'}. Prompt (${correctedPrompt.length} chars): ${correctedPrompt.slice(0, 300)}`)
    let tempUrl: string
    try {
      tempUrl = await generateCorrectedFrame(correctedPrompt, requestStartTime, effectiveRef)
    } catch (imgErr) {
      // Auto-fallback: if reference image caused content filter or oversize error, retry without it
      if (effectiveRef && ((imgErr as Error).message.includes('content safety filter') || (imgErr as Error).message.includes('OversizeImage'))) {
        console.warn('[Swap Frame] Reference image rejected, falling back to text-only generation')
        tempUrl = await generateCorrectedFrame(correctedPrompt, requestStartTime)
      } else {
        throw imgErr
      }
    }

    // 10. Download from CDN + reupload to Supabase for a permanent URL
    // CDN URLs expire after ~24h, so we must return a Supabase URL to prevent 410 errors
    recordAttempt(user.id)

    const userId = user.id
    let frameUrl = tempUrl // CDN URL as fallback
    let reuploadFailed = false
    try {
      const dlRes = await fetch(tempUrl, { signal: AbortSignal.timeout(15_000) })
      if (!dlRes.ok) throw new Error(`Download failed: ${dlRes.status}`)
      const buf = Buffer.from(await dlRes.arrayBuffer())
      const ct = dlRes.headers.get('content-type') || 'image/jpeg'
      const ext = ct.includes('png') ? 'png' : 'jpg'
      const svc = await createServiceClient()
      const path = `${userId}/uploads/swap-${Date.now()}.${ext}`
      const { error } = await svc.storage.from('ai_videos').upload(path, buf, { contentType: ct, upsert: false })
      if (!error) {
        const { data: publicData } = svc.storage.from('ai_videos').getPublicUrl(path)
        frameUrl = publicData.publicUrl
        console.log(`[Swap Frame] Reupload complete: ${path}`)
      } else {
        console.error('[Swap Frame] Reupload failed, using CDN URL:', error.message)
        reuploadFailed = true
      }
    } catch (err) {
      console.error('[Swap Frame] Reupload error, using CDN URL:', (err as Error).message)
      reuploadFailed = true
    }
    return NextResponse.json({
      frameUrl,
      mismatchSummary,
      correctedPrompt,
      reuploadFailed,
    })
  } catch (error) {
    console.error('[Swap Frame] Error:', error)
    const message = error instanceof Error ? error.message : 'Internal server error'
    // Only surface known user-friendly messages; sanitize internal errors
    const isSafeMessage = message.startsWith('The generated image was flagged') ||
      message.startsWith('The input was flagged') ||
      message.startsWith('The prompt could not') ||
      message.startsWith('Image generation') ||
      message.startsWith('Failed to analyze') ||
      message.startsWith('Request is taking too long') ||
      message.startsWith('Prompt too long') ||
      message.startsWith('Prompt is too short')
    return NextResponse.json(
      { error: isSafeMessage ? message : 'Something went wrong. Please try again.' },
      { status: 500 }
    )
  }
}
