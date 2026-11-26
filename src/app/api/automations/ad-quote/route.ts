import { NextRequest, NextResponse } from 'next/server'
import { quoteAdAutomation, quoteStoryAutomation } from '@/lib/automation/output-type'
import { createClient } from '@/lib/supabase/server'

/** The per-run price for an ad or story automation. Nothing is saved. */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const params = request.nextUrl.searchParams
    const rawDuration = params.get('duration_sec')
    const durationSec = rawDuration ? Number(rawDuration) : null
    const story = params.get('story') === '1' || params.get('output_type') === 'story'
    const quote = story
      ? quoteStoryAutomation({ durationSec })
      : quoteAdAutomation({
          template: params.get('template'),
          style: params.get('style'),
          durationSec,
        })
    if (!quote.ok) return NextResponse.json({ error: quote.error }, { status: 400 })
    return NextResponse.json({ line: quote.line, usage_cents: quote.usageCents })
  } catch (error) {
    console.error('Error in GET /api/automations/ad-quote:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
