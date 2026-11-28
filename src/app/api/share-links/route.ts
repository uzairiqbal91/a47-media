/**
 * ENG-2465 (ENG-1203 step 1): the owner's switch for "Anyone with the link".
 * GET  ?videoId= | ?imageId=   → the live link of that creation (or null) and the live-link count.
 * POST { videoId } | { imageId } → turn the link on (the live one, or a new code).
 * The owner is always the signed-in person; the request never names one.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { readShareState, shareTargetFrom, turnShareLinkOn } from '@/lib/share-links/owner'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'private, no-store' }

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const params = req.nextUrl.searchParams
  const target = shareTargetFrom({ videoId: params.get('videoId') ?? undefined, imageId: params.get('imageId') ?? undefined })
  if (!target) return NextResponse.json({ error: 'Give one videoId or imageId' }, { status: 400 })

  try {
    const service = await createServiceClient()
    return NextResponse.json(await readShareState(service, user.id, target), { headers: NO_STORE })
  } catch (error) {
    console.error('[share-links] state read failed', { userId: user.id, error })
    return NextResponse.json({ error: 'Could not read the link. Try again.' }, { status: 503 })
  }
}

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null) as { videoId?: unknown; imageId?: unknown } | null
  const target = body ? shareTargetFrom(body) : null
  if (!target) return NextResponse.json({ error: 'Give one videoId or imageId' }, { status: 400 })

  try {
    const service = await createServiceClient()
    // Review-only Mission Control people may not make anything public (ENG-925). Guests stay
    // refused with GUEST_OWN_ACCOUNT_ENABLED too: a public link is publishing.
    const denial = await forbidIfExternal(service, user.id)
    if (denial) return denial

    const result = await turnShareLinkOn(service, user.id, target)
    if (result.status === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (result.status === 'refused') {
      return NextResponse.json({ error: result.message, code: `share_link_${result.reason}` }, { status: 409, headers: NO_STORE })
    }
    if (result.created) console.info('[share-links] link on', { linkId: result.link.id, ownerId: user.id, kind: target.kind, itemId: target.id })
    return NextResponse.json({ link: result.link, created: result.created }, { status: result.created ? 201 : 200, headers: NO_STORE })
  } catch (error) {
    console.error('[share-links] turn on failed', { userId: user.id, error })
    return NextResponse.json({ error: "Couldn't turn the link on. Check your connection and try again." }, { status: 503 })
  }
}
