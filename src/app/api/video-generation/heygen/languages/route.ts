import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY
  if (!HEYGEN_API_KEY) {
    console.error('[heygen/languages] HEYGEN_API_KEY not configured')
    return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })
  }

  try {
    const response = await fetch('https://api.heygen.com/v2/voices/locales', {
      method: 'GET',
      headers: { accept: 'application/json', 'x-api-key': HEYGEN_API_KEY },
    })

    if (!response.ok) {
      console.error('[heygen/languages] HeyGen API error:', response.status)
      return NextResponse.json({ error: 'Failed to fetch languages' }, { status: response.status })
    }

    const data = await response.json()
    return NextResponse.json(data.data || {})
  } catch (error) {
    console.error('[heygen/languages] Error:', error)
    return NextResponse.json({ error: 'Failed to fetch languages' }, { status: 500 })
  }
}