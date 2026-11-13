import { NextRequest, NextResponse } from 'next/server'
import { quoteAdAutomation } from '@/lib/automation/output-type'
import { createClient } from '@/lib/supabase/server'

/** The per-run price for an ad automation. Nothing is saved. */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const params = request.nextUrl.searchParams
    const rawDuration = params.get('duration_sec')
    const quote = quoteAdAutomation({
      template: params.get('template'),
      style: params.get('style'),
      durationSec: rawDuration ? Number(rawDuration) : null,
    })
    if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
    return NextResponse.json({ line: quote.line, usage_cents: quote.usageCents })
  } catch (error) {
    console.error('Error in GET /api/automations/ad-quote:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
