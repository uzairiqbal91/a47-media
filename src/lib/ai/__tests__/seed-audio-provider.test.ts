// @vitest-environment node
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { buildSeedAudioRequest, createSeedAudio, SeedAudioError, type SeedAudioRequestInput } from '../seed-audio-provider'
import { runSeedAudioProbes } from '../../../../scripts/probe-seed-audio'

const transport = vi.hoisted(() => ({ request: vi.fn() }))
const storage = vi.hoisted(() => ({ upload: vi.fn(), createSignedUrl: vi.fn(), remove: vi.fn() }))
vi.mock('node:https', () => ({ request: transport.request }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ storage: { from: () => storage } }) }))
vi.mock('../audio-scene-media', () => ({
  inspectAudioSource: async () => ({ durationSeconds: 8, mimeType: 'audio/mpeg' }),
  normalizeAudioReference: async (bytes: Buffer) => ({ bytes, mimeType: 'audio/mpeg' }),
  inspectImageSource: () => ({ extension: 'png', mimeType: 'image/png' }),
}))
const requestId = '11111111-1111-4111-8111-111111111111'
const ownerId = '22222222-2222-4222-8222-222222222222'
const origin = 'https://owned.supabase.co'
const signed = (file = '0.mp3') => `${origin}/storage/v1/object/sign/audio-scenes/${ownerId}/generations/${requestId}/inputs/${file}?token=signature`
const input = (): SeedAudioRequestInput => ({
  requestId, promptParts: [{ type: 'text', text: 'Rain falls.' }], targetDurationSeconds: 30,
  references: [], config: { format: 'mp3', sampleRate: 44100, speechRate: 0, loudness: 0, pitch: 0 }, timingEnabled: false,
})
const audio = Buffer.from('ID3test-mp3')
const success = () => ({ code: 0, audio: audio.toString('base64'), duration: 29.5, original_duration: 30, url: 'https://never-fetch.example/audio' })
function respond(body: unknown = success(), statusCode = 200, complete = true) {
  transport.request.mockImplementation((_url, _options, callback) => {
    const req = Object.assign(new EventEmitter(), {
      destroy: vi.fn(), end: vi.fn(() => {
        req.emit('finish')
        const response = Object.assign(Readable.from([typeof body === 'string' ? body : JSON.stringify(body)]), { statusCode, complete })
        callback(response)
      }),
    })
    return req
  })
}
function networkFailure(code: string, transmitted: boolean) {
  transport.request.mockImplementation(() => {
    const req = Object.assign(new EventEmitter(), { destroy: vi.fn(), end: () => {
      if (transmitted) req.emit('finish')
      req.emit('error', Object.assign(new Error('PRIVATE prompt signed-url key'), { code }))
    } })
    return req
  })
}
beforeEach(() => {
  vi.stubEnv('BYTEPLUS_SEED_AUDIO_API_KEY', 'dedicated-secret')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', origin)
  transport.request.mockReset()
  storage.upload.mockReset().mockResolvedValue({ error: null })
  storage.remove.mockReset().mockResolvedValue({ error: null })
  storage.createSignedUrl.mockReset().mockImplementation(async (path: string) => ({ data: { signedUrl: `${origin}/storage/v1/object/sign/audio-scenes/${path}?token=signature` }, error: null }))
  respond()
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('Seed Audio request mapping', () => {
  it('serializes the documented controls and metadata watermark without modifying the stored prompt', () => {
    const request = input()
    expect(buildSeedAudioRequest(request)).toEqual({
      model: 'seed-audio-1.0', text_prompt: 'Rain falls.\nTarget duration: 30 seconds.',
      audio_config: { format: 'mp3', sample_rate: 44100, speech_rate: 0, loudness_rate: 0, pitch_rate: 0, enable_subtitle: false },
      watermark: { aigc_watermark: false, aigc_metadata: { enable: true, content_producer: 'A47' } },
    })
    expect(request.promptParts).toEqual([{ type: 'text', text: 'Rain falls.' }])
  })
  it('maps repeated stable keys by first appearance and orders audio URLs by their assigned token', () => {
    const request = input()
    request.promptParts = [
      { type: 'reference', referenceKey: 'voiceover:b' }, { type: 'text', text: ' speaks to ' },
      { type: 'reference', referenceKey: 'upload:a' }, { type: 'text', text: ' and ' },
      { type: 'reference', referenceKey: 'voiceover:b' }, { type: 'reference', referenceKey: 'upload:c' },
    ]
    request.references = [
      { token: '@Audio3', kind: 'audio', signedUrl: signed('2.mp3') },
      { token: '@Audio1', kind: 'audio', signedUrl: signed() },
      { token: '@Audio2', kind: 'audio', signedUrl: signed('1.mp3') },
    ]
    expect(buildSeedAudioRequest(request)).toMatchObject({
      text_prompt: '@Audio1 speaks to @Audio2 and @Audio1@Audio3\nTarget duration: 30 seconds.',
      references: [{ audio_url: signed() }, { audio_url: signed('1.mp3') }, { audio_url: signed('2.mp3') }],
    })
  })
  it('serializes exactly one image reference', () => {
    const request = input()
    request.references = [{ token: '@Audio1', kind: 'image', signedUrl: signed('image.png') }]
    expect(buildSeedAudioRequest(request).references).toEqual([{ image_url: signed('image.png') }])
  })
  it('rejects audio and image together, multiple images, and unmatched references', () => {
    const image = { token: '@Audio1', kind: 'image', signedUrl: signed('image.png') } as const
    const audioRef = { token: '@Audio2', kind: 'audio', signedUrl: signed('1.mp3') } as const
    for (const references of [[image, audioRef], [image, image], [audioRef]]) {
      expect(() => buildSeedAudioRequest({ ...input(), references })).toThrow(SeedAudioError)
    }
    expect(() => buildSeedAudioRequest({ ...input(), promptParts: [{ type: 'reference', referenceKey: 'missing' }] })).toThrow(SeedAudioError)
  })
  it.each([4, 121, 0, NaN, 15.5])('rejects requested duration %s', targetDurationSeconds => {
    expect(() => buildSeedAudioRequest({ ...input(), targetDurationSeconds })).toThrow(SeedAudioError)
  })
  it.each([5, 15, 30, 60, 120])('accepts requested duration %s', targetDurationSeconds => {
    expect(buildSeedAudioRequest({ ...input(), targetDurationSeconds }).text_prompt).toContain(`Target duration: ${targetDurationSeconds} seconds.`)
  })
  it.each([
    ['speechRate', -51], ['speechRate', 101], ['speechRate', 0.5], ['loudness', -51], ['loudness', 101],
    ['pitch', -13], ['pitch', 13], ['pitch', NaN], ['format', 'wav'], ['sampleRate', 48000],
  ])('rejects unsupported %s=%s', (key, value) => {
    const request = input()
    Object.assign(request.config, { [key]: value })
    expect(() => buildSeedAudioRequest(request)).toThrow(SeedAudioError)
  })
  it('accepts the control boundaries', () => {
    for (const config of [{ speechRate: -50, loudness: -50, pitch: -12 }, { speechRate: 100, loudness: 100, pitch: 12 }]) {
      expect(buildSeedAudioRequest({ ...input(), config: { ...input().config, ...config } }).audio_config).toMatchObject({
        speech_rate: config.speechRate, loudness_rate: config.loudness, pitch_rate: config.pitch,
      })
    }
  })
  it('renders verified 100ms timing windows and rejects invalid prompt input', () => {
    expect(() => buildSeedAudioRequest({ ...input(), requestId: 'not-uuid' })).toThrow(SeedAudioError)
    for (const text of ['', ' '.repeat(10), 'a'.repeat(3000), '@Audio1 speaks']) {
      expect(() => buildSeedAudioRequest({ ...input(), promptParts: [{ type: 'text', text }] })).toThrow(SeedAudioError)
    }
    expect(buildSeedAudioRequest({ ...input(), timingEnabled: true, promptParts: [
      { type: 'timing', startMilliseconds: 2200, endMilliseconds: 9000 }, { type: 'text', text: 'Case log.' },
    ] }).text_prompt).toContain('[2.2s:9.0s]Case log.')
    for (const timingEnabled of [false, true]) expect(() => buildSeedAudioRequest({ ...input(), timingEnabled, promptParts: [
      { type: 'timing', startMilliseconds: 2201, endMilliseconds: 9000 }, { type: 'text', text: 'Case log.' },
    ] })).toThrow(SeedAudioError)
  })
  it('rejects raw reference tokens split across adjacent text nodes', () => {
    expect(() => buildSeedAudioRequest({ ...input(), promptParts: [{ type: 'text', text: '@Au' }, { type: 'text', text: 'dio1 speaks.' }] })).toThrow(SeedAudioError)
  })
  it.each([
    'http://owned.supabase.co/private.mp3', 'https://external.example/audio.mp3',
    signed().replace('?token=signature', ''), signed().replace('/sign/', '/public/'),
    signed().replace('/inputs/0.mp3', '/inputs/../other.mp3'), signed().replace('/inputs/0.mp3', '/inputs/%30.mp3'),
    signed().replace('/inputs/0.mp3', '/inputs/other/../0.mp3'),
    signed().replace('owned.supabase.co', 'user:password@owned.supabase.co'), `${signed()}&redirect=https://evil.example`,
    signed().replace(requestId, ownerId), signed('image.png'),
  ])('rejects unsafe or mismatched reference URLs', signedUrl => {
    expect(() => buildSeedAudioRequest({ ...input(), promptParts: [{ type: 'reference', referenceKey: 'upload:a' }], references: [{ token: '@Audio1', kind: 'audio', signedUrl }] })).toThrow(SeedAudioError)
  })
})

describe('Seed Audio transport and uncertainty', () => {
  it('uses the fixed endpoint, dedicated key and UUID; decodes base64 without following the temporary URL', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await createSeedAudio(input())).toMatchObject({ audio, mimeType: 'audio/mpeg', durationSeconds: 29.5, originalDurationSeconds: 30 })
    expect(transport.request).toHaveBeenCalledExactlyOnceWith(
      'https://voice.ap-southeast-1.bytepluses.com/api/v3/tts/create',
      expect.objectContaining({ method: 'POST', headers: expect.objectContaining({ 'X-Api-Key': 'dedicated-secret', 'X-Api-Request-Id': requestId, 'Content-Type': 'application/json' }) }), expect.any(Function),
    )
    expect(fetchSpy).not.toHaveBeenCalled()
  })
  it('accepts the data envelope and preserves original duration independently of slowed output', async () => {
    respond({ code: 0, data: { ...success(), duration: 180, original_duration: 120 } })
    expect(await createSeedAudio(input())).toMatchObject({ durationSeconds: 180, originalDurationSeconds: 120 })
  })
  it('fails before network when the dedicated key is absent', async () => {
    vi.stubEnv('BYTEPLUS_SEED_AUDIO_API_KEY', '')
    vi.stubEnv('BYTEPLUS_API_KEY', 'must-not-fallback')
    await expect(createSeedAudio(input())).rejects.toMatchObject({ code: 'provider_not_configured', outcome: 'definite' })
    expect(transport.request).not.toHaveBeenCalled()
  })
  it('rejects signed URLs from another project before sending', async () => {
    const request = { ...input(), promptParts: [{ type: 'reference' as const, referenceKey: 'upload:a' }], references: [{ token: '@Audio1' as const, kind: 'audio' as const, signedUrl: signed().replace('owned.supabase.co', 'other.supabase.co') }] }
    await expect(createSeedAudio(request)).rejects.toMatchObject({ outcome: 'definite' })
    expect(transport.request).not.toHaveBeenCalled()
  })
  it.each([400, 401, 403, 413, 415, 422, 429])('classifies complete HTTP %s rejection as definite', async status => {
    respond({ code: 45000000, message: 'PRIVATE secret prompt' }, status)
    await expect(createSeedAudio(input())).rejects.toMatchObject({ outcome: 'definite', retryableBeforeAcceptance: false, statusCode: status, providerCode: 45000000 })
    expect(transport.request).toHaveBeenCalledTimes(1)
  })
  it.each([408, 500, 502, 503, 504, 307])('keeps HTTP %s uncertain without retrying or redirecting', async status => {
    respond({ message: 'PRIVATE' }, status)
    await expect(createSeedAudio(input())).rejects.toMatchObject({ outcome: 'indeterminate', retryableBeforeAcceptance: false })
    expect(transport.request).toHaveBeenCalledTimes(1)
  })
  it.each(['ENOTFOUND', 'EAI_AGAIN'])('allows pre-transmission DNS %s to be retried by the caller', async code => {
    networkFailure(code, false)
    await expect(createSeedAudio(input())).rejects.toMatchObject({ code: 'provider_unavailable', outcome: 'definite', retryableBeforeAcceptance: true })
    expect(transport.request).toHaveBeenCalledTimes(1)
  })
  it.each(['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND'])('keeps post-transmission %s indeterminate', async code => {
    networkFailure(code, true)
    await expect(createSeedAudio(input())).rejects.toMatchObject({ outcome: 'indeterminate', retryableBeforeAcceptance: false })
  })
  it('bounds the entire request lifetime and never retries a timeout', async () => {
    vi.useFakeTimers()
    transport.request.mockReturnValue(Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() }))
    const pending = createSeedAudio(input()).catch(error => error)
    await vi.advanceTimersByTimeAsync(180_000)
    expect(await pending).toMatchObject({ code: 'provider_timeout', outcome: 'indeterminate', retryableBeforeAcceptance: false })
    expect(transport.request).toHaveBeenCalledTimes(1)
  })
  it.each([200, 400])('keeps a truncated HTTP %s response indeterminate', async status => {
    respond(success(), status, false)
    await expect(createSeedAudio(input())).rejects.toMatchObject({ outcome: 'indeterminate', retryableBeforeAcceptance: false })
  })
  it.each([
    '{invalid', { code: 123456 }, { ...success(), audio: undefined }, { ...success(), audio: 'invalid!!!' },
    { ...success(), audio: Buffer.from('not mp3').toString('base64') }, { ...success(), original_duration: 120.1 },
    { ...success(), duration: 0 }, { ...success(), original_duration: '30' }, { ...success(), duration: 241 },
  ])('rejects malformed or unsupported successful responses as indeterminate', async body => {
    respond(body)
    await expect(createSeedAudio(input())).rejects.toMatchObject({ outcome: 'indeterminate', retryableBeforeAcceptance: false })
  })
  it('caps response bytes even without a content length', async () => {
    respond('a'.repeat(16 * 1024 * 1024 + 1))
    await expect(createSeedAudio(input())).rejects.toMatchObject({ code: 'provider_response_too_large', outcome: 'indeterminate' })
  })
  it('caps decoded output bytes', async () => {
    respond({ ...success(), audio: Buffer.concat([audio, Buffer.alloc(10 * 1024 * 1024)]).toString('base64') })
    await expect(createSeedAudio(input())).rejects.toMatchObject({ code: 'provider_response_too_large', outcome: 'indeterminate' })
  })
  it('never logs provider details or retains raw errors in safe errors', async () => {
    const logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'error'), vi.spyOn(console, 'warn')]
    networkFailure('ECONNRESET', true)
    try { await createSeedAudio(input()); throw new Error('Expected rejection') } catch (error) {
      expect(error).toBeInstanceOf(SeedAudioError)
      expect(String(error) + JSON.stringify(error)).not.toMatch(/PRIVATE|secret|signed-url/)
    }
    for (const log of logs) expect(log).not.toHaveBeenCalled()
  })
})

describe('sanitized paid probe harness', () => {
  it('uses private snapshots for all enabled owned-file probes and cleans successful inputs', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'seed-audio-test-'))
    try {
      const audioPath = join(directory, 'PRIVATE-audio.mp3')
      const imagePath = join(directory, 'PRIVATE-image.png')
      await writeFile(audioPath, audio)
      await writeFile(imagePath, Buffer.from('owned-image'))
      vi.stubEnv('SEED_AUDIO_PROBE_AUDIO', audioPath)
      vi.stubEnv('SEED_AUDIO_PROBE_IMAGE', imagePath)
      vi.stubEnv('SEED_AUDIO_PROBE_OWNER_ID', ownerId)
      vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'private-storage-key')
      vi.stubEnv('SEED_AUDIO_PROBE_TIMING_PROMPT', '[18.0s:20.0s] Hello.')
      const log = vi.spyOn(console, 'log').mockImplementation(() => {})
      expect(await runSeedAudioProbes()).toBe(0)
      expect(log.mock.calls.map(([line]) => JSON.parse(line).requestName)).toEqual([
        'text-15', 'text-30', 'text-60', 'text-120', 'audio-reference-1', 'audio-reference-2', 'audio-reference-3',
        'timing-18s', 'image-dialogue', 'image-no-speech', 'duplicate-request-id', 'duplicate-request-id',
      ])
      expect(storage.upload).toHaveBeenCalledTimes(8)
      expect(storage.remove).toHaveBeenCalledTimes(5)
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/PRIVATE|private-storage-key|Hello|signature|owned-image/)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
  it('rejects invalid supplied local paths before any paid request', async () => {
    vi.stubEnv('SEED_AUDIO_PROBE_AUDIO', '/PRIVATE/nonexistent-owned-audio.mp3')
    vi.stubEnv('SEED_AUDIO_PROBE_IMAGE', '')
    vi.stubEnv('SEED_AUDIO_PROBE_OWNER_ID', ownerId)
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'private-storage-key')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await runSeedAudioProbes()).toBe(1)
    expect(transport.request).not.toHaveBeenCalled()
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/PRIVATE|nonexistent|private-storage-key/)
  })
  it('runs text probes and the deliberate duplicate with UUIDs, and prints only permitted metadata', async () => {
    vi.stubEnv('SEED_AUDIO_PROBE_AUDIO', '')
    vi.stubEnv('SEED_AUDIO_PROBE_IMAGE', '')
    vi.stubEnv('SEED_AUDIO_PROBE_TIMING_PROMPT', '')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await runSeedAudioProbes()).toBe(0)
    const lines = log.mock.calls.map(([line]) => JSON.parse(line as string))
    expect(lines.map(line => line.requestName)).toEqual(['text-15', 'text-30', 'text-60', 'text-120', 'timing-18s-capture-required', 'duplicate-request-id', 'duplicate-request-id'])
    for (const line of lines) {
      expect(Object.keys(line).sort()).toEqual(['requestName', 'statusCode', 'providerCode', 'requestId', 'elapsedMs', 'durationSeconds', 'originalDurationSeconds', 'mimeType', 'byteCount'].sort())
      expect(line.requestId).toMatch(/^[0-9a-f-]{36}$/)
    }
    expect(lines.at(-1).requestId).toBe(lines.at(-2).requestId)
    expect(new Set(lines.slice(0, 4).map(line => line.requestId)).size).toBe(4)
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/Rain|dedicated-secret|base64|https:|ID3/)
  })
  it('stops the probe sequence on uncertain transmission with no duplicate attempt', async () => {
    vi.stubEnv('SEED_AUDIO_PROBE_AUDIO', '')
    vi.stubEnv('SEED_AUDIO_PROBE_IMAGE', '')
    networkFailure('ECONNRESET', true)
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await runSeedAudioProbes()).toBe(1)
    expect(log).toHaveBeenCalledTimes(1)
    expect(transport.request).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/PRIVATE|dedicated-secret|signed-url/)
  })
  it('executes the npm entrypoint and fails safely without a key even when private local paths are supplied', () => {
    try {
      execFileSync('npm', ['run', '--silent', 'probe:seed-audio'], { encoding: 'utf8', env: {
        ...process.env, BYTEPLUS_SEED_AUDIO_API_KEY: '', SEED_AUDIO_PROBE_AUDIO: '/PRIVATE/owned-audio.mp3', SEED_AUDIO_PROBE_IMAGE: '/PRIVATE/owned-image.png',
      }, stdio: 'pipe' })
      throw new Error('Expected nonzero exit')
    } catch (error) {
      const result = error as { status: number; stdout: string; stderr: string }
      expect(result.status).toBe(1)
      expect(result.stderr).toBe('')
      const line = JSON.parse(result.stdout.trim())
      expect(line).toMatchObject({ requestName: 'preflight-missing-key', statusCode: null, providerCode: null, byteCount: 0 })
      expect(result.stdout).not.toMatch(/PRIVATE|owned-audio|owned-image|secret/)
    }
  })
})
