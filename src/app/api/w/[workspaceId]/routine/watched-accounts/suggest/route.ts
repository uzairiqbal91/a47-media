import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { checkRateLimit } from '@/lib/api/rate-limit'
import { createClient } from '@/lib/supabase/server'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { forbidIfExternal } from '@/lib/workspace/mc-capability-gates'
import { loadWorkspaceBeat } from '@/lib/agent/workspace-beat-loader'
import { suggestWatchAccounts } from '@/lib/editorial/watch-list-suggestions'
import { WATCHED_ACCOUNT_PLATFORMS, WATCHED_ACCOUNTS_MAX } from '@/lib/editorial/types'

/**
 * POST /api/w/[workspaceId]/routine/watched-accounts/suggest — ENG-1025.
 *
 * The AI suggests accounts for the watch list (15–20 at setup; up to the room left under 25 for a
 * list that already exists). Suggestions only: the client ticks the ones they want, and ticking runs
 * the existing `watched-accounts/check` before anything is saved. One live-search call, so it is
 * rate limited per person.
 */

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 90

const SUGGEST_MAX_PER_WINDOW = 3
const SUGGEST_WINDOW_MS = 10 * 60_000

const bodySchema = z
  .object({
    audience: z.string().trim().max(300).default(''),
    region: z.string().trim().max(40).default(''),
    existing: z
      .array(z.object({ platform: z.enum(WATCHED_ACCOUNT_PLATFORMS), handle: z.string().trim().min(1).max(200) }))
      .max(WATCHED_ACCOUNTS_MAX)
      .default([]),
  })
  .strict()

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)
  const externalDenial = await forbidIfExternal(actor.client, user.id)
  if (externalDenial) return externalDenial

  const limit = checkRateLimit(`watched-account-suggest:${user.id}`, SUGGEST_MAX_PER_WINDOW, SUGGEST_WINDOW_MS)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Suggestions were asked for a moment ago — try again in a few minutes.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfterSec) } },
    )
  }

  let body: z.infer<typeof bodySchema>
  try {
    body = bodySchema.parse(await req.json())
  } catch {
    return NextResponse.json({ error: 'The request could not be read.' }, { status: 400 })
  }

  const room = WATCHED_ACCOUNTS_MAX - body.existing.length
  if (room <= 0) return NextResponse.json({ suggestions: [] })

  try {
    const beat = await loadWorkspaceBeat(actor.workspaceId, actor.client)
    const suggestions = await suggestWatchAccounts({
      beat,
      audience: body.audience || 'the brand’s readers',
      region: body.region || 'GLOBAL',
      existing: body.existing,
      want: Math.min(20, room),
    })
    return NextResponse.json({ suggestions })
  } catch (error) {
    console.error('[watched-accounts/suggest] failed', {
      workspaceId,
      error: error instanceof Error ? error.message : String(error),
    })
    return NextResponse.json({ error: 'Suggestions could not be made. Try again in a moment.' }, { status: 500 })
  }
}
