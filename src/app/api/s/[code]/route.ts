/**
 * ENG-2465 (ENG-1203 step 1): what a signed-out visitor gets for a share code. No login.
 *
 * The code is the only input. It is checked on every call and turns into ONE short-lived signed
 * file of the one creation its link names, plus a fixed list of fields (never the prompt, model,
 * owner or any other creation). Every refusal is the same 404, whatever the reason. Nothing is
 * cached, so turning a link off works on the next visit; a file already signed lasts at most its
 * 10 (video) or 5 (picture) minutes.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { checkRateLimit } from '@/lib/api/rate-limit'
import { resolveShareLink } from '@/lib/share-links/resolve'

export const dynamic = 'force-dynamic'

const HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
}

/** Per server instance only; the Vercel firewall rule on /s/* comes with step 4. */
const VISITS_PER_MINUTE = 60

function visitorKey(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return forwarded || req.headers.get('x-real-ip') || 'unknown'
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const limit = checkRateLimit(`share-visit:${visitorKey(req)}`, VISITS_PER_MINUTE, 60_000)
  if (!limit.allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { ...HEADERS, 'Retry-After': String(limit.retryAfterSec) } })
  }

  const { code } = await params
  try {
    const item = await resolveShareLink(await createServiceClient(), code)
    if (!item) return NextResponse.json({ error: "This link isn't available" }, { status: 404, headers: HEADERS })
    return NextResponse.json(item, { headers: HEADERS })
  } catch (error) {
    console.error('[share-links] visit lookup failed', { error })
    return NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 503, headers: HEADERS })
  }
}
