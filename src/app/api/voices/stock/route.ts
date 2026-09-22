import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import type { StockVoice } from '@/types/database'

/**
 * GET /api/voices/stock — List all stock voice samples from DB.
 * Public data (no auth required). Used by the wizard voice picker.
 *
 * Query params:
 *   ?provider=dashscope|elevenlabs — filter by TTS provider
 */
export async function GET(request: NextRequest) {
  try {
    const supabase = await createServiceClient()
  const provider = request.nextUrl.searchParams.get('provider')

    if (provider && provider !== 'dashscope') {
      return NextResponse.json({ error: 'Unsupported voice provider' }, { status: 400 })
    }

    let query = supabase
      .from('voice_samples')
      .select('voice_id, voice_label, slug, description, gender, public_url, provider, model')
      .eq('provider', 'dashscope')
      .order('voice_label', { ascending: true })

    const { data, error } = await query

    if (error) {
      console.error('[voices/stock] DB error:', error)
      return NextResponse.json({ error: 'Failed to fetch stock voices' }, { status: 500 })
    }

    return NextResponse.json({ voices: (data || []) as StockVoice[] })
  } catch (err) {
    console.error('[voices/stock] Error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
