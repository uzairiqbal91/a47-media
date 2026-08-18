import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { deleteDashScopeVoice, registerVoiceClone } from '../dashscope-tts'

describe('registerVoiceClone deadline', () => {
  beforeEach(() => {
    process.env.DASHSCOPE_API_KEY = 'test-key'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ output: { voice: 'provider-1', target_model: 'clone-model' }, request_id: 'request-1' }),
    }))
  })

  afterEach(() => vi.unstubAllGlobals())

  it('bounds the one-shot enrollment request by the caller deadline', async () => {
    await registerVoiceClone({
      audioBuffer: Buffer.alloc(1_024),
      mimeType: 'audio/mpeg',
      preferredName: 'a47_baLOwTUr4thA',
      deadlineMs: Date.now() + 30_000,
    })
    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal) }))
  })

  it('does not start enrollment after its deadline is exhausted', async () => {
    await expect(registerVoiceClone({
      audioBuffer: Buffer.alloc(1_024),
      mimeType: 'audio/mpeg',
      preferredName: 'a47_baLOwTUr4thA',
      deadlineMs: Date.now() - 1,
    })).rejects.toMatchObject({ code: 'TIMEOUT' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('classifies a confirmed provider 404 as voice-not-found', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, status: 404, text: async () => 'absent' } as Response)
    await expect(deleteDashScopeVoice('provider-1')).rejects.toMatchObject({ code: 'VOICE_NOT_FOUND' })
  })

  it('does not classify auth/config copy containing "not found" as voice-not-found', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: async () => 'API key not found in configuration',
    } as Response)
    await expect(deleteDashScopeVoice('provider-1')).rejects.toMatchObject({ code: 'AUTH' })
  })
})
