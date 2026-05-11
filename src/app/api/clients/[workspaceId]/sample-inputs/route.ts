import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'

/**
 * PUT /api/clients/[workspaceId]/sample-inputs
 *
 * Persists the draft writing samples the AM is composing in SampleStep so
 * a page reload doesn't blank them. Auto-saved (debounced) from the client.
 *
 * Body: `{ sample_inputs: string[] }`
 *
 * 200 → `{ ok: true }`
 * 400 → invalid body shape
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 *
 * Not version-locked: the SQL trigger `increment_client_workspace_version`
 * treats sample_inputs as a draft-tier column and does NOT bump version when
 * only sample_inputs changes (see 20260512_skip_version_bump_on_sample_inputs_only).
 * That keeps editorial-metadata optimistic locking honest.
 */

type Params = { params: Promise<{ workspaceId: string }> }

const MAX_SAMPLES = 10
const MAX_SAMPLE_CHARS = 100_000

export async function PUT(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 }
    )
  }

  const body = (await req.json().catch(() => ({}))) as {
    sample_inputs?: unknown
  }

  if (!Array.isArray(body.sample_inputs)) {
    return NextResponse.json(
      { error: 'sample_inputs must be an array of strings' },
      { status: 400 }
    )
  }
  if (body.sample_inputs.length > MAX_SAMPLES) {
    return NextResponse.json(
      { error: `sample_inputs may have at most ${MAX_SAMPLES} entries` },
      { status: 400 }
    )
  }
  for (let i = 0; i < body.sample_inputs.length; i++) {
    const s = body.sample_inputs[i]
    if (typeof s !== 'string') {
      return NextResponse.json(
        { error: `sample_inputs[${i}] must be a string` },
        { status: 400 }
      )
    }
    if (s.length > MAX_SAMPLE_CHARS) {
      return NextResponse.json(
        {
          error: `sample_inputs[${i}] exceeds ${MAX_SAMPLE_CHARS} characters`,
        },
        { status: 400 }
      )
    }
  }

  const { error } = await session.client
    .from('client_workspaces')
    .update({ sample_inputs: body.sample_inputs, updated_by: user.id })
    .eq('id', workspaceId)

  if (error) {
    return NextResponse.json(
      { error: 'Failed to save sample inputs', detail: error.message },
      { status: 500 }
    )
  }

  return NextResponse.json({ ok: true })
}
