import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAutomation, listAutomations } from '@/lib/automation/manage'

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const workspaceId = new URL(request.url).searchParams.get('workspace_id')
    return await listAutomations({
      userId: user.id,
      userClient: supabase,
      workspaceId,
    })
  } catch (error) {
    console.error('Error in GET /api/automations:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    return await createAutomation({
      userId: user.id,
      userClient: supabase,
      body,
    })
  } catch (error) {
    console.error('Error in POST /api/automations:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
