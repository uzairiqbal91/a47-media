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

  const updates: Record<string, unknown> =
    action === 'ack'
      ? { status: 'acked' }
      : { status: 'resolved', resolved_by: user.id, resolved_at: new Date().toISOString() }

  const { data: updated, error } = await service
    .from('ops_alerts')
    .update(updates)
    .eq('id', id)
    .select('id, status')
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'Failed to update alert' }, { status: 500 })
  if (!updated) return NextResponse.json({ error: 'Alert not found' }, { status: 404 })

  return NextResponse.json({ success: true, id: updated.id, status: updated.status })
}
