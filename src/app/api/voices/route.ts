import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'
import { registerVoiceClone } from '@/lib/ai/dashscope-tts'

const MAX_AUDIO_SIZE = 10 * 1024 * 1024 // 10MB
const ALLOWED_MIME_TYPES = ['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'audio/webm', 'audio/x-wav', 'audio/aac']
const PREFERRED_NAME_REGEX = /^[a-zA-Z0-9_]{1,16}$/

/**
 * GET /api/voices — List user's cloned voices
 */
export async function GET() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { data, error } = await supabase
    .from('cloned_voices')
    .select('*')
    .eq('publisher_id', user.id)
    .order('created_at', { ascending: false })

  if (error) {
    console.error('[voices] GET error:', error)
    return NextResponse.json({ error: 'Failed to fetch voices' }, { status: 500 })
  }

  return NextResponse.json({ success: true, voices: data })
}

/**
 * POST /api/voices — Upload audio + register cloned voice with DashScope
 * Accepts multipart form data: audio (file), name (string), preferred_name (string), ref_text (string, optional)
 */
export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const formData = await request.formData()
    const audioFile = formData.get('audio') as File | null
    const name = formData.get('name') as string | null
    const preferredName = formData.get('preferred_name') as string | null
    const refText = formData.get('ref_text') as string | null

    // Validate required fields
    if (!audioFile) {
      return NextResponse.json({ error: 'Audio file is required' }, { status: 400 })
    }
    if (!name || name.trim().length === 0) {
      return NextResponse.json({ error: 'Voice name is required' }, { status: 400 })
    }
    if (!preferredName || !PREFERRED_NAME_REGEX.test(preferredName)) {
      return NextResponse.json(
        { error: 'preferred_name must be 1-16 characters: letters, digits, and underscores only' },
        { status: 400 }
      )
    }

    // Validate audio file
    if (audioFile.size > MAX_AUDIO_SIZE) {
      return NextResponse.json({ error: `Audio file must be under ${MAX_AUDIO_SIZE / 1024 / 1024}MB` }, { status: 400 })
    }
    const baseMime = audioFile.type.split(';')[0].trim()
    if (!ALLOWED_MIME_TYPES.includes(baseMime)) {
      return NextResponse.json(
        { error: `Unsupported audio format. Allowed: WAV, MP3, M4A, WEBM` },
        { status: 400 }
      )
    }

    // Read audio buffer
    const audioBuffer = Buffer.from(await audioFile.arrayBuffer())

    // Create DB row with 'registering' status
    const { data: voice, error: insertError } = await supabase
      .from('cloned_voices')
      .insert({
        publisher_id: user.id,
        name: name.trim(),
        preferred_name: preferredName,
        status: 'registering',
        ref_text: refText?.trim() || null,
      })
      .select()
      .single()

    if (insertError || !voice) {
      console.error('[voices] INSERT error:', insertError)
      return NextResponse.json({ error: 'Failed to create voice record' }, { status: 500 })
    }

    // Upload audio to Supabase storage
    const ext = audioFile.name.split('.').pop() || 'wav'
    const storagePath = `${user.id}/clones/${voice.id}/original.${ext}`

    const { error: uploadError } = await supabase.storage
      .from('voice-samples')
      .upload(storagePath, audioBuffer, {
        contentType: audioFile.type,
        upsert: true,
      })

    if (uploadError) {
      console.error('[voices] Upload error:', uploadError)
      // Clean up the DB row
      await supabase.from('cloned_voices').delete().eq('id', voice.id)
      return NextResponse.json({ error: 'Failed to upload audio file' }, { status: 500 })
    }

    // Register with DashScope
    try {
      const result = await registerVoiceClone({
        audioBuffer,
        mimeType: audioFile.type,
        preferredName,
        refText: refText?.trim() || undefined,
      })

      // Update DB with success
      const { error: updateError } = await supabase
        .from('cloned_voices')
        .update({
          dashscope_voice_id: result.voiceId,
          dashscope_model: result.targetModel,
          ref_audio_path: storagePath,
          status: 'ready',
          updated_at: new Date().toISOString(),
        })
        .eq('id', voice.id)

      if (updateError) {
        console.error('[voices] Update error:', updateError)
        return NextResponse.json({ error: 'Voice registered but failed to update record' }, { status: 500 })
      }

      return NextResponse.json({
        id: voice.id,
        name: name.trim(),
        dashscope_voice_id: result.voiceId,
        status: 'ready',
      })
    } catch (regError: any) {
      console.error('[voices] DashScope registration error:', regError)

      // Update DB with failure
      await supabase
        .from('cloned_voices')
        .update({
          status: 'failed',
          error_message: regError.message || 'Voice registration failed',
          ref_audio_path: storagePath,
          updated_at: new Date().toISOString(),
        })
        .eq('id', voice.id)

      return NextResponse.json(
        { error: `Voice registration failed: ${regError.message}` },
        { status: 500 }
      )
    }
  } catch (err: any) {
    console.error('[voices] POST error:', err)
    return NextResponse.json({ error: err.message || 'Internal server error' }, { status: 500 })
  }
}
