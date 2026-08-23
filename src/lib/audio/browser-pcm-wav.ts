import { VOICE_CLONE_MAX_SECONDS, VOICE_CLONE_MIN_SECONDS } from '@/lib/ai/voice-clones'

const TARGET_SAMPLE_RATE = 24_000
const PCM_WAV_HEADER_BYTES = 44

export interface DecodedBrowserAudio {
  sampleRate: number
  channels: Float32Array[]
}

export type BrowserAudioDecoder = (file: File) => Promise<DecodedBrowserAudio>

function writeFourCc(bytes: Uint8Array, offset: number, value: string) {
  for (let index = 0; index < 4; index += 1) bytes[offset + index] = value.charCodeAt(index)
}

function validateDecodedAudio(decoded: DecodedBrowserAudio): number {
  if (!Number.isFinite(decoded.sampleRate) || decoded.sampleRate <= 0 || decoded.channels.length === 0) {
    throw new Error('The browser could not decode this audio file.')
  }
  const frameCount = decoded.channels[0].length
  if (frameCount === 0 || decoded.channels.some((channel) => channel.length !== frameCount)) {
    throw new Error('The browser could not decode this audio file.')
  }
  const durationSeconds = frameCount / decoded.sampleRate
  if (durationSeconds < VOICE_CLONE_MIN_SECONDS || durationSeconds > VOICE_CLONE_MAX_SECONDS) {
    throw new Error(`Choose a ${VOICE_CLONE_MIN_SECONDS}–${VOICE_CLONE_MAX_SECONDS} second recording.`)
  }
  return durationSeconds
}

type AudioContextCtor = new () => AudioContext

/**
 * Safari (and any embedded WebView old enough) only exposes `webkitAudioContext`, and a bare
 * `new AudioContext()` there is a ReferenceError, not a feature-detect miss. VoiceCloneSheet renders
 * `sampleError.message` verbatim, so an unguarded throw shows the user the literal string
 * "AudioContext is not defined" and no way forward — resolve the vendor name, and when neither
 * exists say what the user can actually do about it.
 */
function resolveAudioContextCtor(): AudioContextCtor {
  const scope = globalThis as typeof globalThis & { webkitAudioContext?: AudioContextCtor }
  const ctor = scope.AudioContext ?? scope.webkitAudioContext
  if (typeof ctor !== 'function') {
    throw new Error('This browser cannot read audio files. Try Chrome, Safari, or Edge on a desktop.')
  }
  return ctor
}

async function decodeBrowserAudio(file: File): Promise<DecodedBrowserAudio> {
  const context = new (resolveAudioContextCtor())()
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer())
    return {
      sampleRate: decoded.sampleRate,
      channels: Array.from({ length: decoded.numberOfChannels }, (_, index) =>
        new Float32Array(decoded.getChannelData(index))),
    }
  } finally {
    await context.close()
  }
}

export function mixAudioChannels(channels: Float32Array[]): Float32Array {
  if (channels.length === 0) throw new Error('Audio must contain at least one channel.')
  const frameCount = channels[0].length
  if (channels.some((channel) => channel.length !== frameCount)) {
    throw new Error('Audio channels must contain the same number of frames.')
  }
  const mono = new Float32Array(frameCount)
  for (const channel of channels) {
    for (let index = 0; index < frameCount; index += 1) mono[index] += channel[index] / channels.length
  }
  return mono
}

export function resampleMonoPcm(samples: Float32Array, sourceRate: number, targetRate: number): Float32Array {
  if (sourceRate <= 0 || targetRate <= 0) throw new Error('Audio sample rates must be positive.')
  if (samples.length === 0 || sourceRate === targetRate) return samples.slice()
  const output = new Float32Array(Math.round(samples.length * targetRate / sourceRate))
  const ratio = sourceRate / targetRate
  for (let index = 0; index < output.length; index += 1) {
    const position = index * ratio
    const left = Math.min(Math.floor(position), samples.length - 1)
    const right = Math.min(left + 1, samples.length - 1)
    const fraction = position - left
    output[index] = samples[left] + (samples[right] - samples[left]) * fraction
  }
  return output
}

export function encodeMonoPcmWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(PCM_WAV_HEADER_BYTES + samples.length * 2)
  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  writeFourCc(bytes, 0, 'RIFF')
  view.setUint32(4, buffer.byteLength - 8, true)
  writeFourCc(bytes, 8, 'WAVE')
  writeFourCc(bytes, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeFourCc(bytes, 36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let index = 0; index < samples.length; index += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[index]))
    view.setInt16(
      PCM_WAV_HEADER_BYTES + index * 2,
      Math.round(clamped < 0 ? clamped * 32_768 : clamped * 32_767),
      true,
    )
  }
  return buffer
}

export async function inspectBrowserVoiceSample(
  file: File,
  decode: BrowserAudioDecoder = decodeBrowserAudio,
): Promise<{ durationSeconds: number }> {
  return { durationSeconds: validateDecodedAudio(await decode(file)) }
}

export async function normalizeBrowserVoiceSample(
  file: File,
  decode: BrowserAudioDecoder = decodeBrowserAudio,
): Promise<{ file: File; durationSeconds: number }> {
  const decoded = await decode(file)
  const durationSeconds = validateDecodedAudio(decoded)
  const mono = mixAudioChannels(decoded.channels)
  const resampled = resampleMonoPcm(mono, decoded.sampleRate, TARGET_SAMPLE_RATE)
  const basename = file.name.replace(/\.[^.]+$/, '') || 'recording'
  return {
    file: new File([encodeMonoPcmWav(resampled, TARGET_SAMPLE_RATE)], `${basename}.wav`, { type: 'audio/wav' }),
    durationSeconds,
  }
}
