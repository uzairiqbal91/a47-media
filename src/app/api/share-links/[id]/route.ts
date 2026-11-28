/**
 * ENG-2465: turn a share link off. The row stays disabled, so the code is dead for good; turning
 * the link on again makes a new code (Andre, 28 Nov). Only the signed-in owner's own link.
 * No review-only gate: turning off only takes access away, so someone who became review-only can
 * still close the links they made before.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { turnShareLinkOff } from '@/lib/share-links/owner'

export const dynamic = 'force-dynamic'

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  try {
    const service = await createServiceClient()
    const result = await turnShareLinkOff(service, user.id, id)
    if (result === 'not_found') return NextResponse.json({ error: 'Not found' }, { status: 404 })
    console.info('[share-links] link off', { linkId: id, ownerId: user.id })
    return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('[share-links] turn off failed', { userId: user.id, error })
    return NextResponse.json({ error: "Couldn't turn the link off. Try again." }, { status: 503 })
  }
}
