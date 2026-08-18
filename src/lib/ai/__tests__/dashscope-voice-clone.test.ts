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

  it('classifies only the structured DashScope missing-voice code as absence', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ code: 'BadRequest.VoiceNotFound', message: "Voice 'provider-1' not found." }),
    } as Response)
    await expect(deleteDashScopeVoice('provider-1')).rejects.toMatchObject({ code: 'VOICE_NOT_FOUND' })
  })

  it('keeps a generic HTTP 404 fatal instead of treating a bad route or gateway as voice absence', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false,
      status: 404,
      text: async () => '<html>gateway route not found</html>',
    } as Response)
    await expect(deleteDashScopeVoice('provider-1')).rejects.toMatchObject({ code: 'PROVIDER' })
  })

  it('threads the caller abort signal into provider deletion', async () => {
    const controller = new AbortController()
    await deleteDashScopeVoice('provider-1', { signal: controller.signal })
    expect(vi.mocked(fetch).mock.calls[0][1]).toEqual(expect.objectContaining({ signal: controller.signal }))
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
