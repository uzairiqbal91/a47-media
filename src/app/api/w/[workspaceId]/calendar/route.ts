/**
 * GET /api/w/[workspaceId]/calendar?from=<ISO>&to=<ISO> — ENG-1073.
 *
 * The invited client's calendar for one window: planned, waiting, scheduled, published and failed
 * posts, plus the routine's posting times. The logic is `loadClientCalendar`; this file is the gate.
 *
 * ── Authorization ──
 *
 * `resolveWorkspaceActor` (owner, staff, or allowlisted for THIS workspace), then `assertCanReview`:
 * the calendar is part of the review surface, so it answers exactly the people who may review here.
 * A capability lookup that fails is a 503, never a pass.
 *
 * ── The window ──
 *
 * `from` and `to` are ISO instants, `from` inclusive and `to` exclusive. Anything missing, repeated,
 * unparseable, inverted or longer than 42 days is a 400: every read stays bounded whatever is asked.
 *
 * 200 → `ClientCalendarResponse`
 * 400 → `{ error: 'invalid_range' }`
 * 401 → not authenticated
 * 403 → not allowed on this workspace
 * 500 → the store failed
 * 503 → access could not be checked
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import { CLIENT_CALENDAR_MAX_RANGE_DAYS, loadClientCalendar } from '@/lib/workspace/client-calendar'
import { assertCanReview } from '@/lib/workspace/mc-capability-gates'
import {
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

const DAY_MS = 24 * 60 * 60 * 1000

/** One ISO instant from a single, non-repeated param, or null. */
function readInstant(values: string[]): Date | null {
  if (values.length !== 1) return null
  const raw = values[0].trim()
  // A date-time, not a bare number or a free-form string `Date` would happily guess at.
  if (!/^\d{4}-\d{2}-\d{2}T/.test(raw)) return null
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  const refused = await assertCanReview(actor.client, user.id, workspaceId)
  if (refused) return refused

  const from = readInstant(req.nextUrl.searchParams.getAll('from'))
  const to = readInstant(req.nextUrl.searchParams.getAll('to'))
  if (!from || !to || to.getTime() <= from.getTime() || to.getTime() - from.getTime() > CLIENT_CALENDAR_MAX_RANGE_DAYS * DAY_MS) {
    return NextResponse.json({ error: 'invalid_range' }, { status: 400 })
  }

  try {
    const calendar = await loadClientCalendar(actor.client, workspaceId, from.toISOString(), to.toISOString())
    return NextResponse.json(calendar)
  } catch (err) {
    console.error('[client-calendar] load failed', { workspaceId, err })
    return NextResponse.json({ error: 'We could not load the calendar.' }, { status: 500 })
  }
}
