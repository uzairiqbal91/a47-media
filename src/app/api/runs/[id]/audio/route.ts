import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { chunkTextForTTS, concatenateWavBuffers, interleaveWithSilence } from '@/lib/ai/dashscope-tts'
import { getProvider, getVoiceIdFromConfig, getProviderName, validateVoiceConfig } from '@/lib/ai/tts-provider'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import { getTTSInstructions } from '@/lib/ai'
import type { VoiceConfig } from '@/lib/ai/dashscope-tts'
import type { AudioFileMetadata } from '@/types/database'

/**
 * TTS synthesis endpoint — generates a single combined WAV from all script segments
 * POST /api/runs/[id]/audio
 * Body: { voiceConfig: VoiceConfig, guestVoiceConfig?: VoiceConfig, instructions?: string }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: runId } = await params
    const body = await request.json()

    // Support both new VoiceConfig format and legacy { voice, guestVoice } format
    const hostConfig: VoiceConfig = body.voiceConfig
      || { type: 'stock', voiceId: body.voice || 'Aiden' }
    const guestConfig: VoiceConfig | undefined = body.guestVoiceConfig
      || (body.guestVoice ? { type: 'stock', voiceId: body.guestVoice } : undefined)
    const instructions: string | undefined = body.instructions

    // Validate VoiceConfig structure and voice IDs
    const hostError = validateVoiceConfig(hostConfig)
    if (hostError) {
      return NextResponse.json({ error: `Invalid host voice: ${hostError}` }, { status: 400 })
    }
    if (guestConfig) {
      const guestError = validateVoiceConfig(guestConfig)
      if (guestError) {
        return NextResponse.json({ error: `Invalid guest voice: ${guestError}` }, { status: 400 })
      }
    }

    // Validate: both speakers must use the same provider for podcasts (WAV format compatibility)
    if (guestConfig) {
      const hostProvider = getProviderName(hostConfig)
      const guestProvider = getProviderName(guestConfig)
      if (hostProvider !== guestProvider) {
        return NextResponse.json(
          { error: 'Both speakers must use the same TTS provider. Please select voices from the same provider.' },
          { status: 400 }
        )
      }
    }

    // Auth check
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Ownership check — verify the run belongs to this user
    const { data: runCheck } = await supabase
      .from('runs')
      .select('publisher_id')
      .eq('id', runId)
      .single()

    if (!runCheck || runCheck.publisher_id !== user.id) {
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

    // Derive TTS instructions: user override > format-specific default
    const contentMeta = (contentOutput.content as Record<string, unknown>)?.generation_meta as Record<string, unknown> | undefined
    const formatName = (contentMeta?.format as string) || ''
    const finalInstructions = instructions || getTTSInstructions(formatName)

    // Get the provider and voice ID for the host
    const hostProvider = getProvider(hostConfig)
    const hostVoiceId = getVoiceIdFromConfig(hostConfig)

    // Synthesize all segments, collecting WAV buffers
    const allSegmentBuffers: ArrayBuffer[] = []

    if (isPodcast) {
      // Podcast: iterate segments → dialogue turns, alternate voices per speaker
      const podcastScript = contentOutput.content as import('@/types/audio-content').PodcastScriptOutput
      const guestVoiceConfig: VoiceConfig = guestConfig || { type: 'stock', voiceId: 'Jennifer' }
      const guestVoiceId = getVoiceIdFromConfig(guestVoiceConfig)

      for (const segment of podcastScript.script.segments) {
        for (const turn of segment.dialogue) {
          const isHost = turn.speaker === 'HOST'
          const voiceId = isHost ? hostVoiceId : guestVoiceId
          const turnInstructions = turn.tts_instructions || finalInstructions
          const cleanText = hostProvider.prepareText(turn.text)
          const textChunks = chunkTextForTTS(cleanText, hostProvider.defaultChunkSize)

          const chunkBuffers: ArrayBuffer[] = []
          for (const chunk of textChunks) {
            const buffer = await hostProvider.synthesize(chunk, voiceId, {
              instructions: turnInstructions,
            })
            chunkBuffers.push(buffer)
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
        const segmentInstructions = segment.tts_instructions || finalInstructions
        const cleanText = hostProvider.prepareText(segment.script)
        const textChunks = chunkTextForTTS(cleanText, hostProvider.defaultChunkSize)

        const chunkBuffers: ArrayBuffer[] = []
        for (const chunk of textChunks) {
          const buffer = await hostProvider.synthesize(chunk, hostVoiceId, {
            instructions: segmentInstructions,
          })
          chunkBuffers.push(buffer)
        }

        const segmentBuffer = chunkBuffers.length === 1
          ? chunkBuffers[0]
          : concatenateWavBuffers(chunkBuffers)

        allSegmentBuffers.push(segmentBuffer)
      }
    }

    // Insert silence gaps between segments, then stitch into one final WAV
    const isLongAudio = formatName === 'Audio Essay'
    const silenceDuration = isPodcast ? 0.5 : isLongAudio ? 1.0 : 0.75
    const withSilence = interleaveWithSilence(allSegmentBuffers, silenceDuration)
    const finalBuffer = withSilence.length === 1
      ? withSilence[0]
      : concatenateWavBuffers(withSilence)

    // Create a new content_outputs version for this audio regeneration
    const { data: latestVersionRow } = await supabase
      .from('content_outputs')
      .select('version_number')
      .eq('run_id', runId)
      .order('version_number', { ascending: false })
      .limit(1)
      .maybeSingle()

    const nextVersionNumber = (latestVersionRow?.version_number || 0) + 1

    // Upload single WAV to Supabase storage (new version path)
    const storagePath = `${user.id}/${runId}/v${nextVersionNumber}/audio.wav`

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

    // Derive voice labels and provider info for metadata
    const providerName = getProviderName(hostConfig)
    const hostVoiceLabel = getVoiceIdFromConfig(hostConfig)
    const guestVoiceLabel = guestConfig ? getVoiceIdFromConfig(guestConfig) : undefined
    const modelUsed = providerName === 'elevenlabs'
      ? 'eleven_multilingual_v2'
      : hostConfig.type === 'clone' ? 'qwen3-tts-vc-2026-01-22' : 'qwen3-tts-instruct-flash'

    const audioFileMetadata: AudioFileMetadata = {
      file_url: signedUrlData.signedUrl,
      storage_path: storagePath,
      voice_id: hostVoiceLabel,
      guest_voice_id: isPodcast ? (guestVoiceLabel || 'Jennifer') : undefined,
      provider: providerName,
      model: modelUsed,
      generated_at: new Date().toISOString(),
      total_segments: totalSegments,
      news_id: run?.news_id || '',
      content_version: nextVersionNumber,
    }

    // Mark old current row as not current
    const { error: clearCurrentError } = await supabase
      .from('content_outputs')
      .update({ is_current: false })
      .eq('run_id', runId)
      .eq('is_current', true)

    if (clearCurrentError) {
      console.error('[Audio TTS] Failed to clear current content version:', clearCurrentError)
      return NextResponse.json(
        { error: 'Failed to save audio version. Audio file is uploaded.' },
        { status: 500 }
      )
    }

    // Insert new content output row with voice-specific audio metadata
    const { error: insertError } = await supabase
      .from('content_outputs')
      .insert({
        run_id: runId,
        content: contentOutput.content,
        infographic_image: contentOutput.infographic_image,
        carousel_structure: contentOutput.carousel_structure,
        carousel_copy: contentOutput.carousel_copy,
        generated_image_urls: contentOutput.generated_image_urls,
        video_url: contentOutput.video_url,
        video_status: contentOutput.video_status,
        video_progress: contentOutput.video_progress,
        video_stage: contentOutput.video_stage,
        status: 'final',
        version_number: nextVersionNumber,
        is_current: true,
        audio_file: audioFileMetadata,
      })

    if (insertError) {
      console.error('[Audio TTS] Failed to insert new audio version:', insertError)
      return NextResponse.json(
        { error: 'Failed to save audio version metadata. Audio file is uploaded.' },
        { status: 500 }
      )
    }

    return NextResponse.json({
      success: true,
      audio_file: audioFileMetadata,
      version: nextVersionNumber,
    })
  } catch (error) {
    console.error('[Audio TTS] Synthesis error:', error)
    const message = error instanceof Error ? error.message : 'TTS synthesis failed'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
