import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { authorizeAutomationById } from '@/lib/automation/authorize-automation'
import { assertCanGenerate } from '@/lib/workspace/mc-capability-gates'

// POST - Toggle automation status (active/paused)
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Client-scoped: anyone authorized for the automation's workspace (creator OR staff) may toggle it.
    const auth = await authorizeAutomationById(id, user.id)
    if (!auth.ok) return auth.response
    
    // External Mission Control users are blocked. Regular creators and staff can.
    {
      const capabilityDenial = await assertCanGenerate(await createServiceClient(), user.id)
      if (capabilityDenial) return capabilityDenial
    }
    
    const { client } = auth

    // Get current status, the instruction, and the legacy completeness/lens-archive fields in one query.
    const { data: existing, error: fetchError } = await client
      .from('automations')
      .select(
        'status, selection_criteria, format_spec_id, lens_id, lenses (archived_at), client_workspaces (archived_at)',
      )
      .eq('id', id)
      .single()

    if (fetchError || !existing) {
      return NextResponse.json({ error: 'Automation not found' }, { status: 404 })
    }

    // Toggle status
    const newStatus = existing.status === 'active' ? 'paused' : 'active'

    // Validate the automation can actually run before (re)activating it. Agent-driven automations
    // (dashboard-consolidation Phase 2) run on a saved instruction + the workspace's own brand identity
    // — so a non-empty instruction is sufficient, and `format_spec_id`/`lens_id` are NULL by design.
    // Legacy article-selection automations still need a format + a live lens. Accept EITHER model so
    // both can be paused AND resumed (the old gate required format+lens, which permanently trapped
    // every new agent-driven automation in `paused` — there is no lens/format picker anymore).
    if (newStatus === 'active') {
      // An ARCHIVED workspace's automations stay off. The DB trigger (20260830_01) paused them at the
      // moment of archiving; without this, the toggle would hand that pause straight back — and the
      // scheduler's own archived-workspace filter would then leave the automation reading "active"
      // while never running, which is worse than refusing. Same shape as the archived-lens refusal below.
      const workspaceData = existing.client_workspaces as
        | { archived_at: string | null }
        | { archived_at: string | null }[]
        | null
      const workspaceRecord = Array.isArray(workspaceData) ? workspaceData[0] : workspaceData
      if (workspaceRecord?.archived_at) {
        return NextResponse.json(
          { error: 'Cannot activate: this client workspace has been archived. Unarchive the client first.' },
          { status: 400 }
        )
      }

      const instruction =
        typeof (existing.selection_criteria as { instruction?: unknown } | null)?.instruction === 'string'
          ? ((existing.selection_criteria as { instruction: string }).instruction).trim()
          : ''
      const hasLegacyPipeline = Boolean(existing.format_spec_id && existing.lens_id)

      if (!instruction && !hasLegacyPipeline) {
        return NextResponse.json(
          { error: 'Cannot activate: add an instruction for this automation before enabling it.' },
          { status: 400 }
        )
      }

      // Legacy-pipeline path only: the chosen House Lens must not be archived.
      if (!instruction && hasLegacyPipeline) {
        const lensData = existing.lenses as { archived_at: string | null } | { archived_at: string | null }[] | null
        const lensRecord = Array.isArray(lensData) ? lensData[0] : lensData
        if (lensRecord?.archived_at) {
          return NextResponse.json(
            { error: 'Cannot activate: the selected House Lens has been archived. Edit this automation to choose a different lens.' },
            { status: 400 }
          )
        }
      }
    }

    const { data: automation, error } = await client
      .from('automations')
      .update({
        status: newStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select(`
        *,
        format_specs (
          id,
          format,
          spec_name
        )
      `)
      .single()

    if (error) {
      console.error('Error toggling automation:', error)
      return NextResponse.json({ error: 'Failed to toggle automation' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      automation,
    })
  } catch (error) {
    console.error('Error in POST /api/automations/[id]/toggle:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
