import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { registerVoiceClone } from '../dashscope-tts'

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
    })).rejects.toThrow('[dashscope-timeout]')
    expect(fetch).not.toHaveBeenCalled()
  })
})
