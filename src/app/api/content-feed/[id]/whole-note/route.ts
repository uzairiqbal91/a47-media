import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { parseContentLog, readPieceLogSnapshot } from '@/lib/content/content-log'
import { FIX_LIMIT_MESSAGE, MAX_FIXES_PER_PIECE, fixCount, fixRunning, startStaffFixTurn } from '@/lib/content/staff-fix'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { isStaffActor, resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * POST /api/content-feed/[id]/whole-note — ENG-2040, the "Note for the whole post" box of the Fix
 * slides panel (Andre, 11 Nov: "make it shorter", "more punchy").
 *
 * The same engine as "Reject & fix it" (ENG-2009, `startStaffFixTurn`), without the reject: the agent
 * fixes this same piece from the note, the card says "Fixing — your note: …", and the piece comes back
 * to Review needed when the turn ends. Same rules: one fix at a time, at most MAX_FIXES_PER_PIECE.
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ id: string }> }

const bodySchema = z.object({ note: z.string().trim().min(3).max(4_000) })

export async function POST(request: NextRequest, { params }: Params) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Write a note of a few words for the whole post.' }, { status: 400 })

  const service = await createServiceClient()
  const { data: piece } = await service.from('content_outputs').select('id, client_workspace_id, is_current, review_status').eq('id', id).maybeSingle()
  const row = piece as { client_workspace_id?: string | null; is_current?: boolean | null; review_status?: string | null } | null
  const workspaceId = row?.client_workspace_id
  if (!row || !workspaceId) return NextResponse.json({ error: 'Post not found' }, { status: 404 })
  if (row.is_current === false) return NextResponse.json({ error: 'This is an earlier version of the post. Open the current one to send a note.' }, { status: 409 })
  if (row.review_status === 'published') return NextResponse.json({ error: 'This post is already published, so it cannot be changed from a note.' }, { status: 409 })
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  if (!(await isStaffActor(service, user.id))) {
    return NextResponse.json({ error: 'Only the A47 team can send a note for the whole post.' }, { status: 403 })
  }

  const log = parseContentLog((await readPieceLogSnapshot(service, id))?.contentLog)
  if (fixCount(log) >= MAX_FIXES_PER_PIECE) return NextResponse.json({ error: FIX_LIMIT_MESSAGE, code: 'fix_limit' }, { status: 409 })
  if (fixRunning(log)) return NextResponse.json({ error: 'A fix is still running on this post. Wait for it to come back.', code: 'fix_running' }, { status: 409 })

  const fix = await startStaffFixTurn({ client: service, requesterId: user.id, workspaceId, pieceId: id, note: parsed.data.note })
  if (!fix.started) {
    const message = fix.reason === 'limit'
      ? FIX_LIMIT_MESSAGE
      : fix.reason === 'busy'
        ? 'A fix is still running on this post. Wait for it to come back.'
        : 'The note could not be sent. Nothing was changed. Try again in a minute.'
    return NextResponse.json({ error: message }, { status: fix.reason === 'error' || fix.reason === 'no_log' ? 500 : 409 })
  }
  return NextResponse.json({ started: true, conversationId: fix.conversationId }, { status: 202 })
}
