import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export async function POST(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const body = await req.json()
  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY
  if (!HEYGEN_API_KEY) {
    console.error('[heygen/generate-video] HEYGEN_API_KEY not configured')
    return NextResponse.json({ error: 'Service unavailable' }, { status: 503 })
  }
  const url = 'https://api.heygen.com/v2/video/generate'

  const payload = {
    caption: false,
    video_inputs: [
      {
        character: {
          type: 'avatar',
          avatar_id: body.avatar,
          scale: 1,
          avatar_style: 'normal',
          expression: body.expression,
          talking_style: body.talking_style,
          offset: {
            x: Number(body.offset_x) || 0,
            y: Number(body.offset_y) || 0,
          }
        },
        voice: {
          type: 'text',
          input_text: body.script,
          voice_id: body.voice_id,
          emotion: body.emotion,
          speed: '1',
          pitch: String(body.pitch || '5'),
          duration: '1',
          locale: body.language,
        },
        background: {
          type: body.background_type || 'video',
          url: body.background || 'https://resource2.heygen.ai/video/df4ab89b0e1545058e5e70b59747cd66/original.mp4',
          play_style: 'freeze',
          fit: 'cover',
        },
      },
    ],
    dimension: {
      width: Number(body.width) || 1280,
      height: Number(body.height) || 720,
    },
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-api-key': HEYGEN_API_KEY,
      },
      body: JSON.stringify(payload),
    })

    const data = await response.json()

    if (!response.ok) {
      console.error('[heygen/generate-video] HeyGen API error:', data)
      const detail = data?.error?.detail || data?.error?.message || 'Failed to generate video'
      return NextResponse.json({ error: detail }, { status: response.status })
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('[heygen/generate-video] Error:', error)
    return NextResponse.json({ error: 'Failed to generate video' }, { status: 500 })
  }
}