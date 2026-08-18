import { ILMU_TTS_MODEL } from './ai-voice-models'
import { chunkTextForTTS, concatenateWavBuffers, parsePcmWav, wavDurationSec } from './audio-utils'
import { synthesizeCloneSpeech } from './dashscope-tts'
import { ilmuSynthesize } from './ilmu-tts'

const CLONE_CHUNK_CHARS = 500
const CLONE_MAX_INPUT_CHARS = 6_000
const CLONE_MAX_CHUNKS = 10
// The private ai-voice bucket allows 25 MiB. Keep one full MiB of upload headroom.
const CLONE_MAX_OUTPUT_BYTES = 24 * 1_024 * 1_024

export type ResolvedStudioVoice =
  | { type: 'stock'; voiceId: string }
  | { type: 'clone'; dashscopeVoiceId: string; model: string }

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

const SAFE_ERROR_MESSAGES: Record<StudioVoiceSynthesisErrorCode, string> = {
  INPUT_LIMIT: 'The cloned-voice script is too long.',
  CHUNK_LIMIT: 'The cloned-voice script needs too many audio segments.',
  OUTPUT_LIMIT: 'The generated audio is too large to save.',
  INVALID_AUDIO: 'The voice service returned incompatible audio.',
  TIMEOUT: 'Voice synthesis timed out.',
  PROVIDER: 'Voice synthesis failed.',
}

/** A stable, provider-neutral error Task 5 can classify and refund safely. */
export class StudioVoiceSynthesisError extends Error {
  constructor(public readonly code: StudioVoiceSynthesisErrorCode) {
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
  return new StudioVoiceSynthesisError(isTimeout(error) ? 'TIMEOUT' : 'PROVIDER')
}

export async function synthesizeStudioVoice(
  text: string,
  voice: ResolvedStudioVoice,
  deadlineMs: number,
): Promise<StudioSynthesisResult> {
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

  if (text.length > CLONE_MAX_INPUT_CHARS) {
    throw new StudioVoiceSynthesisError('INPUT_LIMIT')
  }

  const chunks = chunkTextForTTS(text, CLONE_CHUNK_CHARS)
  if (chunks.length > CLONE_MAX_CHUNKS) {
    throw new StudioVoiceSynthesisError('CHUNK_LIMIT')
  }

  const buffers: ArrayBuffer[] = []
  let combinedDataBytes = 0

  for (const chunk of chunks) {
    if (Date.now() >= deadlineMs) throw new StudioVoiceSynthesisError('TIMEOUT')

    let audioBuffer: ArrayBuffer
    try {
      const result = await synthesizeCloneSpeech({
        text: chunk,
        dashscopeVoiceId: voice.dashscopeVoiceId,
        model: voice.model,
        deadlineMs,
      })
      audioBuffer = result.audioBuffer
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
    if (prospectiveOutputBytes > CLONE_MAX_OUTPUT_BYTES) {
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
  if (audio.byteLength > CLONE_MAX_OUTPUT_BYTES) {
    throw new StudioVoiceSynthesisError('OUTPUT_LIMIT')
  }

  return {
    audio,
    extension: 'wav',
    contentType: 'audio/wav',
    durationSec: wavDurationSec(audio),
    providerModel: voice.model,
  }
}
