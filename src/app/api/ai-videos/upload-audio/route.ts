import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { studioSignedResponseUrl, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'

export const maxDuration = 30

const BUCKET = 'ai_videos'
const MAX_FILE_SIZE = 15 * 1024 * 1024   // 15MB — DashScope audio limit
const ALLOWED_TYPES = ['audio/mpeg', 'audio/wav', 'audio/x-wav']
const EXT_MAP: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
}

// Validate file content via magic bytes — prevents MIME spoofing on public bucket
function detectAudioType(buf: Uint8Array): string | null {
  if (buf.length < 12) return null
  // WAV: RIFF....WAVE
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x41 && buf[10] === 0x56 && buf[11] === 0x45) return 'audio/wav'
  // MP3: ID3 tag
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'audio/mpeg'
  // MP3: sync word (0xFF followed by 0xE0+ mask)
  if (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0) return 'audio/mpeg'
  return null
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    if (!file) return NextResponse.json({ error: 'No file provided' }, { status: 400 })

    if (!ALLOWED_TYPES.includes(file.type)) {
      return NextResponse.json({ error: 'File must be WAV or MP3.' }, { status: 400 })
    }

    if (file.size > MAX_FILE_SIZE) {
      return NextResponse.json({ error: 'File must be under 15 MB' }, { status: 400 })
    }

    const arrayBuffer = await file.arrayBuffer()
    const uint8Array = new Uint8Array(arrayBuffer)

    const detectedType = detectAudioType(uint8Array)
    if (!detectedType) {
      return NextResponse.json({ error: 'File content does not match a supported audio format' }, { status: 400 })
    }

    const serviceClient = await createServiceClient()
    const ext = EXT_MAP[detectedType] || 'mp3'
    const fileName = `${user.id}/uploads/audio-${Date.now()}.${ext}`

    const { error: uploadError } = await serviceClient.storage
      .from(BUCKET)
      .upload(fileName, uint8Array, { contentType: detectedType, upsert: false })

    if (uploadError) {
      console.error('[Upload Audio] Supabase upload failed:', uploadError.message)
      return NextResponse.json({ error: 'Failed to upload audio' }, { status: 500 })
    }

    return NextResponse.json({
      url: await studioSignedResponseUrl(serviceClient, BUCKET, fileName, VIDEO_SIGNED_TTL_SECONDS),
    })
  } catch (error) {
    console.error('[Upload Audio] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
