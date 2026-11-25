import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { readOperatorUrl } from '@/lib/ai/read-operator-url'
import { createPastedLinkPageReader, type ProxiedPageRead } from '@/lib/ingest/proxied-page-read'
import { buildSeedanceEnhanceSystemPrompt } from '@/lib/ai/seedance-enhance-prompt'
import {
  parseUgcAdBrief,
  ugcBriefRejectionReason,
  ugcBriefRepairUserPrompt,
  ugcBriefSystemPrompt,
  ugcBriefUserPrompt,
  ugcReadFailureMessage,
} from '@/lib/ai/ugc-ad-brief'
import { safeFetch } from '@/lib/net/safe-fetch'
import { findProductPhotos } from '@/lib/studio/product-photo'
import { withoutCredentials } from '@/lib/studio/product-size'
import { readProductSize } from '@/lib/studio/product-size-reader'
import { studioSignedResponseUrl, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

// ENG-1194 — a walled-off shop can take one Apify read (up to 40 s) on top of the script.
// ENG-1188 — the budget for a shop that never answers: direct read 15 s (it times out) + one Apify
// read 40 s, a free backup reader only if it fits inside READ_BUDGET_MS (60 s), then one script call
// (30 s) and the product photo (25 s): 115 s. The script's repair call runs only if it still fits.
export const maxDuration = 120

/** ENG-1188 — the verifier's default, kept so a large page that answers slowly is not sent to the paid reader. */
const DIRECT_READ_TIMEOUT_MS = 15_000
/** ENG-1188 — the page read must end by this. A free backup reader that could not finish in it is skipped. */
const READ_BUDGET_MS = 60_000
/** ENG-1188 — the script's repair call (30 s) only starts this soon after the request, so it and the photo fit `maxDuration`. */
const REPAIR_LATEST_MS = 60_000

const BUCKET = 'ai_videos'
const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const PHOTO_ATTEMPT_MS = 15_000
/** All photo attempts share this, so four hung downloads cannot eat the route's time. */
const PHOTO_BUDGET_MS = 25_000

/** Object key for this user's product photo. Rejects a user id that could escape the prefix. */
function productStoragePath(userId: string, ext: string): string | null {
  if (!/^[\w-]{1,128}$/.test(userId)) return null
  return `${userId}/uploads/product-${Date.now()}.${ext}`
}

function imageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { mime: 'image/png', ext: 'png' }
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return { mime: 'image/webp', ext: 'webp' }
  }
  return null
}

async function readCappedBytes(response: Response): Promise<Uint8Array | null> {
  // A missing length is normal (chunked CDN images). Only a declared length can refuse the body
  // before it is read; `Number(null)` is 0, so a missing header must not count as empty.
  const rawLength = response.headers.get('content-length')
  if (rawLength !== null) {
    const declared = Number(rawLength)
    if (!Number.isFinite(declared) || declared <= 0 || declared > MAX_PHOTO_BYTES) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
  }
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_PHOTO_BYTES) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  if (total === 0) return null
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

async function downloadPhoto(imageUrl: string, timeoutMs: number): Promise<{ bytes: Uint8Array; mime: string; ext: string } | { error: string }> {
  const target = withoutCredentials(imageUrl)
  let response: Response
  try {
    response = await safeFetch(target, {
      headers: { Accept: 'image/jpeg,image/png,image/webp' },
      signal: AbortSignal.timeout(timeoutMs),
    }, { connectTimeIpCheck: true })
  } catch {
    return { error: 'The product photo could not be saved.' }
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    return { error: 'The product photo could not be saved.' }
  }
  let bytes: Uint8Array | null
  try {
    bytes = await readCappedBytes(response)
  } catch {
    return { error: 'The product photo could not be saved.' }
  }
  if (!bytes) return { error: 'The product photo is too large to save.' }
  const detected = imageType(bytes)
  if (!detected) return { error: 'The product photo is not a JPEG, PNG, or WebP.' }
  return { bytes, ...detected }
}

/** The first of the page's photos that downloads as a JPEG, PNG or WebP, copied into video storage. */
async function storeProductPhoto(userId: string, imageUrls: string[]): Promise<{ url: string } | { error: string }> {
  if (!imageUrls.length) return { error: 'This page has no product photo we can save. Upload a product photo instead.' }
  let photo: Awaited<ReturnType<typeof downloadPhoto>> = { error: 'The product photo could not be saved.' }
  const deadline = Date.now() + PHOTO_BUDGET_MS
  for (const imageUrl of imageUrls.slice(0, 4)) {
    const remaining = deadline - Date.now()
    if (remaining < 1_000) break
    photo = await downloadPhoto(imageUrl, Math.min(PHOTO_ATTEMPT_MS, remaining))
    if (!('error' in photo)) break
  }
  if ('error' in photo) return photo
  const { bytes, mime, ext } = photo
  const storagePath = productStoragePath(userId, ext)
  if (!storagePath) return { error: 'The product photo could not be saved.' }
  const service = await createServiceClient()
  const { error } = await service.storage.from(BUCKET).upload(storagePath, bytes, {
    contentType: mime,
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
  const startedAt = Date.now()
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

    const body = await request.json().catch(() => null) as { url?: unknown } | null
    const url = withoutCredentials(typeof body?.url === 'string' ? body.url.trim() : '')
    if (!url) return NextResponse.json({ error: 'Paste a product link.' }, { status: 400 })

    const rateLimit = checkRateLimit(`ai-videos:ugc-brief:${user.id}`, 8, 60_000)
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: `Too many page reads. Try again in ${rateLimit.retryAfterSec} seconds.` },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSec) } },
      )
    }

    // ENG-1188 — a shop that walls off servers (401/403/418/429) is read once more through Apify
    // (about $0.002, capped at $0.05), then Jina's free tier. No workspace here: the cost row is the user's.
    const service = await createServiceClient()
    const pageReader = createPastedLinkPageReader({ service, workspaceId: null, actorUserId: user.id }, 'ugc_link_page_read')
    // ENG-1194 — kept so the product photo reuses this paid read instead of paying for another.
    let paidRead: ProxiedPageRead | null = null
    const blockedPageReader = { ...pageReader, read: async (pageUrl: string) => (paidRead = await pageReader.read(pageUrl)) }
    // ENG-1261 — also when the shop answers with an empty JavaScript page (Shopee).
    // ENG-1188 — and when the shop does not answer in time (Sports Direct).
    const read = await readOperatorUrl(url, {
      trust: 'search',
      productPage: true,
      blockedPageReader,
      timeoutMs: DIRECT_READ_TIMEOUT_MS,
      deadlineAt: Date.now() + READ_BUDGET_MS,
    })
    if (!read.ok) {
      return NextResponse.json({ error: ugcReadFailureMessage(read.reason, read.directReason) }, { status: 422 })
    }
    const excerpt = read.source.excerpt?.trim() ?? ''
    if (!excerpt) {
      return NextResponse.json({ error: ugcReadFailureMessage('empty_body') }, { status: 422 })
    }

    // Read beside the script, so the size adds no wait. It never throws: no size means "type it".
    const productSize = readProductSize(read.url, excerpt)
    // Found beside the script too; it is only downloaded and stored once the script is written.
    const productPhotos = findProductPhotos(read.url, paidRead, blockedPageReader.read)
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
    if (!brief && Date.now() - startedAt < REPAIR_LATEST_MS) {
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

    const photo = await storeProductPhoto(user.id, await productPhotos)
    return NextResponse.json({
      brief,
      productPhotoUrl: 'url' in photo ? photo.url : null,
      productPhotoError: 'error' in photo ? photo.error : null,
      productSize: await productSize,
    })
  } catch {
    return NextResponse.json({ error: 'The product page could not be read. Nothing was charged.' }, { status: 500 })
  }
}
