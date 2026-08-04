import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'

type Params = { params: Promise<{ workspaceId: string }> }

/**
 * GET /api/clients/[workspaceId]/learning/rules
 */
export async function GET(_req: NextRequest, { params }: Params) {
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

  const { data: rules, error } = await session.client
    .from('workspace_learning_rules')
    .select(`
      id,
      status,
      rule_text,
      origin_reason,
      failure_signature,
      content_output_id,
      created_by,
      created_at,
      resolved_by,
      resolved_at
    `)
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(100)

  if (error) {
    console.error('[learning/rules] list error:', error.message)
    // 42P01 = undefined_table — the ENG-39 migration was never auto-applied (hand-run only).
    // Surface a specific signal so operators don't confuse a missing DDL with an auth failure.
    const missingTable =
      error.code === '42P01' || /workspace_learning_rules/i.test(error.message)
    return NextResponse.json(
      {
        error: missingTable
          ? 'Learning rules table is missing — apply supabase/migrations/20260726_workspace_learning_loop.sql'
          : 'Failed to load rules',
      },
      { status: 500 },
    )
  }

  return NextResponse.json({ rules: rules ?? [] })
}
