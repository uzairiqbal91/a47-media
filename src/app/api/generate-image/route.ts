/**
 * Server-side API route for AI image generation via BytePlus Seedream.
 * Proxies requests to the Seedream API, re-uploads generated images to
 * Supabase Storage for permanent URLs, and applies rate limiting.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { IMAGE_SIGNED_TTL_SECONDS, studioSignedResponseUrl } from '@/lib/storage/studio-signed-playback'
import { forbidIfLimited } from '@/lib/workspace/mc-capability-gates'

import {
  SEEDREAM_MODEL,
  SEEDREAM_ENDPOINT,
} from '@/lib/ai/ai-image-models'

const ARK_API_KEY = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
const STORAGE_BUCKET = 'ai-generated-images'

// In-memory rate limiting: 20 generations per user per 24h
const rateLimitMap = new Map<string, { count: number; resetAt: number }>()
const RATE_LIMIT = 20
const RATE_WINDOW_MS = 24 * 60 * 60 * 1000 // 24 hours

// Allowlist for Seedream CDN hostnames (SSRF guard)
const ALLOWED_HOSTS = [
  'byteplus.com',
  'bytepluses.com',
  'volces.com',
  'byteimg.com',
  'bytetos.com',
]

function isAllowedHost(url: string): boolean {
  try {
    const hostname = new URL(url).hostname
    return ALLOWED_HOSTS.some(allowed => hostname === allowed || hostname.endsWith(`.${allowed}`))
  } catch {
    return false
  }
}

function checkRateLimit(userId: string): { allowed: boolean; remaining: number } {
  const now = Date.now()
  const entry = rateLimitMap.get(userId)

  if (!entry || now >= entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS })
    return { allowed: true, remaining: RATE_LIMIT - 1 }
  }

  if (entry.count >= RATE_LIMIT) {
    return { allowed: false, remaining: 0 }
  }

  entry.count++
  return { allowed: true, remaining: RATE_LIMIT - entry.count }
}

export async function POST(request: NextRequest) {
  try {
    // 1. Validate Supabase session
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // ENG-885: Consumer media generation forbids external users only (staff + regular creators allowed)
    {
      const capabilityDenial = await forbidIfLimited(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }

    // 2. Validate API key
    if (!ARK_API_KEY) {
      return NextResponse.json(
        { error: 'Image generation not configured' },
        { status: 503 }
      )
    }

    // 3. Parse request body
    const body = await request.json()
    const { prompt } = body

    if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
      return NextResponse.json(
        { error: 'A prompt is required' },
        { status: 400 }
      )
    }

    // 4. Rate limit check
    const { allowed, remaining } = checkRateLimit(user.id)
    if (!allowed) {
      return NextResponse.json(
        { error: 'Daily image generation limit reached (20/day). Try again tomorrow.' },
        { status: 429 }
      )
    }

    // 5. Call Seedream API
    console.log('[Generate Image] Calling Seedream for user:', user.id.slice(0, 8))

    // Append no-text safeguard so Seedream doesn't render text/headings in the image
    const cleanPrompt = prompt.trim() + '. No text, no words, no letters, no captions, no titles, no watermarks in the image.'

    const seedreamRes = await fetch(SEEDREAM_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${ARK_API_KEY}`,
      },
      body: JSON.stringify({
        model: SEEDREAM_MODEL,
        prompt: cleanPrompt,
        negative_prompt: 'text, words, letters, captions, titles, watermarks, logos, headings, descriptions',
        size: '2K',
        response_format: 'url',
        sequential_image_generation: 'disabled',
        stream: false,
        watermark: false,
      }),
    })

    if (!seedreamRes.ok) {
      const errText = await seedreamRes.text().catch(() => 'Unknown error')
      console.error('[Generate Image] Seedream API error:', seedreamRes.status, errText.slice(0, 300))
      return NextResponse.json(
        { error: 'Image generation failed. Please try a different prompt.' },
        { status: 502 }
      )
    }

    const seedreamData = await seedreamRes.json()
    const tempUrl = seedreamData?.data?.[0]?.url

    if (!tempUrl) {
      console.error('[Generate Image] No URL in Seedream response:', JSON.stringify(seedreamData).slice(0, 300))
      return NextResponse.json(
        { error: 'Image generation returned no result' },
        { status: 502 }
      )
    }

    // 6. SSRF guard: validate hostname before fetching
    if (!isAllowedHost(tempUrl)) {
      console.error('[Generate Image] SSRF blocked: unexpected host in URL:', tempUrl.slice(0, 100))
      return NextResponse.json(
        { error: 'Image generation returned an unexpected URL' },
        { status: 502 }
      )
    }

    // 7. Download image from temporary URL
    const imageRes = await fetch(tempUrl)
    if (!imageRes.ok) {
      console.error('[Generate Image] Failed to download from temp URL:', imageRes.status)
      // Fallback: return temporary URL directly
      return NextResponse.json({
        image_url: tempUrl,
        remaining,
        persistent: false,
      })
    }

    const imageBuffer = await imageRes.arrayBuffer()
    const imageBytes = new Uint8Array(imageBuffer)
    const contentType = imageRes.headers.get('content-type') || 'image/png'
    const ext = contentType.includes('jpeg') ? 'jpg' : 'png'

    // 8. Upload to Supabase Storage
    const serviceClient = await createServiceClient()
    const fileName = `gen_${user.id.slice(0, 8)}_${Date.now()}.${ext}`

    const { error: uploadError } = await serviceClient.storage
      .from(STORAGE_BUCKET)
      .upload(fileName, imageBytes, {
        contentType,
        upsert: false,
      })

    if (uploadError) {
      console.error('[Generate Image] Supabase upload failed:', uploadError.message)
      // Fallback: return temporary URL
      return NextResponse.json({
        image_url: tempUrl,
        remaining,
        persistent: false,
      })
    }

    return NextResponse.json({
      image_url: await studioSignedResponseUrl(
        serviceClient,
        STORAGE_BUCKET,
        fileName,
        IMAGE_SIGNED_TTL_SECONDS,
      ),
      remaining,
      persistent: true,
    })
  } catch (error) {
    console.error('[Generate Image] Error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
