// @vitest-environment node
import { access, writeFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { createAudioSceneMedia, inspectAudioSource, inspectImageSource, normalizeAudioReference, normalizeAudioUpload } from '../audio-scene-media'

function wav(seconds: number) {
  const b = Buffer.alloc(44 + seconds * 16_000)
  b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8)
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22)
  b.writeUInt32LE(8_000, 24); b.writeUInt32LE(16_000, 28); b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(b.length - 44, 40)
  return b
}

describe('audio scene media boundary', () => {
  it.each([
    [Buffer.from('ffd8ffe000104a464946', 'hex'), 'image/jpeg', 'jpg'],
    [Buffer.from('89504e470d0a1a0a', 'hex'), 'image/png', 'png'],
    [Buffer.from('RIFF0000WEBPVP8 '), 'image/webp', 'webp'],
  ])('detects image content independently of MIME', (bytes, mimeType, extension) => {
    expect(inspectImageSource(bytes as Buffer)).toEqual({ mimeType, extension })
  })
  it('rejects fake images and oversized source bytes', async () => {
    expect(() => inspectImageSource(Buffer.from('<svg></svg>'))).toThrow()
    expect(() => inspectImageSource(Buffer.alloc(10 * 1024 * 1024 + 1))).toThrow()
    await expect(inspectAudioSource(Buffer.alloc(10 * 1024 * 1024 + 1), 'audio.wav', null)).rejects.toThrow()
    await expect(inspectAudioSource(Buffer.from('not audio'), 'audio.mp3', null)).rejects.toThrow()
  })
  it('extracts decoded WAV duration even with a misleading filename', async () => {
    expect(await inspectAudioSource(wav(2), 'evil;$(touch nope).mp3', null)).toMatchObject({ mimeType: 'audio/wav', durationSeconds: 2, byteSize: 32044 })
  })
  it('requires a valid explicit PCM descriptor and aligned samples', async () => {
    await expect(inspectAudioSource(Buffer.alloc(16000), 'sample.pcm', null)).rejects.toThrow()
    expect(await inspectAudioSource(Buffer.alloc(16000), 'sample.pcm', { sampleRate: 8000, channels: 1, bitsPerSample: 16 })).toMatchObject({ mimeType: 'audio/L16', durationSeconds: 1 })
    await expect(inspectAudioSource(Buffer.alloc(3), 'sample.pcm', { sampleRate: 8000, channels: 1, bitsPerSample: 16 })).rejects.toThrow()
    await expect(inspectAudioSource(Buffer.alloc(16000), 'sample.mp3', { sampleRate: 8000, channels: 1, bitsPerSample: 16 })).rejects.toThrow()
  })
  it('produces a real MP3 for a 30-second selected clip', async () => {
    const result = await normalizeAudioReference(wav(40), { clipStartSeconds: 5, clipDurationSeconds: 30, pcm: null })
    expect(result).toMatchObject({ mimeType: 'audio/mpeg', extension: 'mp3' })
    expect(result.durationSeconds).toBeCloseTo(30, 1)
    const inspected = await inspectAudioSource(result.bytes, 'clip.mp3', null)
    expect(inspected.mimeType).toBe('audio/mpeg')
    expect(inspected.durationSeconds).toBeCloseTo(30, 1)
  })
  it('reports the full decoded duration of a normalized upload', async () => {
    expect((await normalizeAudioUpload(wav(2), null)).durationSeconds).toBeCloseTo(2, 3)
  })
  it.each([[-1, 1], [0, 0], [0, 31], [39, 2], [NaN, 1], [0, Infinity]])('rejects invalid clip %s + %s', async (clipStartSeconds, clipDurationSeconds) => {
    await expect(normalizeAudioReference(wav(40), { clipStartSeconds, clipDurationSeconds, pcm: null })).rejects.toThrow()
  })
  it('bounds process execution and removes temporary files after success and failure', async () => {
    const paths: string[] = []
    const media = createAudioSceneMedia(async (_binary, args, options) => {
      expect(options).toMatchObject({ timeout: 20000, maxBuffer: 262144, killSignal: 'SIGKILL', shell: false })
      expect(args).toContain('-protocol_whitelist')
      expect(args[args.indexOf('-protocol_whitelist') + 1]).toBe('file,pipe')
      const path = args[args.indexOf('-i') + 1]; paths.push(path)
      await access(path)
      await writeFile(args.at(-1)!, Buffer.alloc(32000))
      return { stdout: 'out_time_us=2000000\nprogress=end\n', stderr: '' }
    })
    await media.inspectAudioSource(wav(2), 'x.wav', null)
    for (const path of paths) await expect(access(path)).rejects.toThrow()
    let failurePath = ''
    const failing = createAudioSceneMedia(async (_binary, args) => {
      failurePath = args[args.indexOf('-i') + 1]
      throw new Error('private process diagnostic')
    })
    await expect(failing.inspectAudioSource(wav(2), 'x.wav', null)).rejects.toThrow('Audio could not be processed.')
    await expect(access(failurePath)).rejects.toThrow()
  })
  it('detects Ogg Opus but rejects other Ogg payloads', async () => {
    const media = createAudioSceneMedia(async (_binary, args) => {
      await writeFile(args.at(-1)!, Buffer.alloc(16000))
      return { stdout: 'out_time_us=1000000\n', stderr: '' }
    })
    const opus = Buffer.alloc(64); opus.write('OggS'); opus[26] = 1; opus[27] = 19; opus.write('OpusHead', 28)
    expect(await media.inspectAudioSource(opus, 'x.bin', null)).toMatchObject({ mimeType: 'audio/ogg' })
    opus.write('vorbis!!', 28)
    await expect(media.inspectAudioSource(opus, 'x.ogg', null)).rejects.toThrow()
  })
})
