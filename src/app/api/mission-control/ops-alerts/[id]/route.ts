/**
 * PATCH /api/mission-control/ops-alerts/[id] — ack/resolve an ops alert (U14, R16).
 *
 * Staff-only, mirroring the Mission Control loaders: verify `is_staff` first, then mutate via the
 * service client (the table has no `authenticated` write grant by design). Manual-only resolution in
 * v1 — a still-firing alert's `last_seen_at` keeps refreshing via the dedupe upsert, so staleness of
 * an acked-but-unfixed alert stays visible.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'

type RouteParams = { params: Promise<{ id: string }> }

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: isStaff, error: staffErr } = await service.rpc('is_staff', { uid: user.id })
  if (staffErr) return NextResponse.json({ error: 'Staff check failed' }, { status: 500 })
  if (isStaff !== true) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = (await req.json().catch(() => ({}))) as { action?: unknown }
  const action = body.action === 'ack' || body.action === 'resolve' ? body.action : null
  if (!action) return NextResponse.json({ error: 'action must be "ack" or "resolve"' }, { status: 400 })

  // Review F7 — status preconditions, CAS-style: ack only moves open→acked; resolve only moves
  // open|acked→resolved. A request against a row in any other state matches zero rows and answers
  // 409 with the row's current status, instead of silently rewriting history (e.g. an ack racing a
  // resolve must not un-resolve the alert). ack also nulls resolved_* so the row can never carry a
  // stale resolution while not resolved.
  const updates: Record<string, unknown> =
    action === 'ack'
      ? { status: 'acked', resolved_by: null, resolved_at: null }
      : { status: 'resolved', resolved_by: user.id, resolved_at: new Date().toISOString() }

  let query = service.from('ops_alerts').update(updates).eq('id', id)
  query = action === 'ack' ? query.eq('status', 'open') : query.in('status', ['open', 'acked'])

  const { data: updated, error } = await query.select('id, status').maybeSingle()
  if (error) return NextResponse.json({ error: 'Failed to update alert' }, { status: 500 })
  if (!updated) {
    // Zero rows: either the alert is gone (404) or it is in a state the action does not apply to (409).
    const { data: current } = await service.from('ops_alerts').select('id, status').eq('id', id).maybeSingle()
    if (!current) return NextResponse.json({ error: 'Alert not found' }, { status: 404 })
    return NextResponse.json(
      { error: `Cannot ${action} an alert in status "${current.status}"`, status: current.status },
      { status: 409 },
    )
  }

  return NextResponse.json({ success: true, id: updated.id, status: updated.status })
}
