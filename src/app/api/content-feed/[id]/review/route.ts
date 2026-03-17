import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

type RouteParams = { params: Promise<{ id: string }> }

/**
 * POST /api/content-feed/[id]/review
 *
 * Approve or reject a content output.
 *
 * Body:
 *   action: 'approve' | 'reject'
 *   rejection_reason?: string (required when action is 'reject')
 */
export async function POST(req: NextRequest, { params }: RouteParams) {
  const { id } = await params
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const { action, rejection_reason } = body

  if (!action || !['approve', 'reject'].includes(action)) {
    return NextResponse.json(
      { error: 'action must be "approve" or "reject"' },
      { status: 400 }
    )
  }

  if (action === 'reject' && (!rejection_reason || typeof rejection_reason !== 'string')) {
    return NextResponse.json(
      { error: 'rejection_reason is required when rejecting' },
      { status: 400 }
    )
  }

  // Fetch content output and verify workspace ownership via RLS
  const { data: contentOutput, error: fetchError } = await supabase
    .from('content_outputs')
    .select(`
      id, review_status, client_workspace_id,
      runs!inner (publisher_id)
    `)
    .eq('id', id)
    .single()

  if (fetchError || !contentOutput) {
    return NextResponse.json({ error: 'Content output not found' }, { status: 404 })
  }

  // Verify workspace ownership
  if (contentOutput.client_workspace_id) {
    const { data: workspace } = await supabase
      .from('client_workspaces')
      .select('id')
      .eq('id', contentOutput.client_workspace_id)
      .single()

    if (!workspace) {
      return NextResponse.json({ error: 'Not authorized for this workspace' }, { status: 403 })
    }
  }

  // Update review status
  const updates: Record<string, unknown> = {
    review_status: action === 'approve' ? 'approved' : 'rejected',
    reviewed_by: user.id,
    reviewed_at: new Date().toISOString(),
  }

  if (action === 'reject') {
    updates.rejection_reason = rejection_reason
  }

  const { data: updated, error: updateError } = await supabase
    .from('content_outputs')
    .update(updates)
    .eq('id', id)
    .select('id, review_status, reviewed_by, reviewed_at, rejection_reason')
    .single()

  if (updateError) {
    return NextResponse.json({ error: updateError.message }, { status: 500 })
  }

  return NextResponse.json({ contentOutput: updated })
}
