import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { runPreferenceNap, scanWorkspacePassiveNap } from '@/lib/chat-preferences/run-nap'
import {
  conversationBelongsToWorkspace,
  loadLatestWorkspaceConversationId,
  loadRecentUserMessages,
} from '@/lib/chat-preferences/store'
import { CHAT_PREFERENCE_NAP_KINDS } from '@/lib/chat-preferences/types'

type Params = { params: Promise<{ workspaceId: string }> }

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const bodySchema = z.strictObject({
  kind: z.enum(CHAT_PREFERENCE_NAP_KINDS).default('passive'),
  conversationId: z.string().uuid().optional(),
  dryRun: z.boolean().optional(),
  candidate: z.string().min(1).max(10_000).optional(),
})

/** Sequential Haiku per open thread. Cap is 20; 15s each worst case. */
export const maxDuration = 300

/**
 * POST /api/clients/[workspaceId]/chat-preferences/nap
 *
 * Staff-only force-run of the preference nap so we can check Memory without
 * waiting for the 10th chat message. Chat still does not wait; this is Config-only.
 * Passive with no conversationId scans every open thread (newest first).
 */
export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  if (!UUID_RE.test(workspaceId)) {
    return NextResponse.json({ error: 'Invalid workspace id' }, { status: 400 })
  }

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

  const parsed = bodySchema.safeParse(await req.json().catch(() => ({})))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const { kind, dryRun } = parsed.data
  const requestedConversationId = parsed.data.conversationId ?? null

  if (kind === 'passive' && !requestedConversationId) {
    try {
      const result = await scanWorkspacePassiveNap({
        workspaceId,
        actorUserId: user.id,
        dryRun: dryRun === true,
      })
      return NextResponse.json({ result })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nap failed'
      console.error('[chat-preferences] nap scan error:', message)
      return NextResponse.json({ error: 'Failed to run preference check' }, { status: 500 })
    }
  }

  let conversationId = requestedConversationId
  if (conversationId) {
    const owned = await conversationBelongsToWorkspace(session.client, {
      workspaceId,
      conversationId,
    })
    if (!owned) {
      return NextResponse.json({ error: 'Conversation not in this workspace' }, { status: 400 })
    }
  } else {
    conversationId = await loadLatestWorkspaceConversationId(session.client, workspaceId)
  }

  let userMessage = parsed.data.candidate?.trim() ?? ''
  if (!userMessage && conversationId) {
    const window = await loadRecentUserMessages(session.client, conversationId, 1)
    userMessage = window[0] ?? ''
  }
  if (!userMessage) {
    return NextResponse.json(
      { error: 'No chat messages yet. Send one in this workspace first.' },
      { status: 400 },
    )
  }

  try {
    const result = await runPreferenceNap({
      workspaceId,
      actorUserId: user.id,
      userMessage,
      conversationId,
      kind,
      dryRun: dryRun === true,
    })
    return NextResponse.json({ result, conversationId })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Nap failed'
    console.error('[chat-preferences] nap error:', message)
    return NextResponse.json({ error: 'Failed to run preference check' }, { status: 500 })
  }
}
