import { NextRequest, NextResponse } from 'next/server';

export async function POST(req: NextRequest) {
  const body = await req.json();
  const HEYGEN_API_KEY = process.env.HEYGEN_API_KEY;
  const url = 'https://api.heygen.com/v2/video/generate';

  const payload = {
    caption: 'false',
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
            x: body.offset_x || 0,
            y: body.offset_y || 0,
          }
        },
        voice: {
          type: 'text',
          input_text: body.script,
          voice_id: body.voice_id,
          emotion: body.emotion,
          speed: '1',
          pitch: body.pitch || '5',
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
      width: body.width || 1280,
      height: body.height || 720,
    },
  };

  const headers = {
    accept: 'application/json',
    'content-type': 'application/json',
    'x-api-key': HEYGEN_API_KEY || '',
  };

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const error = await response.json();
    return NextResponse.json({ error: error?.error?.message || 'Failed to generate video' }, { status: response.status });
  }

  const data = await response.json();
  return NextResponse.json(data);
}