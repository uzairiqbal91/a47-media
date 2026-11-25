import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { studioSignedResponseUrl, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'
import { sniffAudio } from '@/lib/agent/chat-attachments'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export const maxDuration = 30

const BUCKET = 'ai_videos'
const MAX_FILE_SIZE = 15 * 1024 * 1024   // 15MB — DashScope audio limit
const ALLOWED_TYPES = ['audio/mpeg', 'audio/wav', 'audio/x-wav']
const EXT_MAP: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial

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

    // Validate file content via magic bytes — prevents MIME spoofing on public bucket
    const detectedType = sniffAudio(uint8Array)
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
