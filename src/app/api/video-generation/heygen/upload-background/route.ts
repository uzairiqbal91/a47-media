import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY
  if (!HEYGEN_API_KEY) return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })

  const formData = await req.formData()
  const file = formData.get('file') as File

  if (!file) {
    return NextResponse.json({ error: 'No file uploaded' }, { status: 400 })
  }

  try {
    const response = await fetch('https://upload.heygen.com/v1/asset', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'X-API-KEY': HEYGEN_API_KEY,
        'Content-Type': file.type,
      },
      body: file,
    })

    if (!response.ok) {
      console.error('[heygen/upload-background] HeyGen API error:', response.status)
      return NextResponse.json({ error: 'Failed to upload background' }, { status: response.status })
    }

    const data = await response.json()
    return NextResponse.json(data)
  } catch (error) {
    console.error('[heygen/upload-background] Error:', error)
    return NextResponse.json({ error: 'Failed to upload background' }, { status: 500 })
  }
}