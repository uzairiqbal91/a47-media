import 'server-only'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import ffmpeg from 'ffmpeg-static'
import { AUDIO_SCENE_MAX_REFERENCE_BYTES, AUDIO_SCENE_MAX_REFERENCE_SECONDS } from './audio-scene-model'

export interface RawPcmDescriptor {
  sampleRate: 8_000 | 16_000 | 24_000 | 32_000 | 44_100 | 48_000
  channels: 1 | 2
  bitsPerSample: 16
}
export interface InspectedAudio {
  mimeType: 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/L16'
  durationSeconds: number
  byteSize: number
}
export interface NormalizedAudio {
  bytes: Buffer
  mimeType: 'audio/mpeg'
  durationSeconds: number
  extension: 'mp3'
}
export class AudioSceneMediaError extends Error {
  constructor() { super('Audio could not be processed.') }
}
export function assertAudioSceneByteSize(size: number): void {
  if (!Number.isInteger(size) || size <= 0 || size > AUDIO_SCENE_MAX_REFERENCE_BYTES) throw new AudioSceneMediaError()
}
export function inspectImageSource(bytes: Buffer): { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; extension: 'jpg' | 'png' | 'webp' } {
  assertAudioSceneByteSize(bytes.length)
  if (bytes.length >= 4 && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { mimeType: 'image/jpeg', extension: 'jpg' }
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return { mimeType: 'image/png', extension: 'png' }
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
    && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16))) return { mimeType: 'image/webp', extension: 'webp' }
  throw new AudioSceneMediaError()
}
function audioFormat(bytes: Buffer, pcm: RawPcmDescriptor | null): { mimeType: InspectedAudio['mimeType']; args: string[] } {
  assertAudioSceneByteSize(bytes.length)
  if (pcm) {
    if (![8000, 16000, 24000, 32000, 44100, 48000].includes(pcm.sampleRate)
      || ![1, 2].includes(pcm.channels) || pcm.bitsPerSample !== 16 || bytes.length % (2 * pcm.channels)) throw new AudioSceneMediaError()
    // Raw uploads are signed 16-bit little-endian PCM, made explicit at the upload boundary.
    return { mimeType: 'audio/L16', args: ['-f', 's16le', '-ar', String(pcm.sampleRate), '-ac', String(pcm.channels)] }
  }
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WAVE') return { mimeType: 'audio/wav', args: ['-f', 'wav'] }
  if (bytes.length >= 3 && (bytes.toString('ascii', 0, 3) === 'ID3'
    || (bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2 && (bytes[2] & 0xf0) !== 0xf0))) return { mimeType: 'audio/mpeg', args: ['-f', 'mp3'] }
  const packetOffset = 27 + (bytes[26] ?? 0)
  if (bytes.toString('ascii', 0, 4) === 'OggS' && bytes[4] === 0
    && bytes.toString('ascii', packetOffset, packetOffset + 8) === 'OpusHead') return { mimeType: 'audio/ogg', args: ['-f', 'ogg'] }
  throw new AudioSceneMediaError()
}
type RunnerOptions = { timeout: number; maxBuffer: number; killSignal: 'SIGKILL'; shell: false }
export type AudioSceneMediaRunner = (binary: string, args: string[], options: RunnerOptions) => Promise<{ stdout: string; stderr: string }>
const execute = promisify(execFile)
const defaultRunner: AudioSceneMediaRunner = async (binary, args, options) => execute(binary, args, options)

export function createAudioSceneMedia(runner: AudioSceneMediaRunner = defaultRunner) {
  async function processAudio(bytes: Buffer, pcm: RawPcmDescriptor | null, clip?: { clipStartSeconds: number; clipDurationSeconds: number }, normalize = false) {
    const format = audioFormat(bytes, pcm)
    const directory = await mkdtemp(join(tmpdir(), 'audio-scene-'))
    try {
      const input = join(directory, 'source')
      const output = join(directory, 'output.mp3')
      await writeFile(input, bytes)
      if (!ffmpeg) throw new AudioSceneMediaError()
      const args = ['-hide_banner', '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file,pipe', ...format.args, '-i', input,
        '-map', '0:a:0', '-vn', '-sn', '-dn', '-threads', '1']
      if (clip) args.push('-ss', String(clip.clipStartSeconds), '-t', String(clip.clipDurationSeconds))
      args.push('-progress', 'pipe:1', '-nostats')
      if (normalize) args.push('-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100', '-ac', '1', '-fs', String(AUDIO_SCENE_MAX_REFERENCE_BYTES + 1), output)
      else args.push('-c:a', 'pcm_s16le', '-ar', '8000', '-ac', '1', '-fs', String(128 * 1024 * 1024), '-f', 's16le', output)
      const { stdout } = await runner(ffmpeg, args, { timeout: 20_000, maxBuffer: 256 * 1024, killSignal: 'SIGKILL', shell: false })
      const times = [...stdout.matchAll(/^out_time_us=(\d+)$/gm)]
      const decodedSize = normalize ? null : (await stat(output)).size
      if (decodedSize !== null && decodedSize >= 128 * 1024 * 1024) throw new AudioSceneMediaError()
      const durationSeconds = decodedSize !== null ? decodedSize / 16_000 : Number(times.at(-1)?.[1]) / 1_000_000
      if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new AudioSceneMediaError()
      const resultBytes = normalize ? await readFile(output) : bytes
      assertAudioSceneByteSize(resultBytes.length)
      return { bytes: resultBytes, durationSeconds, mimeType: format.mimeType }
    } catch {
      throw new AudioSceneMediaError()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }
  async function inspectAudioSource(bytes: Buffer, filename: string, pcm: RawPcmDescriptor | null): Promise<InspectedAudio> {
    if (/\.pcm$/i.test(filename) !== Boolean(pcm)) throw new AudioSceneMediaError()
    const result = await processAudio(bytes, pcm)
    return { mimeType: result.mimeType, durationSeconds: result.durationSeconds, byteSize: bytes.length }
  }
  async function normalizeAudioReference(bytes: Buffer, options: { clipStartSeconds: number; clipDurationSeconds: number; pcm: RawPcmDescriptor | null }): Promise<NormalizedAudio> {
    const { clipStartSeconds: start, clipDurationSeconds: duration, pcm } = options
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration <= 0 || duration > AUDIO_SCENE_MAX_REFERENCE_SECONDS) throw new AudioSceneMediaError()
    const source = await processAudio(bytes, pcm)
    if (start + duration > source.durationSeconds + 0.001) throw new AudioSceneMediaError()
    const result = await processAudio(bytes, pcm, options, true)
    const measured = await processAudio(result.bytes, null)
    return { bytes: result.bytes, durationSeconds: Math.min(duration, measured.durationSeconds), mimeType: 'audio/mpeg', extension: 'mp3' }
  }
  async function normalizeAudioUpload(bytes: Buffer, pcm: RawPcmDescriptor | null): Promise<NormalizedAudio> {
    const result = await processAudio(bytes, pcm, undefined, true)
    const measured = await processAudio(result.bytes, null)
    return { bytes: result.bytes, durationSeconds: measured.durationSeconds, mimeType: 'audio/mpeg', extension: 'mp3' }
  }
  return { inspectAudioSource, normalizeAudioReference, normalizeAudioUpload }
}
export const { inspectAudioSource, normalizeAudioReference, normalizeAudioUpload } = createAudioSceneMedia()
