import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { readOperatorUrl } from '@/lib/ai/read-operator-url'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'
import {
  parseUgcAdBrief,
  ugcBriefRejectionReason,
  ugcBriefRepairUserPrompt,
  ugcBriefSystemPrompt,
  ugcBriefUserPrompt,
  ugcReadFailureMessage,
} from '@/lib/ai/ugc-ad-brief'
import { extractSourceImageUrl } from '@/lib/content/source-image'
import { safeFetch } from '@/lib/net/safe-fetch'
import { studioSignedResponseUrl, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 60

const BUCKET = 'ai_videos'
const MAX_PHOTO_BYTES = 10 * 1024 * 1024

function imageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mime: 'image/png', ext: 'png' }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return { mime: 'image/webp', ext: 'webp' }
  }
  return null
}

async function storeProductPhoto(userId: string, pageUrl: string): Promise<{ url: string } | { error: string }> {
  const imageUrl = await extractSourceImageUrl(pageUrl)
  if (!imageUrl) return { error: 'This page has no product photo we can save.' }
  let response: Response
  try {
    response = await safeFetch(imageUrl, {
      headers: { Accept: 'image/jpeg,image/png,image/webp' },
      signal: AbortSignal.timeout(15_000),
    }, { connectTimeIpCheck: true })
  } catch {
    return { error: 'The product photo could not be saved.' }
  }
  if (!response.ok) return { error: 'The product photo could not be saved.' }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_PHOTO_BYTES) {
    return { error: 'The product photo is too large to save.' }
  }
  const detected = imageType(bytes)
  if (!detected) return { error: 'The product photo is not a JPEG, PNG, or WebP.' }
  const storagePath = `${userId}/uploads/product-${Date.now()}.${detected.ext}`
  const service = await createServiceClient()
  const { error } = await service.storage.from(BUCKET).upload(storagePath, bytes, {
    contentType: detected.mime,
    upsert: false,
  })
  if (error) return { error: 'The product photo could not be saved.' }
  try {
    return { url: await studioSignedResponseUrl(service, BUCKET, storagePath, VIDEO_SIGNED_TTL_SECONDS) }
  } catch {
    return { error: 'The product photo could not be saved.' }
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id)
    if (externalDenial) return externalDenial

    const body = await request.json().catch(() => null) as { url?: unknown } | null
    const url = typeof body?.url === 'string' ? body.url.trim() : ''
    if (!url) return NextResponse.json({ error: 'Paste a product link.' }, { status: 400 })

    const rateLimit = checkRateLimit(`ai-videos:ugc-brief:${user.id}`, 8, 60_000)
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: `Too many page reads. Try again in ${rateLimit.retryAfterSec} seconds.` },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSec) } },
      )
    }

    const read = await readOperatorUrl(url, { trust: 'search' })
    if (!read.ok) {
      return NextResponse.json({ error: ugcReadFailureMessage(read.reason) }, { status: 422 })
    }
    const excerpt = read.source.excerpt?.trim() ?? ''
    if (!excerpt) {
      return NextResponse.json({ error: ugcReadFailureMessage('empty_body') }, { status: 422 })
    }

    const title = read.source.candidate.title || read.source.candidate.source_name || 'Product page'
    const page = { title, excerpt }
    const system = ugcBriefSystemPrompt(buildSeedanceEnhanceSystemPrompt('2.5'))
    const write = (user: string) => callOpenRouter(system, user, {
      model: PROMPT_ENHANCER_MODEL,
      temperature: 0.2,
      maxTokens: 1800,
      timeout: 30_000,
      tag: 'ugc.brief',
    })
    let raw: string
    try {
      raw = await write(ugcBriefUserPrompt(page))
    } catch {
      return NextResponse.json({ error: 'The page was read, but the ad script could not be written. Nothing was charged.' }, { status: 502 })
    }

    let brief = parseUgcAdBrief(raw)
    if (!brief) {
      const reason = ugcBriefRejectionReason(raw)
      try {
        raw = await write(ugcBriefRepairUserPrompt(page, raw, reason))
      } catch {
        return NextResponse.json({ error: 'The page was read, but the ad script could not be written. Nothing was charged.' }, { status: 502 })
      }
      brief = parseUgcAdBrief(raw)
    }
    if (!brief) {
      return NextResponse.json({ error: 'The page was read, but it did not produce a short ad script. Nothing was charged.' }, { status: 422 })
    }

    const photo = await storeProductPhoto(user.id, read.url)
    return NextResponse.json({
      brief,
      productPhotoUrl: 'url' in photo ? photo.url : null,
      productPhotoError: 'error' in photo ? photo.error : null,
    })
  } catch {
    return NextResponse.json({ error: 'The product page could not be read. Nothing was charged.' }, { status: 500 })
  }
}
