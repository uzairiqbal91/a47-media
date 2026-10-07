import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { loadBillingStatus } from '@/lib/billing/status'

/** GET /api/billing (ENG-1143): the signed-in person's plan, extra usage and auto-reload settings. */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  try {
    return NextResponse.json(await loadBillingStatus(await createServiceClient(), user.id))
  } catch (error) {
    console.error('[billing] status failed:', error instanceof Error ? error.message : error)
    return NextResponse.json({ error: 'Failed to load billing' }, { status: 500 })
  }
}
