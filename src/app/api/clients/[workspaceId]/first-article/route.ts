import { NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'

/**
 * GET /api/clients/[workspaceId]/first-article — ENG-477.
 *
 * The article the onboarding turn produced, so the last screen can render it in place. Andre's
 * flow: *"that content would be generated on screen within this last page over here, where they can
 * see their generated content."*
 *
 * ─── Newest, and only if it is genuinely theirs ───
 *
 * Scoped to the workspace and ordered newest-first. During onboarding there is at most one article,
 * so "newest" and "the one we just wrote" are the same row — and after onboarding this route is not
 * used at all, so it cannot drift into being a general-purpose article reader that some other
 * screen quietly depends on.
 *
 * ─── The sources come from the stored row, never recomposed ───
 *
 * `news.sources` is what `selectCitedSurvivors` wrote when the article was written. Re-deriving
 * them here would be a second filter over the same evidence, free to disagree with the set the
 * writer actually cited — which is the exact defect ENG-170 closed.
 *
 * Auth: staff, same gate as the rest of onboarding.
 *
 * 200 → `{ article: { title, body, sources } | null }`
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 */

export const dynamic = 'force-dynamic'

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(_req: Request, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const { data } = await session.client
    .from('news')
    .select('title, content, sources, created_at')
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!data) return NextResponse.json({ article: null })

  const row = data as {
    title: string | null
    content: string | null
    sources: unknown
  }

  return NextResponse.json({
    article: {
      title: row.title ?? null,
      body: row.content ?? null,
      sources: readSources(row.sources),
    },
  })
}

/**
 * The cited sources, as a list of strings.
 *
 * The column is jsonb and has held more than one shape over its life — a bare array of urls, and an
 * array of objects carrying a url alongside a title. Both are read, and anything else yields an
 * empty list rather than throwing: a screen that renders the article without its sources is worse
 * than one that renders neither, but it is not a reason to fail the whole read.
 *
 * (A typed cast here is exactly what crashed the editorial guideline earlier in this branch — the
 * type said `string[]`, the row disagreed, and `.length` threw. Parsed, not cast.)
 */
function readSources(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => {
      if (typeof entry === 'string') return entry
      if (entry && typeof entry === 'object') {
        const url = (entry as { url?: unknown }).url
        if (typeof url === 'string') return url
      }
      return ''
    })
    .filter(Boolean)
    .slice(0, 12)
}
