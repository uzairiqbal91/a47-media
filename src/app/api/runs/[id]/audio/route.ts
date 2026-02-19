import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { synthesizeSpeech, chunkTextForTTS, stripPacingCues, concatenateWavBuffers } from '@/lib/ai/dashscope-tts'
import { isAudioScriptOutput } from '@/types/audio-content'
import type { QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import type { AudioFileMetadata } from '@/types/database'

/**
 * TTS synthesis endpoint — generates a single combined WAV from all script segments
 * POST /api/runs/[id]/audio
 * Body: { voice: QwenTTSVoice, instructions?: string }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const body = await request.json()
    const { voice = 'Cherry', instructions } = body as {
      voice?: QwenTTSVoice
      instructions?: string
    }

    // Auth check
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Service client for storage operations (bypasses RLS)
    const serviceClient = await createServiceClient()

    // Fetch current content output
    const { data: contentOutput, error: contentError } = await supabase
      .from('content_outputs')
      .select('*')
      .eq('run_id', runId)
      .eq('is_current', true)
      .single()

    if (contentError || !contentOutput) {
      return NextResponse.json(
        { error: 'Content not found. Please generate content first.' },
        { status: 404 }
      )
    }

    // Validate that content is an audio script
    if (!isAudioScriptOutput(contentOutput.content)) {
      return NextResponse.json(
        { error: 'Content is not an audio script format.' },
        { status: 400 }
      )
    }

    const audioScript = contentOutput.content
    const segments = audioScript.script.segments

    // Fetch run to get news_id
    const { data: run } = await supabase
      .from('runs')
      .select('news_id')
      .eq('id', runId)
      .single()

    const finalInstructions = instructions || undefined

    // Synthesize all segments, collecting WAV buffers
    const allSegmentBuffers: ArrayBuffer[] = []

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]
      const cleanText = stripPacingCues(segment.script)
      const textChunks = chunkTextForTTS(cleanText)

      // Synthesize all chunks for this segment
      const chunkBuffers: ArrayBuffer[] = []
      for (const chunk of textChunks) {
        const result = await synthesizeSpeech({
          text: chunk,
          voice,
          instructions: finalInstructions,
        })
        chunkBuffers.push(result.audioBuffer)
      }

      // Combine chunks for this segment into one buffer
      const segmentBuffer = chunkBuffers.length === 1
        ? chunkBuffers[0]
        : concatenateWavBuffers(chunkBuffers)

      allSegmentBuffers.push(segmentBuffer)
    }

    // Stitch all segment buffers into one final WAV
    const finalBuffer = allSegmentBuffers.length === 1
      ? allSegmentBuffers[0]
      : concatenateWavBuffers(allSegmentBuffers)

    // Upload single WAV to Supabase storage
    const storagePath = `${user.id}/${runId}/v${contentOutput.version_number}/audio.wav`

    const { error: uploadError } = await serviceClient.storage
      .from('audio-files')
      .upload(storagePath, new Uint8Array(finalBuffer), {
        contentType: 'audio/wav',
        upsert: true,
      })

    if (uploadError) {
      console.error('[Audio TTS] Failed to upload audio:', uploadError)
      throw new Error(`Failed to upload audio: ${uploadError.message}`)
    }

    // Create signed URL for playback (1 hour expiry)
    const { data: signedUrlData, error: signedUrlError } = await serviceClient.storage
      .from('audio-files')
      .createSignedUrl(storagePath, 3600)

    if (signedUrlError || !signedUrlData?.signedUrl) {
      console.error('[Audio TTS] Failed to create signed URL:', signedUrlError)
      throw new Error('Failed to create playback URL')
    }

    // Build metadata
    const audioFileMetadata: AudioFileMetadata = {
      file_url: signedUrlData.signedUrl,
      storage_path: storagePath,
      voice_id: voice,
      model: 'qwen3-tts-instruct-flash',
      generated_at: new Date().toISOString(),
      total_segments: segments.length,
      news_id: run?.news_id || '',
      content_version: contentOutput.version_number,
    }

    // Store in content_outputs.audio_file
    const { error: updateError } = await supabase
      .from('content_outputs')
      .update({ audio_file: audioFileMetadata })
      .eq('id', contentOutput.id)

    if (updateError) {
      console.error('[Audio TTS] Failed to save audio metadata:', updateError)
      return NextResponse.json(
        { error: 'Failed to save audio metadata. Audio file is uploaded.' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      audio_file: audioFileMetadata,
    })
  } catch (error) {
    console.error('[Audio TTS] Synthesis error:', error)
    const message = error instanceof Error ? error.message : 'TTS synthesis failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
