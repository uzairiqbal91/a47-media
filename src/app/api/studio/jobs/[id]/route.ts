import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { cancelJob, drainQueue } from '@/lib/studio/queue'
import { getJob } from '@/lib/studio/views'

// Room for a started paid submit to finish and record its request id; new rows stop at 20 s.
export const maxDuration = 300

type Params = { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, { params }: Params) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  const { id } = await params
  const job = await getJob(actor.service, id)
  if (!job) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  return NextResponse.json({ job })
}

/** Mark a result as seen (clears the sidebar badge for the person who made it). */
export async function PATCH(_req: NextRequest, { params }: Params) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  const { id } = await params
  await actor.service
    .from('studio_generations')
    .update({ viewed_at: new Date().toISOString() })
    .eq('id', id)
    .eq('created_by', actor.user.id)
    .is('viewed_at', null)
  return NextResponse.json({ ok: true })
}

/** Cancel: leaves the line at once, or asks Higgsfield to cancel while still queued there. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  const { id } = await params
  const { data: row } = await actor.service
    .from('studio_generations')
    .select('id, created_by, status, higgsfield_request_id')
    .eq('id', id)
    .maybeSingle()
  if (!row) return NextResponse.json({ error: 'Not found.' }, { status: 404 })
  if (row.created_by !== actor.user.id && !actor.isAdmin) {
    return NextResponse.json({ error: 'Only the person who started it can cancel it.' }, { status: 403 })
  }
  const cancelled = await cancelJob(actor.service, row)
  if (!cancelled) {
    return NextResponse.json({ error: 'Too late to cancel: Higgsfield is already rendering it.' }, { status: 409 })
  }
  try {
    await drainQueue(actor.service, { claimBudgetMs: 20_000 })
  } catch (err) {
    console.error('[studio] drain after cancel failed', err)
  }
  const job = await getJob(actor.service, id)
  return NextResponse.json({ job })
}
