/**
 * GET /api/w/[workspaceId]/today — ENG-533 (ENG-529 U3).
 *
 * Everything the Today page shows, in one snapshot: the routine, the day's plan and its lines, the
 * audit trail, what silence at the deadline would do, whether Instagram is connected, whether the
 * client's own feeds could be read, and the last seven cards.
 *
 * ── Authorization ──
 *
 * `resolveWorkspaceActor` — creator OR staff, the single workspace predicate. NOT the staff-only
 * helper: this is the client's own morning card and the client is the person it is for.
 *
 * NO `requireOnboarded`. This is a READ, and the O6 gate's own contract is that a workspace which
 * has not gone live must not be DRIVEN — read surfaces are not gated. Every WRITE on the sibling
 * routes carries the gate.
 *
 * ── Why the service client ──
 *
 * `editorial_routines`, `daily_plans`, `daily_plan_items` and `daily_plan_events` are all
 * `REVOKE ALL … FROM anon, authenticated`. A browser-session client raises Postgres 42501 rather
 * than returning an empty list, so the read runs on `actor.client` after the human is authorised.
 *
 * ── `?date=` ──
 *
 * `readTodayDate` fails closed: a repeated param, or anything that is not a real calendar date,
 * resolves to no date, which means TODAY. That is the safe direction — the live card, with a
 * deadline that may be an hour away, is the one thing a client must never be shown a stale
 * substitute for.
 *
 * 200 → the view (with `routine: null` when the client has no routine yet — a state, not an error)
 * 401 → not authenticated
 * 403 → not the workspace's creator and not staff
 * 500 → the store failed
 */

import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  isStaffActor,
  resolveWorkspaceActor,
  workspaceActorErrorResponse,
} from '@/lib/workspace/resolve-workspace-actor'
import { loadTodayView } from '@/lib/editorial/today-view'
import { readTodayDate, TODAY_DATE_PARAM } from '@/components/workspace/today/today-date-param'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

export async function GET(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) return workspaceActorErrorResponse(actor)

  // `searchParams.get` returns the FIRST of a repeated param. `getAll` is what lets the reader see
  // `?date=a&date=b` and refuse it, rather than silently picking one.
  const raw = req.nextUrl.searchParams.getAll(TODAY_DATE_PARAM)
  const date = readTodayDate(raw.length > 1 ? raw : raw[0])

  try {
    const view = await loadTodayView(actor.client, { workspaceId, date })
    // ENG-1072 — the Refresh button shows an owner their two a day; staff are not limited.
    const viewerIsStaff = actor.via === 'staff' || (await isStaffActor(actor.client, actor.actorUserId).catch(() => false))
    return NextResponse.json({ ...view, viewerIsStaff })
  } catch (err) {
    console.error('[today] view load failed', { workspaceId, err })
    return NextResponse.json({ error: 'Could not load today’s card.' }, { status: 500 })
  }
}
