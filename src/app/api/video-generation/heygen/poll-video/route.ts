import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY
  if (!HEYGEN_API_KEY) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })

  try {
    const response = await fetch(
      `https://api.heygen.com/v1/video_status.get?video_id=${body.video_id}`,
      {
        method: 'GET',
        headers: { accept: 'application/json', 'x-api-key': HEYGEN_API_KEY },
      }
    )

    if (!response.ok) {
      console.error('[heygen/poll-video] HeyGen API error:', response.status)
      return NextResponse.json({ error: 'Failed to check video status' }, { status: response.status })
    }

    const data = await response.json()
    return NextResponse.json(data)
  } catch (error) {
    console.error('[heygen/poll-video] Error:', error)
    return NextResponse.json({ error: 'Failed to check video status' }, { status: 500 })
  }
}