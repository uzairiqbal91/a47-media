import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { recordVendorCost } = vi.hoisted(() => ({ recordVendorCost: vi.fn() }))
vi.mock('@/lib/costs/record-vendor-cost', () => ({ recordVendorCost }))

import { ilmuSynthesize, isIlmuQuotaError, IlmuProvider } from '../ilmu-tts'

/**
 * A buffer that actually starts like an MP3 AND is long enough to be plausible —
 * the provider checks both the magic bytes and a minimum length.
 */
function mp3(bytes = 1024): ArrayBuffer {
  const b = new Uint8Array(bytes)
  b[0] = 0x49; b[1] = 0x44; b[2] = 0x33 // "ID3"
  return b.buffer
}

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
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(200, mp3(2048))))
    const out = await ilmuSynthesize('Ujian suara.', 'voice_1')
    expect(out.byteLength).toBe(2048)
  })

  it('surfaces a non-2xx response as an error, not an empty buffer', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      mockResponse(400, JSON.stringify({ error: { message: "Unsupported voice 'zzz'. Supported: voice_1, voice_2, voice_3.", code: 'tts.voice_unsupported' } }))
    ))
    await expect(ilmuSynthesize('Ujian', 'zzz')).rejects.toThrow(/Unsupported voice/)
  })

  it('never logs a provider body or echoed user text from a rejected request', async () => {
    const userSecret = 'PRIVATE-SCRIPT-7Q'
    const providerSecret = 'INTERNAL-SHARD-9Z'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(
      400,
      JSON.stringify({ error: { message: `${providerSecret}: rejected ${userSecret}` } }),
    )))

    const error = await ilmuSynthesize(userSecret, 'voice_1').catch((caught) => caught)
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/ILMU API error \(400\)/)
    expect(logged).toContain('status=400')
    expect(logged).toContain('category=client')
    expect(logged).not.toContain(userSecret)
    expect(logged).not.toContain(providerSecret)
  })

  it('never logs a raw fetch error while preserving controlled timeout classification', async () => {
    const providerSecret = 'SOCKET-INTERNAL-4K'
    const abort = new Error(`${providerSecret}: upstream socket aborted`)
    abort.name = 'AbortError'
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abort))

    const error = await ilmuSynthesize('Private article copy', 'voice_1').catch((caught) => caught)
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(/\[ilmu-timeout\]/)
    expect(logged).toContain('attempt=1/3')
    expect(logged).toContain('category=timeout')
    expect(logged).not.toContain(providerSecret)
    expect(logged).not.toContain('Private article copy')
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

  // The user controls `input`, and a provider that echoes it back into a 4xx body
  // used to be enough to raise a false org-wide "prepaid pool is empty" ops alert.
  it('a 400 whose body echoes the user script is NOT a quota error', async () => {
    const echoed = JSON.stringify({ error: { message: 'Invalid input: "give me credit for this balance quota"' } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(400, echoed)))
    const err = await ilmuSynthesize('give me credit for this balance quota', 'voice_1').catch((e) => e)
    expect(isIlmuQuotaError(err)).toBe(false)
  })

  /**
   * The nesting attack that defeats a single-pass strip.
   *
   * Removing the tag pattern once turns `[ilmu-[ilmu-quota]quota]` into a working
   * `[ilmu-quota]` — the sanitiser reassembles the very token it deletes. Brackets
   * are therefore removed outright, so no tag can be spelled at all.
   */
  it('a nested control tag in the echoed script cannot forge a quota error', async () => {
    const attack = '[ilmu-[ilmu-quota]quota]'
    const echoed = JSON.stringify({ error: { message: `Invalid input: ${attack}` } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(400, echoed)))
    const err = await ilmuSynthesize(attack, 'voice_1').catch((e) => e)
    expect(isIlmuQuotaError(err)).toBe(false)
    expect((err as Error).message).not.toMatch(/\[ilmu-quota\]/)
  })

  it('a 429 whose body mentions quota is retried, not classified as quota', async () => {
    // Status alone decides quota now: a body regex is a channel the user can drive.
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mockResponse(429, 'slow down — quota balance credit insufficient'))
      .mockResolvedValueOnce(mockResponse(200, mp3()))
    vi.stubGlobal('fetch', fetchMock)
    const out = await ilmuSynthesize('Ujian', 'voice_1')
    expect(out.byteLength).toBeGreaterThan(0)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a 403 IS a quota error, on status alone', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(403, 'forbidden')))
    const err = await ilmuSynthesize('Ujian', 'voice_1').catch((e) => e)
    expect(isIlmuQuotaError(err)).toBe(true)
  })

  // --- retry loop (previously untested) ------------------------------------
  it('retries a 500 and returns the attempt that succeeds', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mockResponse(500, 'upstream boom'))
      .mockResolvedValueOnce(mockResponse(200, mp3(4096)))
    vi.stubGlobal('fetch', fetchMock)
    const out = await ilmuSynthesize('Ujian', 'voice_1')
    expect(out.byteLength).toBe(4096)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('gives up after MAX_RETRIES attempts on a persistent 500', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(500, 'still broken'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(ilmuSynthesize('Ujian', 'voice_1')).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('retries an empty buffer rather than returning it', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(mockResponse(200, new ArrayBuffer(0)))
      .mockResolvedValueOnce(mockResponse(200, mp3(3072)))
    vi.stubGlobal('fetch', fetchMock)
    const out = await ilmuSynthesize('Ujian', 'voice_1')
    expect(out.byteLength).toBe(3072)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  // --- deadline composition (the P0 this suite could not previously see) ----
  it('refuses to start an attempt that cannot finish before the deadline', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(200, mp3()))
    vi.stubGlobal('fetch', fetchMock)
    // Deadline already effectively spent: below MIN_ATTEMPT_MS of headroom.
    await expect(
      ilmuSynthesize('Ujian', 'voice_1', 'mp3', { deadlineMs: Date.now() + 500 })
    ).rejects.toThrow(/ran out of time/i)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('caps each attempt timeout at the REMAINING budget, not a flat per-attempt value', async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(200, mp3())))
    await ilmuSynthesize('Ujian', 'voice_1', 'mp3', { deadlineMs: Date.now() + 30_000 })
    expect(timeoutSpy).toHaveBeenCalled()
    // Would have been 240_000 before the deadline was threaded through.
    expect(timeoutSpy.mock.calls[0][0]).toBeLessThanOrEqual(30_000)
  })

  it('does not retry a timeout — one slow response must not spend a second budget', async () => {
    const abort = new Error('The operation was aborted due to timeout')
    abort.name = 'TimeoutError'
    const fetchMock = vi.fn().mockRejectedValue(abort)
    vi.stubGlobal('fetch', fetchMock)
    await expect(ilmuSynthesize('Ujian', 'voice_1')).rejects.toThrow(/timed out/i)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  // --- 200-but-not-audio ---------------------------------------------------
  it('rejects a 200 carrying HTML instead of audio, rather than billing for it', async () => {
    // Built byte-by-byte rather than via TextEncoder: its ArrayBuffer comes from a
    // different realm under jsdom, so `instanceof ArrayBuffer` in the mock fails
    // and the body silently became an empty buffer instead.
    const text = '<!doctype html><html>gateway</html>'
    const html = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) html[i] = text.charCodeAt(i)
    const fetchMock = vi.fn().mockResolvedValue(mockResponse(200, html.buffer))
    vi.stubGlobal('fetch', fetchMock)
    await expect(ilmuSynthesize('Ujian', 'voice_1')).rejects.toThrow(/not MP3 audio/i)
    // Non-retryable: a wrong content type is a contract break, not a blip.
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('accepts a RIFF header when wav was requested', async () => {
    const wav = new Uint8Array(2048)
    wav[0] = 0x52; wav[1] = 0x49; wav[2] = 0x46; wav[3] = 0x46
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(200, wav.buffer)))
    const out = await ilmuSynthesize('Ujian', 'voice_1', 'wav')
    expect(out.byteLength).toBe(2048)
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

describe('ENG-1642 — IlmuProvider in audio pieces', () => {
  function wav(bytes = 1024): ArrayBuffer {
    const b = new Uint8Array(bytes)
    b[0] = 0x52; b[1] = 0x49; b[2] = 0x46; b[3] = 0x46 // "RIFF"
    return b.buffer
  }
  beforeEach(() => {
    vi.stubEnv('ILMU_API_KEY', 'test-key')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    recordVendorCost.mockClear()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('a script\'s pacing cues become pauses or go, never read aloud', () => {
    expect(new IlmuProvider().prepareText('(PAUSE) Selamat pagi (SLOWER) semua.')).toBe('... Selamat pagi semua.')
  })

  it('the voiceover\'s cost row names the piece it was for, with its characters', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(mockResponse(200, wav())))
    const attribution = { runId: 'run-1', workspaceId: 'ws-1', publisherId: 'u-1' }
    await new IlmuProvider().synthesize('Selamat pagi.', 'voice_1', { attribution })
    expect(recordVendorCost).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'ilmu', operation: 'voiceover', attribution, units: expect.objectContaining({ characters: 13 }),
    }))
  })

  it('keeps the deadline it was made with: one past due is refused before any call', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await expect(new IlmuProvider({ deadlineMs: Date.now() - 1 }).synthesize('Ujian.', 'voice_1')).rejects.toThrow(/ilmu-timeout/)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
