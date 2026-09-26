import {
  DASHSCOPE_FLASH_TTS_MODEL,
  ILMU_TTS_MODEL,
  STUDIO_CLONE_LIMITS,
  getVoiceModel,
} from './ai-voice-models'
import { chunkTextForTTS, concatenateWavBuffers, parsePcmWav, wavDurationSec } from './audio-utils'
import { DashScopeTtsRequestError, getDashScopeVoiceCloneAdapter } from './dashscope-tts'
import { synthesizeSpeech as synthesizeDashscopeSpeech } from './dashscope-tts'
import type { QwenTTSVoice } from './dashscope-tts'
import { ilmuSynthesize } from './ilmu-tts'
import { isVoiceCloneProviderBinding } from './voice-clones'
import type { VoiceCloneConfig } from './tts-provider'
import { previewVoiceFixture } from '@/lib/ops/preview-media-fixtures'
import { previewVendorsMustMock } from '@/lib/ops/preview-vendor-safety'

export type ResolvedStudioVoice =
  | { type: 'stock'; voiceId: string }
  | { type: 'dashscope'; voiceId: QwenTTSVoice; model: typeof DASHSCOPE_FLASH_TTS_MODEL }
  | VoiceCloneConfig

export interface StudioSynthesisResult {
  audio: ArrayBuffer
  extension: 'mp3' | 'wav'
  contentType: 'audio/mpeg' | 'audio/wav'
  durationSec: number | null
  providerModel: string
}

export type StudioVoiceSynthesisErrorCode =
  | 'INPUT_LIMIT'
  | 'CHUNK_LIMIT'
  | 'OUTPUT_LIMIT'
  | 'INVALID_AUDIO'
  | 'TIMEOUT'
  | 'PROVIDER'

export interface ProviderDiagnostic {
  stage: 'synthesis' | 'synthesis-response' | 'audio-download' | 'transport'
  status: number | null
  code: string | null
  requestId: string | null
  host?: string | null
  transportCode?: string | null
}

const SAFE_ERROR_MESSAGES: Record<StudioVoiceSynthesisErrorCode, string> = {
  INPUT_LIMIT: 'The cloned-voice script is too long.',
  CHUNK_LIMIT: 'The cloned-voice script needs too many audio segments.',
  OUTPUT_LIMIT: 'The generated audio is too large to save.',
  INVALID_AUDIO: 'The voice service returned incompatible audio.',
  TIMEOUT: 'Voice synthesis timed out.',
  PROVIDER: 'Voice synthesis failed.',
}

const DASHSCOPE_STOCK_CHUNK_CHARS = 600

/** A stable, provider-neutral error Task 5 can classify and refund safely. */
export class StudioVoiceSynthesisError extends Error {
  constructor(
    public readonly code: StudioVoiceSynthesisErrorCode,
    public readonly diagnostic?: ProviderDiagnostic,
  ) {
    super(SAFE_ERROR_MESSAGES[code])
    this.name = 'StudioVoiceSynthesisError'
  }
}

function isTimeout(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const name = 'name' in error ? String(error.name) : ''
  const message = 'message' in error ? String(error.message) : ''
  return name === 'AbortError'
    || name === 'TimeoutError'
    || message.includes('[dashscope-timeout]')
}

function audioError(error: unknown): StudioVoiceSynthesisError {
  if (error instanceof StudioVoiceSynthesisError) return error
  if (error instanceof DashScopeTtsRequestError) {
    return new StudioVoiceSynthesisError('PROVIDER', error.diagnostic)
  }
  return new StudioVoiceSynthesisError(isTimeout(error) ? 'TIMEOUT' : 'PROVIDER')
}

async function synthesizeWavChunks(
  chunks: string[],
  deadlineMs: number,
  synthesizeChunk: (chunk: string) => Promise<ArrayBuffer>,
): Promise<ArrayBuffer> {
  const buffers: ArrayBuffer[] = []
  let combinedDataBytes = 0

  for (const chunk of chunks) {
    if (Date.now() >= deadlineMs) throw new StudioVoiceSynthesisError('TIMEOUT')

    let audioBuffer: ArrayBuffer
    try {
      audioBuffer = await synthesizeChunk(chunk)
    } catch (error) {
      throw audioError(error)
    }

    let dataSize: number
    try {
      dataSize = parsePcmWav(audioBuffer).dataSize
    } catch {
      throw new StudioVoiceSynthesisError('INVALID_AUDIO')
    }

    combinedDataBytes += dataSize
    const prospectiveOutputBytes = buffers.length === 0
      ? audioBuffer.byteLength
      : 44 + combinedDataBytes
    if (prospectiveOutputBytes > STUDIO_CLONE_LIMITS.maxOutputBytes) {
      throw new StudioVoiceSynthesisError('OUTPUT_LIMIT')
    }
    buffers.push(audioBuffer)
  }

  let audio: ArrayBuffer
  try {
    audio = concatenateWavBuffers(buffers)
  } catch {
    throw new StudioVoiceSynthesisError('INVALID_AUDIO')
  }
  if (audio.byteLength > STUDIO_CLONE_LIMITS.maxOutputBytes) {
    throw new StudioVoiceSynthesisError('OUTPUT_LIMIT')
  }
  return audio
}

export async function synthesizeStudioVoice(
  text: string,
  voice: ResolvedStudioVoice,
  deadlineMs: number,
): Promise<StudioSynthesisResult> {
  if (previewVendorsMustMock()) {
    return previewVoiceFixture()
  }

  if (voice.type === 'stock') {
    const audio = await ilmuSynthesize(text, voice.voiceId, 'mp3', { deadlineMs })
    return {
      audio,
      extension: 'mp3',
      contentType: 'audio/mpeg',
      durationSec: null,
      providerModel: ILMU_TTS_MODEL,
    }
  }

  if (voice.type === 'dashscope') {
    const model = getVoiceModel(voice.model)
    if (voice.model !== DASHSCOPE_FLASH_TTS_MODEL || model?.provider !== 'dashscope') {
      throw new StudioVoiceSynthesisError('PROVIDER')
    }
    const providerMaxChars = Math.min(model.providerMaxChars, DASHSCOPE_STOCK_CHUNK_CHARS)
    const audio = await synthesizeWavChunks(
      chunkTextForTTS(text, providerMaxChars),
      deadlineMs,
      async (chunk) => (await synthesizeDashscopeSpeech({
        text: chunk,
        voice: voice.voiceId,
        model: voice.model,
        deadlineMs,
      })).audioBuffer,
    )

    return {
      audio,
      extension: 'wav',
      contentType: 'audio/wav',
      durationSec: wavDurationSec(audio),
      providerModel: voice.model,
    }
  }

  if (text.length > STUDIO_CLONE_LIMITS.maxInputChars) {
    throw new StudioVoiceSynthesisError('INPUT_LIMIT')
  }

  const chunks = chunkTextForTTS(text, STUDIO_CLONE_LIMITS.chunkChars)
  if (chunks.length > STUDIO_CLONE_LIMITS.maxChunks) {
    throw new StudioVoiceSynthesisError('CHUNK_LIMIT')
  }

  if (!isVoiceCloneProviderBinding(voice.providerAdapter, voice.model)) {
    throw new StudioVoiceSynthesisError('PROVIDER')
  }
  const cloneAdapter = getDashScopeVoiceCloneAdapter(voice.providerAdapter)

  const audio = await synthesizeWavChunks(
    chunks,
    deadlineMs,
    async (chunk) => (await cloneAdapter.synthesize({
      text: chunk,
      voiceId: voice.dashscopeVoiceId,
      deadlineMs,
    })).audioBuffer,
  )

  return {
    audio,
    extension: 'wav',
    contentType: 'audio/wav',
    durationSec: wavDurationSec(audio),
    providerModel: voice.model,
  }
}
