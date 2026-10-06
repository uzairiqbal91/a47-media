import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { OutletNotAskedError, recordOutletTrust } from '@/lib/editorial/outlet-trust'
import { createClient } from '@/lib/supabase/server'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { resolveWorkspaceActor, workspaceActorErrorResponse } from '@/lib/workspace/resolve-workspace-actor'

/**
 * POST /api/w/[workspaceId]/today/outlet-trust — ENG-1070.
 *
 * The Today card's one-click answer to "can this website be trusted?" (Andre, 6 Oct 2026). The answer
 * holds for THIS workspace from now on, and is applied at once to every story waiting on the site:
 * yes releases a story with nothing else pending, no drops it. See `recordOutletTrust`.
 *
 * Creator or staff (`resolveWorkspaceActor`), never an external reviewer: trusting a source decides
 * what the newsroom may publish on its own.
 *
 * 200 → `{ released, dropped, updated }`
 * 400 → malformed body or host, or a site no story in this workspace waits on
 * 401 / 403 → not signed in / not allowed
 * 429 → over the per-user cap
 * 500 → the write failed
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Params = { params: Promise<{ workspaceId: string }> }

const HOST_RE = /^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/
const bodySchema = z
  .object({
    host: z.string().trim().toLowerCase().max(253).regex(HOST_RE),
    trusted: z.boolean(),
  })
  .strict()

/** Thirty answers a minute per person: far above any card, far below a loop. */
const TRUST_MAX_PER_WINDOW = 30
const TRUST_WINDOW_MS = 60_000

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  {
    const capabilityDenial = await forbidIfExternal(actor.client, user.id)
    if (capabilityDenial) return capabilityDenial
  }

  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'That is not a website we asked about.' }, { status: 400 })
  }

  const limit = checkRateLimit(`outlet-trust:${user.id}`, TRUST_MAX_PER_WINDOW, TRUST_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many answers at once — try again in a moment.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  try {
    const result = await recordOutletTrust(actor.client, {
      workspaceId,
      host: parsed.data.host,
      trusted: parsed.data.trusted,
      actorUserId: actor.actorUserId,
    })
    return NextResponse.json(result)
  } catch (err) {
    // Only a site the morning asked about may be answered (a trusted host counts for every rule here).
    if (err instanceof OutletNotAskedError) {
      return NextResponse.json({ error: 'That website was not asked about in this newsroom.' }, { status: 400 })
    }
    console.error('[outlet-trust] failed', err)
    return NextResponse.json({ error: 'Could not save your answer.' }, { status: 500 })
  }
}
