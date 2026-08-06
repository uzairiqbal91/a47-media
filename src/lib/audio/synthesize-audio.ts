/**
 * Shared TTS synthesis orchestration.
 *
 * Consolidates the duplicated TTS logic from:
 * - /api/runs/[id]/audio/route.ts (wizard)
 * - /src/lib/automation/pipeline.ts (automation)
 *
 * A third caller, /api/podcasts/generate/route.ts (the standalone podcast surface), was deleted by
 * ENG-243. The pipeline's audio formats — Audio Short, Audio Essay, Podcast (2-person) — are
 * unaffected and still route through here; only the separate podcast page and its API are gone.
 *
 * Accepts voice configs as parameters — callers resolve their own voices.
 */

import { chunkTextForTTS, concatenateWavBuffers, interleaveWithSilence } from '@/lib/ai/dashscope-tts'
import { getProvider, getVoiceIdFromConfig, getProviderName } from '@/lib/ai/tts-provider'
import { getTTSInstructions } from '@/lib/ai'
import { isPodcastScriptOutput, isAudioScriptOutput } from '@/types/audio-content'
import type { AudioScriptOutput, PodcastScriptOutput } from '@/types/audio-content'
import type { VoiceConfig } from '@/lib/ai/tts-provider'
import type { AudioFileMetadata } from '@/types/database'

export interface SynthesizeAudioOptions {
  hostVoice: VoiceConfig
  guestVoice?: VoiceConfig
  /** Format name for TTS instruction lookup. Extracted from script.generation_meta if omitted. */
  formatName?: string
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
/** Maximum total characters allowed for TTS synthesis (prevents unbounded API calls) */
const MAX_TTS_TEXT_LENGTH = 50_000

export async function synthesizeAudio(
  script: AudioScriptOutput | PodcastScriptOutput,
  options: SynthesizeAudioOptions
): Promise<SynthesizeAudioResult> {
  // Validate total text length to prevent unbounded API calls
  const totalText = isPodcastScriptOutput(script)
    ? script.script.segments.flatMap(s => s.dialogue.map(d => d.text)).join('')
    : isAudioScriptOutput(script)
      ? script.script.segments.map(s => s.script).join('')
      : ''
  if (totalText.length > MAX_TTS_TEXT_LENGTH) {
    throw new Error(`Script text exceeds maximum length (${MAX_TTS_TEXT_LENGTH} chars). Please shorten the content.`)
  }

  const { hostVoice, guestVoice } = options

  // Derive format name and TTS instructions
  const formatName = options.formatName
    || (script.generation_meta?.format as string)
    || ''
  const finalInstructions = getTTSInstructions(formatName)

  // Get provider and voice IDs
  const hostProvider = getProvider(hostVoice)
  const hostVoiceId = getVoiceIdFromConfig(hostVoice)

  const allSegmentBuffers: ArrayBuffer[] = []

  if (isPodcastScriptOutput(script)) {
    // Two-person podcast format — script is now narrowed to PodcastScriptOutput
    const guestVoiceConfig: VoiceConfig = guestVoice || { type: 'stock', voiceId: 'Jennifer' }
    const guestVoiceIdResolved = getVoiceIdFromConfig(guestVoiceConfig)

    for (const segment of script.script.segments) {
      for (const turn of segment.dialogue) {
        const isHost = turn.speaker === 'HOST'
        const voiceId = isHost ? hostVoiceId : guestVoiceIdResolved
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
  } else if (isAudioScriptOutput(script)) {
    // Single-narrator audio format — script is now narrowed to AudioScriptOutput
    for (const segment of script.script.segments) {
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
  } else {
    throw new Error('Script is not a valid audio format (AudioScriptOutput or PodcastScriptOutput)')
  }

  // Interleave silence gaps (auto-detected from format)
  const isPodcast = isPodcastScriptOutput(script)
  const silenceGap = isPodcast ? 0.5 : formatName === 'Audio Essay' ? 1.0 : 0.75
  const withSilence = interleaveWithSilence(allSegmentBuffers, silenceGap)
  const finalBuffer = withSilence.length === 1
    ? withSilence[0]
    : concatenateWavBuffers(withSilence)

  // Build metadata — use inline type guards to avoid `as` casts
  const totalSegments = isPodcast
    ? (script as PodcastScriptOutput).script.segments.reduce(
        (acc, seg) => acc + seg.dialogue.length, 0
      )
    : (script as AudioScriptOutput).script.segments.length

  const providerName = getProviderName(hostVoice)
  const resolvedGuestVoiceId = guestVoice ? getVoiceIdFromConfig(guestVoice) : undefined
  const modelUsed = hostProvider.modelName

  return {
    buffer: finalBuffer,
    metadata: {
      totalSegments,
      hostVoiceId,
      guestVoiceId: isPodcast ? (resolvedGuestVoiceId || 'Jennifer') : undefined,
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
