import { NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { isHiggsfieldConfigured } from '@/lib/studio/higgsfield-client'
import { buildOverview } from '@/lib/studio/views'

export async function GET() {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  try {
    const overview = await buildOverview(actor.service, actor.user.id, actor.isAdmin, isHiggsfieldConfigured())
    return NextResponse.json(overview)
  } catch (err) {
    console.error('[studio] overview failed', err)
    return NextResponse.json({ error: 'Could not load Studio status.' }, { status: 500 })
  }
}
