import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { addNeverRepost, listNeverRepost, neverRepostInputSchema, removeNeverRepost } from '@/lib/editorial/never-repost'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * ENG-1172 — the brand's "never repost from" list (see `never-repost.ts`).
 *
 *   GET                         the list
 *   POST { platform, handle, reason? }   add one account
 *   DELETE { id }               remove one
 *
 * The workspace's owner or staff; an external reviewer is refused (review-only, ENG-925).
 */
export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string }> }

async function authorize(workspaceId: string, mutating: boolean) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) }
  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return { response: workspaceActorErrorResponse(actor) }
  if (mutating) {
    const denial = await forbidIfExternal(actor.client, user.id)
    if (denial) return { response: denial }
  }
  return { actor, userId: user.id }
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId, false)
  if ('response' in auth) return auth.response
  try {
    return NextResponse.json({ entries: await listNeverRepost(auth.actor.client, auth.actor.workspaceId) })
  } catch {
    return NextResponse.json({ error: 'The list could not be read. Try again.' }, { status: 503 })
  }
}

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId, true)
  if ('response' in auth) return auth.response
  const parsed = neverRepostInputSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Send a platform and an @handle.' }, { status: 400 })
  const added = await addNeverRepost(auth.actor.client, {
    workspaceId: auth.actor.workspaceId,
    platform: parsed.data.platform,
    handle: parsed.data.handle,
    reason: parsed.data.reason ?? null,
    addedBy: auth.userId,
  }).catch(() => null)
  if (!added) return NextResponse.json({ error: 'The account could not be saved. Try again.' }, { status: 503 })
  if (!added.ok) {
    return NextResponse.json(
      { error: added.reason === 'bad_handle' ? 'That is not an @handle. Type the account name, like @gulfnews.' : 'The list is full. Remove an account first.' },
      { status: 400 },
    )
  }
  return NextResponse.json({ entry: added.entry })
}

const deleteSchema = z.object({ id: z.string().uuid() }).strict()

export async function DELETE(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params
  const auth = await authorize(workspaceId, true)
  if ('response' in auth) return auth.response
  const parsed = deleteSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Say which entry to remove.' }, { status: 400 })
  const removed = await removeNeverRepost(auth.actor.client, auth.actor.workspaceId, parsed.data.id).catch(() => null)
  if (removed === null) return NextResponse.json({ error: 'The account could not be removed. Try again.' }, { status: 503 })
  return removed ? NextResponse.json({ removed: true }) : NextResponse.json({ error: 'That entry is not on the list.' }, { status: 404 })
}
