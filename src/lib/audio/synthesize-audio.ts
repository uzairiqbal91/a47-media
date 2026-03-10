/**
 * Shared TTS synthesis orchestration.
 *
 * Consolidates the duplicated TTS logic from:
 * - /api/runs/[id]/audio/route.ts (wizard)
 * - /api/podcasts/generate/route.ts (standalone podcast)
 * - /src/lib/automation/pipeline.ts (automation)
 *
 * Accepts voice configs as parameters — callers resolve their own voices.
 */

import { chunkTextForTTS, concatenateWavBuffers, interleaveWithSilence } from '@/lib/ai/dashscope-tts'
import { getProvider, getVoiceIdFromConfig, getProviderName } from '@/lib/ai/tts-provider'
import { getTTSInstructions } from '@/lib/ai'
import { isPodcastScriptOutput, isAudioScriptOutput } from '@/types/audio-content'
import type { AudioScriptOutput, PodcastScriptOutput } from '@/types/audio-content'
import type { VoiceConfig } from '@/lib/ai/dashscope-tts'
import type { AudioFileMetadata } from '@/types/database'

export interface SynthesizeAudioOptions {
  hostVoice: VoiceConfig
  guestVoice?: VoiceConfig
  /** Override silence gap between segments (seconds). Auto-detected from format if omitted. */
  silenceGapSeconds?: number
  /** Override TTS instructions. Auto-detected from format if omitted. */
  instructions?: string
}

export interface SynthesizeAudioResult {
  buffer: ArrayBuffer
  metadata: {
    totalSegments: number
    hostVoiceId: string
    guestVoiceId?: string
    provider: 'dashscope' | 'elevenlabs'
    model: string
    formatName: string
  }
}

/**
 * Synthesize audio from an AI-generated script.
 * Handles both single-narrator (AudioScriptOutput) and two-person (PodcastScriptOutput) formats.
 */
export async function synthesizeAudio(
  script: AudioScriptOutput | PodcastScriptOutput,
  options: SynthesizeAudioOptions
): Promise<SynthesizeAudioResult> {
  const { hostVoice, guestVoice, instructions } = options

  const isPodcast = isPodcastScriptOutput(script)
  const isAudio = isAudioScriptOutput(script)

  if (!isPodcast && !isAudio) {
    throw new Error('Script is not a valid audio format (AudioScriptOutput or PodcastScriptOutput)')
  }

  // Derive format name and TTS instructions
  const formatName = (script.generation_meta?.format as string) || ''
  const finalInstructions = instructions || getTTSInstructions(formatName)

  // Get provider and voice IDs
  const hostProvider = getProvider(hostVoice)
  const hostVoiceId = getVoiceIdFromConfig(hostVoice)

  const allSegmentBuffers: ArrayBuffer[] = []

  if (isPodcast) {
    const podcastScript = script as PodcastScriptOutput
    const guestVoiceConfig: VoiceConfig = guestVoice || { type: 'stock', voiceId: 'Jennifer' }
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
    const audioScript = script as AudioScriptOutput

    for (const segment of audioScript.script.segments) {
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

  // Interleave silence gaps
  const silenceGap = options.silenceGapSeconds
    ?? (isPodcast ? 0.5 : formatName === 'Audio Essay' ? 1.0 : 0.75)
  const withSilence = interleaveWithSilence(allSegmentBuffers, silenceGap)
  const finalBuffer = withSilence.length === 1
    ? withSilence[0]
    : concatenateWavBuffers(withSilence)

  // Build metadata
  const totalSegments = isPodcast
    ? (script as PodcastScriptOutput).script.segments.reduce(
        (acc, seg) => acc + seg.dialogue.length, 0
      )
    : (script as AudioScriptOutput).script.segments.length

  const providerName = getProviderName(hostVoice)
  const guestVoiceId = guestVoice ? getVoiceIdFromConfig(guestVoice) : undefined
  const modelUsed = providerName === 'elevenlabs'
    ? 'eleven_multilingual_v2'
    : hostVoice.type === 'clone' ? 'qwen3-tts-vc-2026-01-22'
    : hostVoice.type === 'design' ? 'qwen3-tts-vd-2026-01-26'
    : 'qwen3-tts-instruct-flash'

  return {
    buffer: finalBuffer,
    metadata: {
      totalSegments,
      hostVoiceId,
      guestVoiceId: isPodcast ? (guestVoiceId || 'Jennifer') : undefined,
      provider: providerName,
      model: modelUsed,
      formatName,
    },
  }
}

/**
 * Build AudioFileMetadata from synthesis result + storage details.
 */
export function buildAudioFileMetadata(
  result: SynthesizeAudioResult,
  storagePath: string,
  fileUrl: string,
  newsId: string,
  contentVersion: number
): AudioFileMetadata {
  return {
    file_url: fileUrl,
    storage_path: storagePath,
    voice_id: result.metadata.hostVoiceId,
    guest_voice_id: result.metadata.guestVoiceId,
    provider: result.metadata.provider,
    model: result.metadata.model,
    generated_at: new Date().toISOString(),
    total_segments: result.metadata.totalSegments,
    news_id: newsId,
    content_version: contentVersion,
  }
}

/** Default hardcoded voice configs for the audio wizard. */
export const HARDCODED_HOST_VOICE: VoiceConfig = {
  type: 'design',
  dashscopeVoiceId: 'a47_ali',
}

export const HARDCODED_GUEST_VOICE: VoiceConfig = {
  type: 'design',
  dashscopeVoiceId: 'a47_aisha',
}
