import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { DIRECTION_NOTE_MAX_CHARS } from '@/lib/clients/master-lens-generator'
import {
  applyReonboarding,
  REONBOARDING_PARTS,
  type ReonboardingPart,
} from '@/lib/clients/reonboarding'

/**
 * POST /api/clients/[workspaceId]/reonboard — ENG-562.
 *
 * A live client changed direction. Rebuild the parts staff ticked, leave everything else exactly
 * as it is, and keep every version being replaced.
 *
 * ─── Staff only, and not the usual owner-or-staff ───
 *
 * `createStaffWorkspaceSession`, NOT `resolveWorkspaceActor`. The latter resolves creator-OR-staff,
 * which is the right answer nearly everywhere in this codebase and the wrong one here: this
 * replaces a client's brand voice, and for v1 a client must not be able to reach it at all
 * (ENG-561, decision 6). The distinction is easy to lose because the two helpers take the same
 * arguments and return the same-shaped session.
 *
 * ─── Serialised per workspace ───
 *
 * The same advisory lock the master-lens generate route uses, keyed on the same workspace with a
 * different op. Two concurrent direction changes would each snapshot the other's half-written
 * state as their "before", which is precisely the record that has to be trustworthy.
 *
 * Body: `{ parts: ('voice'|'rules'|'look')[], mode: 'quick'|'interview', directionNote?: string }`
 *
 * 200 → `{ status, outcomes, reonboardingId }` — including `status: 'partial'`, which is a real
 *        answer and not an error: some parts landed and the body says which.
 * 400 → the body is not a valid request (no parts, a quick change with no note, …)
 * 401 → not authenticated
 * 403 → not staff, or the workspace is missing / archived
 * 409 → `{ error: 'reonboard_in_progress' }` — another direction change is already running
 * 422 → the workspace is not live, so there is nothing to re-onboard
 */
export const maxDuration = 300

const bodySchema = z
  .object({
    parts: z
      .array(z.enum(REONBOARDING_PARTS))
      .min(1, 'Choose at least one part to rebuild')
      .transform((parts) => Array.from(new Set(parts)) as ReonboardingPart[]),
    mode: z.enum(['quick', 'interview']),
    // The cap is stated on the dialog too, and both read this one constant. A limit the schema
    // enforces and the screen never mentions is how an operator meets a validation error for a
    // rule nobody told them about.
    directionNote: z.string().trim().max(DIRECTION_NOTE_MAX_CHARS).optional(),
  })
  .refine((body) => body.mode !== 'quick' || (body.directionNote?.length ?? 0) > 0, {
    message: 'Describe what is changing, or re-run the interview instead',
    path: ['directionNote'],
  })

type Params = { params: Promise<{ workspaceId: string }> }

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

  let parsed: z.infer<typeof bodySchema>
  try {
    parsed = bodySchema.parse(await req.json())
  } catch (err) {
    const issue = err instanceof z.ZodError ? err.issues[0]?.message : null
    return NextResponse.json(
      { error: 'invalid_request', detail: issue ?? 'The request body could not be read' },
      { status: 400 },
    )
  }

  const workspace = session.workspace as {
    name: string
    am_user_id: string | null
    editorial_owner_name: string | null
    interview_date: string | null
    primary_beats: string[] | null
    next_refresh_due: string | null
    onboarding_status: string | null
  }

  // Re-onboarding is for a LIVE client. A workspace still in onboarding has the seven-screen
  // sequence itself in front of it, which does this job properly and is not finished yet; running
  // a "change of direction" over a half-built brand would replace documents that were never
  // agreed in the first place.
  if (!isWorkspaceUnlocked(workspace.onboarding_status)) {
    return NextResponse.json(
      {
        error: 'not_live',
        detail: 'This workspace has not finished onboarding yet — finish that first.',
      },
      { status: 422 },
    )
  }

  // Resolve the AM's display name for the lens synthesis footer, exactly as the generate route
  // does. Best-effort: a missing name is a metadata footer that says "unknown", not a refusal.
  let amName: string | null = null
  if (workspace.am_user_id) {
    const { data: pub } = await session.client
      .from('publishers')
      .select('name, display_name')
      .eq('id', workspace.am_user_id)
      .maybeSingle()
    const row = pub as { name: string | null; display_name: string | null } | null
    if (row) amName = row.display_name ?? row.name ?? null
  }

  let sampleCount = 0
  const { data: interviewRow } = await session.client
    .from('client_interviews')
    .select('captured_answers')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const captured = (interviewRow as { captured_answers: Record<string, unknown> | null } | null)
    ?.captured_answers
  if (captured && typeof captured === 'object') {
    const v = (captured as Record<string, unknown>).sample_count
    if (typeof v === 'number') sampleCount = v
  }

  const lockKey = hashLockKey(`${workspaceId}:reonboard:apply`)
  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    const result = await applyReonboarding(session.client, {
      workspaceId,
      workspaceName: workspace.name,
      actorUserId: user.id,
      parts: parsed.parts,
      mode: parsed.mode,
      directionNote: parsed.directionNote ?? null,
      amUserId: workspace.am_user_id,
      clientMetadata: {
        publication_name: workspace.name,
        editorial_owner_name: workspace.editorial_owner_name ?? null,
        interview_date: workspace.interview_date ?? null,
        am_name: amName,
        sample_count: sampleCount,
        primary_beats: workspace.primary_beats ?? [],
        next_refresh_due: workspace.next_refresh_due ?? null,
      },
    })

    return NextResponse.json(result, { status: 200 })
  })

  if (!locked.acquired) {
    return NextResponse.json({ error: 'reonboard_in_progress' }, { status: 409 })
  }
  return locked.result
}
