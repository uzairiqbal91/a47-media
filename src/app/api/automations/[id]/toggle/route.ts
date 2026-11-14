import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { setAutomationStatus } from '@/lib/automation/manage'

/** Pause or resume. Omitting a target status flips the current one. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    const body = (await request.json().catch(() => null)) as { confirm_spend?: unknown } | null
    return await setAutomationStatus({
      userId: user.id,
      automationId: id,
      confirmSpend: body?.confirm_spend === true,
    })
  } catch (error) {
    console.error('Error in POST /api/automations/[id]/toggle:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
