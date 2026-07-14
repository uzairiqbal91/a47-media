export const maxDuration = 120

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getProviderName, validateVoiceConfig } from '@/lib/ai/tts-provider'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'
import type { VoiceConfig } from '@/lib/ai/tts-provider'
import { synthesizeAudio, buildAudioFileMetadata } from '@/lib/audio/synthesize-audio'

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
      .select('publisher_id, client_workspace_id')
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
    if (!isPodcastScriptOutput(contentOutput.content) && !isAudioScriptOutput(contentOutput.content)) {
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

    // Synthesize audio using shared utility
    const result = await synthesizeAudio(contentOutput.content, {
      hostVoice: hostConfig,
      guestVoice: guestConfig,
    })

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
      .upload(storagePath, new Uint8Array(result.buffer), {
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

    // Build metadata using shared helper
    const audioFileMetadata = buildAudioFileMetadata(
      result,
      storagePath,
      signedUrlData.signedUrl,
      run?.news_id || '',
      nextVersionNumber
    )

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
        // From the run, not from the row being copied: a pre-existing content_outputs row
        // may predate this column being written and would propagate its NULL forward.
        client_workspace_id: runCheck.client_workspace_id ?? null,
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
