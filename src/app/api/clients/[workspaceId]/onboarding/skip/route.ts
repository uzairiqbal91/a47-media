import { NextRequest, NextResponse } from 'next/server'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { writeAuditLog } from '@/lib/clients/audit-log'

/**
 * POST /api/clients/[workspaceId]/onboarding/skip
 *
 * Build this client WITHOUT one of the optional brand sources — and take that back.
 *
 * ─── Why the board needed a second verb ───
 *
 * "Try again" is the right answer to a read that failed for a reason a retry can fix. It is a dead
 * end when the source cannot be read at all, and the board's `complete` — which is what renders the
 * receipt, which is the only surface that promotes a Master Lens to Definitive — requires every row
 * to be terminal. So a permanently-failing optional source is a permanent block on go-live, with
 * the only visible affordance being a button that reproduces the failure.
 *
 * A LinkedIn profile in the website field is the concrete case: LinkedIn answers every non-browser
 * request with HTTP 999, so no retry can ever succeed and no operator action could clear the row.
 *
 * ─── Both directions, one route ───
 *
 * `skip: false` is not an afterthought. A one-way skip would be a smaller copy of the trap this
 * closes: one wrong click and the row is terminal with nothing to press. The board renders
 * "Read it after all" on a skipped row for exactly this reason.
 *
 * Skipping does NOT touch `website_url`, and does not delete the failed runs. The read was
 * attempted and it failed; that history is true and other surfaces (the deep-research sweep) still
 * read the URL. What changes is only whether the board waits on it.
 *
 * Auth: staff via `createStaffWorkspaceSession` — the same gate as the retry it sits beside.
 *
 * 200 → `{ ok: true, skipped: string[] }`
 * 400 → `{ error: 'unknown_row' }`
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

export const maxDuration = 30

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * The optional sources, and ONLY those.
 *
 * Every other board row is a step this system performs for itself; skipping one would not mean
 * "we will go on without it", it would mean shipping a client with no voice. The set is also the
 * column's CHECK constraint, so a name that is not here is refused twice.
 */
const SKIPPABLE_ROWS = ['website', 'instagram'] as const

type SkippableRow = (typeof SKIPPABLE_ROWS)[number]

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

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

  const body = (await req.json().catch(() => ({}))) as { row?: unknown; skip?: unknown }
  const row = body.row
  if (typeof row !== 'string' || !(SKIPPABLE_ROWS as readonly string[]).includes(row)) {
    return NextResponse.json({ error: 'unknown_row' }, { status: 400 })
  }
  // Absent means skip. The un-skip is the deliberate case and says so.
  const skip = body.skip !== false

  // Read directly, NOT from `session.workspace`: the staff client's workspace select is a fixed
  // column list that does not carry this one, and reading it off that object would silently hand
  // back `undefined` — which `readSkipped` turns into an empty set, so un-skipping one source
  // would wipe the other. Same reason the guideline regeneration reads `sample_inputs` itself.
  const { data: stored, error: readError } = await session.client
    .from('client_workspaces')
    .select('skipped_brand_sources')
    .eq('id', workspaceId)
    .maybeSingle()

  if (readError) {
    console.error('[onboarding-skip] could not read the current decisions', {
      workspaceId,
      error: readError.message,
    })
    return NextResponse.json({ error: 'Could not save that.' }, { status: 500 })
  }

  const current = readSkipped(
    (stored as { skipped_brand_sources?: unknown } | null)?.skipped_brand_sources,
  )
  const next = new Set(current)
  if (skip) next.add(row as SkippableRow)
  else next.delete(row as SkippableRow)

  // Written as a whole set rather than an array append, so two operators clicking at once converge
  // on the same membership instead of duplicating an entry past the CHECK's containment test.
  const skipped = [...next].sort()

  const { error } = await session.client
    .from('client_workspaces')
    .update({ skipped_brand_sources: skipped, updated_by: user.id })
    .eq('id', workspaceId)

  if (error) {
    console.error('[onboarding-skip] could not record the decision', {
      workspaceId,
      row,
      skip,
      error: error.message,
    })
    return NextResponse.json({ error: 'Could not save that.' }, { status: 500 })
  }

  // A skip is a judgement a person made about what this client's voice is built from, and the
  // brand kit will be visibly thinner for it. It belongs in the same log as the other decisions
  // about this workspace, not only in a column someone would have to know to look at.
  await writeAuditLog(session.client, {
    workspaceId,
    field: 'onboarding_source_skipped',
    oldValue: current,
    newValue: skipped,
    changedByUserId: user.id,
  }).catch(() => {})

  return NextResponse.json({ ok: true, skipped })
}

function readSkipped(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}
