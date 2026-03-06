import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function GET(req: Request): Promise<Response> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY
  if (!HEYGEN_API_KEY) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })

  const url = new URL(req.url)
  const token = url.searchParams.get('token') || ''

  try {
    const response = await fetch(
      `https://api.heygen.com/v1/video.list?limit=100${token ? `&token=${token}` : ''}`,
      {
        method: 'GET',
        headers: { accept: 'application/json', 'x-api-key': HEYGEN_API_KEY },
      }
    )

    if (!response.ok) {
      console.error('[heygen/get-videos] HeyGen API error:', response.status)
      return NextResponse.json({ error: 'Failed to fetch videos' }, { status: response.status })
    }

    const data = await response.json()
    return NextResponse.json(data)
  } catch (error) {
    console.error('[heygen/get-videos] Error:', error)
    return NextResponse.json({ error: 'Failed to fetch videos' }, { status: 500 })
  }
}
