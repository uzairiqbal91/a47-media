/**
 * ENG-1526 — the knowledge brief. GET: the current version, its history and whether a build is
 * running (`?version=<id>` returns one old version's text). POST `{ action: 'rebuild' }`: rebuild
 * now, after the response (one paid model call, ~5–20¢). PUT `{ bodyMd, basedOnVersion }`: save a
 * person's own wording as a new version. Owner and staff only (`authorizeShelf`).
 */
import { after, NextRequest, NextResponse } from 'next/server'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { authorizeShelf, shelfErrorResponse } from '@/lib/knowledge/shelf-access'
import { BUILD_BUDGET_MS, buildBrief, loadBriefVersion, loadBriefView, saveEditedBrief } from '@/lib/knowledge/knowledge-brief'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
// A rebuild runs after the response: up to 150 s for the model, plus reading and saving.
export const maxDuration = 300

/** Rebuilds a person may ask for per hour: each is a paid model call. */
const MAX_REBUILDS_PER_HOUR = 10
const HOUR_MS = 60 * 60 * 1000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  try {
    const versionId = req.nextUrl.searchParams.get('version')
    if (versionId) {
      const version = UUID.test(versionId) ? await loadBriefVersion(access.client, access.workspaceId, versionId) : null
      return version ? NextResponse.json({ version }) : NextResponse.json({ error: 'That version is not in this brief\'s history.' }, { status: 404 })
    }
    return NextResponse.json(await loadBriefView(access.client, access.workspaceId))
  } catch (e) {
    return shelfErrorResponse(e)
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const startedAt = Date.now()
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (body?.action !== 'rebuild') return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })

  const limit = checkRateLimit(`knowledge-brief-rebuild:${access.actorUserId}`, MAX_REBUILDS_PER_HOUR, HOUR_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: `Too many rebuilds — try again in ${Math.ceil(limit.retryAfterSec / 60)} minutes.` },
      { status: 429, headers: { 'retry-after': String(limit.retryAfterSec) } },
    )
  }
  try {
    const view = await loadBriefView(access.client, access.workspaceId)
    if (view.building) return NextResponse.json({ building: true }, { status: 202 })
    after(async () => {
      // `manual`: a person asked, so this may replace a person's edit (it stays in the history).
      const outcome = await buildBrief(access.client, { workspaceId: access.workspaceId, actorUserId: access.actorUserId, clientName: access.workspace.name, manual: true }, { deadline: startedAt + BUILD_BUDGET_MS })
      console.log('[knowledge-brief] rebuild asked for', { workspaceId: access.workspaceId, ...outcome })
    })
    return NextResponse.json({ building: true }, { status: 202 })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}

export async function PUT(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const access = await authorizeShelf(workspaceId)
  if (!access.ok) return access.response
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  try {
    const saved = await saveEditedBrief(access.client, {
      workspaceId: access.workspaceId,
      actorUserId: access.actorUserId,
      bodyMd: body?.bodyMd,
      basedOnVersion: body?.basedOnVersion,
    })
    return NextResponse.json({ ...saved, view: await loadBriefView(access.client, access.workspaceId) })
  } catch (e) {
    return shelfErrorResponse(e)
  }
}
