import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { synthesizeSpeech, chunkTextForTTS } from '@/lib/ai/dashscope-tts'
import { isAudioScriptOutput, type AudioScriptSegment } from '@/types/audio-content'
import type { QwenTTSVoice } from '@/lib/ai/dashscope-tts'
import type { AudioFileMetadata, AudioFileSegment } from '@/types/database'

/**
 * TTS synthesis endpoint — generates WAV audio from structured audio script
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

    // Pre-flight validation: check character limits
    const overLimitSegments = segments
      .map((s: AudioScriptSegment, i: number) => ({ index: i, name: s.segment_name, chars: s.script.length }))
      .filter((s: { chars: number }) => s.chars > 1900)

    if (overLimitSegments.length > 0) {
      return NextResponse.json({
        error: `Segments exceed character limit: ${overLimitSegments.map((s: { name: string; chars: number }) => `${s.name} (${s.chars} chars)`).join(', ')}. Max 1900 chars per segment.`,
      }, { status: 400 })
    }

    // Fetch run to get news_id
    const { data: run } = await supabase
      .from('runs')
      .select('news_id')
      .eq('id', runId)
      .single()

    const synthesizedSegments: AudioFileSegment[] = []

    // Sequential synthesis with per-segment progress
    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i]

      // Build DashScope instructions from pacing cues
      const pacingInstructions = segment.pacing_cues && segment.pacing_cues.length > 0
        ? segment.pacing_cues.join('. ') + '.'
        : undefined

      const finalInstructions = [instructions, pacingInstructions]
        .filter(Boolean)
        .join(' ')
        || undefined

      // Handle segments that might need chunking (secondary guard)
      const textChunks = chunkTextForTTS(segment.script)

      let combinedBuffer: ArrayBuffer

      if (textChunks.length === 1) {
        // Single chunk — direct synthesis
        const result = await synthesizeSpeech({
          text: segment.script,
          voice,
          instructions: finalInstructions,
        })
        combinedBuffer = result.audioBuffer
      } else {
        // Multiple chunks — synthesize each and concatenate
        const buffers: ArrayBuffer[] = []
        for (const chunk of textChunks) {
          const result = await synthesizeSpeech({
            text: chunk,
            voice,
            instructions: finalInstructions,
          })
          buffers.push(result.audioBuffer)
        }
        // Simple concatenation (WAV headers will need to be handled by the player)
        const totalSize = buffers.reduce((sum, b) => sum + b.byteLength, 0)
        const combined = new Uint8Array(totalSize)
        let offset = 0
        for (const buf of buffers) {
          combined.set(new Uint8Array(buf), offset)
          offset += buf.byteLength
        }
        combinedBuffer = combined.buffer
      }

      // Upload WAV to Supabase storage
      const storagePath = `${user.id}/${runId}/v${contentOutput.version_number}/segment-${i}.wav`

      const { error: uploadError } = await supabase.storage
        .from('audio-files')
        .upload(storagePath, new Uint8Array(combinedBuffer), {
          contentType: 'audio/wav',
          upsert: true,
        })

      if (uploadError) {
        console.error(`[Audio TTS] Failed to upload segment ${i}:`, uploadError)
        throw new Error(`Failed to upload audio segment ${i + 1}: ${uploadError.message}`)
      }

      // Create signed URL for playback (1 hour expiry)
      const { data: signedUrlData, error: signedUrlError } = await supabase.storage
        .from('audio-files')
        .createSignedUrl(storagePath, 3600)

      if (signedUrlError || !signedUrlData?.signedUrl) {
        console.error(`[Audio TTS] Failed to create signed URL for segment ${i}:`, signedUrlError)
        throw new Error(`Failed to create playback URL for segment ${i + 1}`)
      }

      synthesizedSegments.push({
        segment_index: i,
        segment_name: segment.segment_name,
        file_url: signedUrlData.signedUrl,
        storage_path: storagePath,
      })
    }

    // Build metadata
    const audioFileMetadata: AudioFileMetadata = {
      segments: synthesizedSegments,
      voice_id: voice,
      model: 'qwen3-tts-instruct-flash',
      generated_at: new Date().toISOString(),
      total_segments: synthesizedSegments.length,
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
        { error: 'Failed to save audio metadata. Audio files are uploaded.' },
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
