/**
 * Shared TTS synthesis orchestration.
 *
 * Consolidates the duplicated TTS logic from:
 * - /api/runs/[id]/audio/route.ts (wizard)
 * - /src/lib/automation/pipeline.ts (automation)
 *
 * Accepts voice configs as parameters — callers resolve their own voices.
 */

import { chunkTextForTTS, concatenateWavBuffers, interleaveWithSilence } from '@/lib/ai/dashscope-tts'
import { getProvider, getVoiceIdFromConfig, getProviderName } from '@/lib/ai/tts-provider'
import { AI_VOICE_MODELS, ILMU_TTS_MODEL, SYNTHESIS_BUDGET_MS, estimateSynthesisMs, ilmuGuestFor } from '@/lib/ai/ai-voice-models'
import { getTTSInstructions } from '@/lib/ai'
import { isPodcastScriptOutput, isAudioScriptOutput } from '@/types/audio-content'
import type { AudioScriptOutput, PodcastScriptOutput } from '@/types/audio-content'
import type { VoiceConfig } from '@/lib/ai/tts-provider'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { AudioFileMetadata } from '@/types/database'

export interface SynthesizeAudioOptions {
  hostVoice: VoiceConfig
  guestVoice?: VoiceConfig
  /** Format name for TTS instruction lookup. Extracted from script.generation_meta if omitted. */
  formatName?: string
  /** ENG-1141 — the run / workspace / user every voiceover chunk is charged to. */
  attribution?: CostAttribution
  /** ENG-1642 — the caller's deadline (epoch ms). An ILMU voiceover is held to it (default: ILMU's own budget). */
  deadlineMs?: number
}

export interface SynthesizeAudioResult {
  buffer: ArrayBuffer
  metadata: {
    totalSegments: number
    hostVoiceId: string
    guestVoiceId?: string
    provider: 'dashscope' | 'elevenlabs' | 'ilmu'
    model: string
    formatName: string
  }
}

/**
 * Synthesize audio from an AI-generated script.
 * Handles both single-narrator (AudioScriptOutput) and two-person (PodcastScriptOutput) formats.
 */
/** ENG-1642 — room an ILMU voiceover leaves before its deadline (each attempt needs 15 s). */
const ILMU_DEADLINE_MARGIN_MS = 30_000
const AI_VOICE_REALTIME_ILMU = AI_VOICE_MODELS[ILMU_TTS_MODEL].realtimeFactor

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


  // ENG-1642 — ILMU has a time budget: a piece too long to finish inside it is refused HERE, before
  // a single chunk is paid for (review: a 20-minute Audio Essay would spend, then time out).
  const ilmuDeadlineMs = options.deadlineMs ?? Date.now() + SYNTHESIS_BUDGET_MS
  if (hostVoice.type === 'ilmu' || guestVoice?.type === 'ilmu') {
    const needMs = estimateSynthesisMs(ILMU_TTS_MODEL, totalText.length)
    if (Date.now() + needMs + ILMU_DEADLINE_MARGIN_MS > ilmuDeadlineMs) {
      const minutes = Math.ceil(needMs * AI_VOICE_REALTIME_ILMU / 60_000)
      throw new Error(`This audio piece is about ${minutes} minutes long, too long for the ILMU voice in one go. Make it shorter, or choose a DashScope brand voice for long pieces.`)
    }
  }
  const providerOptions = { deadlineMs: ilmuDeadlineMs }

  const hostProvider = getProvider(hostVoice, providerOptions)
  const hostVoiceId = getVoiceIdFromConfig(hostVoice)

  const allSegmentBuffers: ArrayBuffer[] = []

  if (isPodcastScriptOutput(script)) {
    // Two-person podcast format — script is now narrowed to PodcastScriptOutput
    // ENG-1642 — an ILMU host's default guest is ILMU too (one provider per piece).
    const guestVoiceConfig: VoiceConfig = guestVoice
      || (hostVoice.type === 'ilmu' ? { type: 'ilmu', voiceId: ilmuGuestFor(hostVoice.voiceId) } : { type: 'stock', voiceId: 'Jennifer' })
    const guestProvider = getProvider(guestVoiceConfig, providerOptions)
    const guestVoiceIdResolved = getVoiceIdFromConfig(guestVoiceConfig)

    /**
     * Both speakers must come from the same provider, checked BEFORE a single turn is synthesised.
     *
     * Every turn is concatenated by `concatenateWavBuffers`, which compares WAV headers and throws
     * on any sample-rate or bit-depth difference. Two providers do not agree on those. Until
     * ENG-481 the host was always DashScope — a clone or a DashScope stock voice — so no path
     * could mix; a brand voice can now be an ElevenLabs one, which makes the mismatch reachable
     * for the first time.
     *
     * Refusing here rather than at the join is the whole point: the join happens after every turn
     * has been sent to a vendor and paid for, so the same failure would arrive having already
     * spent the money.
     */
    if (hostProvider.name !== guestProvider.name) {
      throw new Error(
        `A two-voice piece needs both voices from one provider — the host voice is ${hostProvider.name} `
        + `and the guest voice is ${guestProvider.name}, whose audio cannot be joined. `
        + `Choose a ${hostProvider.name} guest voice, or a ${guestProvider.name} brand voice.`,
      )
    }

    for (const segment of script.script.segments) {
      for (const turn of segment.dialogue) {
        const isHost = turn.speaker === 'HOST'
        const provider = isHost ? hostProvider : guestProvider
        const voiceId = isHost ? hostVoiceId : guestVoiceIdResolved
        const turnInstructions = turn.tts_instructions || finalInstructions
        const cleanText = provider.prepareText(turn.text)
        const textChunks = chunkTextForTTS(cleanText, provider.defaultChunkSize)

        const chunkBuffers: ArrayBuffer[] = []
        for (const chunk of textChunks) {
          const buffer = await provider.synthesize(chunk, voiceId, {
            instructions: turnInstructions,
            ...(options.attribution ? { attribution: options.attribution } : {}),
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
          ...(options.attribution ? { attribution: options.attribution } : {}),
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
  const resolvedGuestVoiceId = guestVoice
    ? getVoiceIdFromConfig(guestVoice)
    : hostVoice.type === 'ilmu' ? ilmuGuestFor(hostVoice.voiceId) : undefined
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
