import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'
import { loadTodayView } from '@/lib/editorial/today-view'
import { storyThumbnails } from '@/lib/content/source-image'
import { readTodayDate, TODAY_DATE_PARAM } from '@/components/workspace/today/today-date-param'
import { storyPictureSource } from '@/components/workspace/today/story-picture'

/**
 * ENG-1486 (Today, layout A) — the thumbnail for each pick and backup on a day's card.
 *
 * Separate from `GET /today` on purpose: that route is polled every fifteen seconds and must stay a
 * database read, while a picture can mean fetching a publisher's page. The card asks here once per
 * plan and shows each thumbnail as it arrives; a story without one is laid out without it.
 *
 * The pages are taken from the PLAN, never from the request, so this cannot be pointed at an
 * arbitrary URL. Same gate as `GET /today`.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

const PICTURED_KINDS = new Set(['pick', 'backup'])

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const raw = req.nextUrl.searchParams.getAll(TODAY_DATE_PARAM)
  const date = readTodayDate(raw.length > 1 ? raw : raw[0])

  try {
    const view = await loadTodayView(actor.client, { workspaceId, date })
    const pages = (view.today?.items ?? [])
      .filter((item) => PICTURED_KINDS.has(item.kind))
      .sort((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind === 'pick' ? -1 : 1))
      .map((item) => storyPictureSource(item.sources))
      .filter((url): url is string => Boolean(url))
    const pictures = await storyThumbnails(pages)
    return NextResponse.json({ pictures }, { headers: { 'Cache-Control': 'private, max-age=600' } })
  } catch (err) {
    console.error('[today] pictures failed', { workspaceId, err })
    return NextResponse.json({ pictures: {} })
  }
}
