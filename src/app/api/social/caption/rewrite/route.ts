/**
 * Return an authenticated caption draft to the composer. This route never publishes or writes the
 * draft; the operator reviews it, and the publish route later checks the exact approved text.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { rewriteCaptionToFit } from '@/lib/social/rewrite-caption'
import { VALID_SOCIAL_PLATFORMS } from '@/lib/social/posting-registry'
import { platformCaptionLimit } from '@/lib/social/fit-caption'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'

export const maxDuration = 30

/** Well past any platform's limit, and far short of a prompt-stuffing payload. */
const MAX_INPUT_CHARS = 20_000
const MAX_PRESERVE_FRAGMENTS = 8
const MAX_REWRITES_PER_MINUTE = 10

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const externalDenial = await forbidExternalUser(user.id)
  if (externalDenial) return externalDenial

  let payload: unknown
  try {
    payload = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const body = (payload ?? {}) as Record<string, unknown>
  // ENG-588 — no signed picture link (or its token) reaches the model: it goes as the stored pointer.
  const caption = typeof body.caption === 'string' ? durableDisplayLinks(body.caption) : ''
  const platform = typeof body.platform === 'string' ? body.platform.toLowerCase() : ''

  if (caption.trim() === '') {
    return NextResponse.json({ error: 'There is no caption to shorten.' }, { status: 400 })
  }
  if (caption.length > MAX_INPUT_CHARS) {
    return NextResponse.json({ error: 'That caption is too long to rewrite.' }, { status: 413 })
  }
  if (!VALID_SOCIAL_PLATFORMS.has(platform)) {
    return NextResponse.json({ error: 'Unknown platform.' }, { status: 400 })
  }

  // The composer may reserve space for sources, but callers cannot raise the platform's limit.
  const platformLimit = platformCaptionLimit(platform)
  const requested = typeof body.overrideLimit === 'number' ? body.overrideLimit : platformLimit
  if (!Number.isFinite(requested) || requested < 1) {
    return NextResponse.json({ error: 'Invalid character limit.' }, { status: 400 })
  }
  const overrideLimit = Math.min(Math.floor(requested), platformLimit)

  const preserveFragments = Array.isArray(body.preserveFragments)
    ? body.preserveFragments
        .filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
        .slice(0, MAX_PRESERVE_FRAGMENTS)
        .map((entry) => durableDisplayLinks(entry))
    : undefined

  const rateLimit = checkRateLimit(
    `social:caption-rewrite:${user.id}`,
    MAX_REWRITES_PER_MINUTE,
    60_000,
  )
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: `Too many caption rewrites. Try again in ${rateLimit.retryAfterSec} seconds.` },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSec) } },
    )
  }

  try {
    const result = await rewriteCaptionToFit({
      input: caption,
      platform,
      overrideLimit,
      preserveFragments,
    })
    return NextResponse.json(result)
  } catch (error) {
    console.error('Caption rewrite failed:', error)
    return NextResponse.json({ error: 'Could not rewrite the caption. Try again.' }, { status: 502 })
  }
}
