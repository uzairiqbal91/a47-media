import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { synthesizeSpeech, chunkTextForTTS, stripPacingCues, concatenateWavBuffers, interleaveWithSilence } from '@/lib/ai/dashscope-tts'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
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
    const { voice = 'Cherry', guestVoice, instructions } = body as {
      voice?: QwenTTSVoice
      guestVoice?: QwenTTSVoice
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

    // Validate that content is an audio script or podcast script
    const isPodcast = isPodcastScriptOutput(contentOutput.content)
    const isAudio = isAudioScriptOutput(contentOutput.content)

    if (!isPodcast && !isAudio) {
      return NextResponse.json(
        { error: 'Content is not an audio script format.' },
        { status: 400 }
      )
    }

    // Fetch run to get news_id
    const { data: run } = await supabase
      .from('runs')
      .select('news_id')
      .eq('id', runId)
      .single()

    const finalInstructions = instructions || undefined

    // Synthesize all segments, collecting WAV buffers
    const allSegmentBuffers: ArrayBuffer[] = []

    if (isPodcast) {
      // Podcast: iterate segments → dialogue turns, alternate voices per speaker
      const podcastScript = contentOutput.content as import('@/types/audio-content').PodcastScriptOutput
      const hostVoice: QwenTTSVoice = voice
      const guestVoiceId: QwenTTSVoice = guestVoice || 'Neil'

      for (const segment of podcastScript.script.segments) {
        for (const turn of segment.dialogue) {
          const turnVoice = turn.speaker === 'HOST' ? hostVoice : guestVoiceId
          const cleanText = stripPacingCues(turn.text)
          const textChunks = chunkTextForTTS(cleanText)

          const chunkBuffers: ArrayBuffer[] = []
          for (const chunk of textChunks) {
            const result = await synthesizeSpeech({
              text: chunk,
              voice: turnVoice,
              instructions: finalInstructions,
            })
            chunkBuffers.push(result.audioBuffer)
          }

          const turnBuffer = chunkBuffers.length === 1
            ? chunkBuffers[0]
            : concatenateWavBuffers(chunkBuffers)

          allSegmentBuffers.push(turnBuffer)
        }
      }
    } else {
      // Single-narrator audio: iterate segments → script text
      const audioScript = contentOutput.content as import('@/types/audio-content').AudioScriptOutput
      const segments = audioScript.script.segments

      for (let i = 0; i < segments.length; i++) {
        const segment = segments[i]
        const cleanText = stripPacingCues(segment.script)
        const textChunks = chunkTextForTTS(cleanText)

        const chunkBuffers: ArrayBuffer[] = []
        for (const chunk of textChunks) {
          const result = await synthesizeSpeech({
            text: chunk,
            voice,
            instructions: finalInstructions,
          })
          chunkBuffers.push(result.audioBuffer)
        }

        const segmentBuffer = chunkBuffers.length === 1
          ? chunkBuffers[0]
          : concatenateWavBuffers(chunkBuffers)

        allSegmentBuffers.push(segmentBuffer)
      }
    }

    // Insert silence gaps between segments, then stitch into one final WAV
    // Long audio gets longer pauses (1s) for documentary pacing; podcast shorter (0.5s) for dialogue flow
    const contentMeta = (contentOutput.content as Record<string, unknown>)?.generation_meta as Record<string, unknown> | undefined
    const isLongAudio = contentMeta?.format === 'Audio Essay'
    const silenceDuration = isPodcast ? 0.5 : isLongAudio ? 1.0 : 0.75
    const withSilence = interleaveWithSilence(allSegmentBuffers, silenceDuration)
    const finalBuffer = withSilence.length === 1
      ? withSilence[0]
      : concatenateWavBuffers(withSilence)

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
    const totalSegments = isPodcast
      ? (contentOutput.content as import('@/types/audio-content').PodcastScriptOutput).script.segments.reduce(
          (acc: number, seg: import('@/types/audio-content').PodcastSegment) => acc + seg.dialogue.length, 0
        )
      : (contentOutput.content as import('@/types/audio-content').AudioScriptOutput).script.segments.length

    const audioFileMetadata: AudioFileMetadata = {
      file_url: signedUrlData.signedUrl,
      storage_path: storagePath,
      voice_id: voice,
      guest_voice_id: isPodcast ? (guestVoice || 'Neil') : undefined,
      model: 'qwen3-tts-instruct-flash',
      generated_at: new Date().toISOString(),
      total_segments: totalSegments,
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
