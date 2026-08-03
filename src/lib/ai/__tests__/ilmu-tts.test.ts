import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ilmuSynthesize, isIlmuQuotaError, IlmuProvider } from '../ilmu-tts'

function mockResponse(status: number, body: string | ArrayBuffer) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : ''),
    arrayBuffer: async () => (body instanceof ArrayBuffer ? body : new ArrayBuffer(0)),
  }
}

describe('ilmuSynthesize', () => {
  beforeEach(() => {
    vi.stubEnv('ILMU_API_KEY', 'test-key')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('throws when ILMU_API_KEY is missing', async () => {
    vi.stubEnv('ILMU_API_KEY', '')
    await expect(ilmuSynthesize('Ujian', 'voice_1')).rejects.toThrow(/ILMU_API_KEY/)
  })

  it('returns the audio buffer on success', async () => {
    const audio = new ArrayBuffer(64)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(200, audio)))
    const out = await ilmuSynthesize('Ujian suara.', 'voice_1')
    expect(out.byteLength).toBe(64)
  })

  it('surfaces a non-2xx response as an error, not an empty buffer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      mockResponse(400, JSON.stringify({ error: { message: "Unsupported voice 'zzz'. Supported: voice_1, voice_2, voice_3.", code: 'tts.voice_unsupported' } }))
    ))
    await expect(ilmuSynthesize('Ujian', 'zzz')).rejects.toThrow(/Unsupported voice/)
  })

  it('does not retry a non-retryable 4xx (single fetch call)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(400, '{"error":{"message":"bad"}}'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(ilmuSynthesize('Ujian', 'voice_1')).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('classifies a 402 as a quota error for ops alerting', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(402, 'insufficient balance')))
    const err = await ilmuSynthesize('Ujian', 'voice_1').catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(isIlmuQuotaError(err)).toBe(true)
  })

  it('an ordinary provider error is NOT a quota error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(400, '{"error":{"message":"malformed"}}')))
    const err = await ilmuSynthesize('Ujian', 'voice_1').catch((e) => e)
    expect(isIlmuQuotaError(err)).toBe(false)
  })
})

describe('IlmuProvider', () => {
  it('implements the TTSProvider surface', () => {
    const p = new IlmuProvider()
    expect(p.name).toBe('ilmu')
    expect(p.modelName).toBe('ilmu-tts-v2')
    expect(p.prepareText('  hello  ')).toBe('hello')
  })
})
