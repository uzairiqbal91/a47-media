import { NextRequest, NextResponse } from 'next/server'
import { requireStudioStaff } from '@/lib/studio/auth'
import { loadSettings } from '@/lib/studio/queue'

/** The admin-only knobs: daily cap, per-person limit, assumed Higgsfield concurrency. */
export async function GET() {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  if (!actor.isAdmin) return NextResponse.json({ error: 'Admin only.' }, { status: 403 })
  return NextResponse.json(await loadSettings(actor.service))
}

export async function PUT(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error
  if (!actor.isAdmin) return NextResponse.json({ error: 'Admin only.' }, { status: 403 })

  let body: { dailyCapUsd?: unknown; perPersonMaxActive?: unknown; maxConcurrent?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  }
  const cap = Number(body.dailyCapUsd)
  const perPerson = Number(body.perPersonMaxActive)
  const concurrent = Number(body.maxConcurrent)
  if (!Number.isFinite(cap) || cap < 0 || cap > 10_000) return NextResponse.json({ error: 'Daily cap must be between $0 and $10,000.' }, { status: 400 })
  if (!Number.isInteger(perPerson) || perPerson < 1 || perPerson > 50) return NextResponse.json({ error: 'Per-person limit must be 1 to 50.' }, { status: 400 })
  if (!Number.isInteger(concurrent) || concurrent < 1 || concurrent > 100) return NextResponse.json({ error: 'Concurrency must be 1 to 100.' }, { status: 400 })

  const { error: updateError } = await actor.service
    .from('studio_settings')
    .update({
      daily_cap_usd: Math.round(cap * 100) / 100,
      per_person_max_active: perPerson,
      max_concurrent: concurrent,
      updated_by: actor.user.id,
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1)
  if (updateError) return NextResponse.json({ error: 'Could not save settings.' }, { status: 500 })
  return NextResponse.json(await loadSettings(actor.service))
}
