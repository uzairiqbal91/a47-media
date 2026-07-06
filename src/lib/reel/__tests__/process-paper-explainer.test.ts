import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createPaperExplainerPending, PaperInFlightError } from '@/lib/reel/process-paper-explainer'

// Minimal Supabase mock: from().insert().select().single() → { data:{id}, error:null }.
function svc(id = 'reel-1', error: unknown = null) {
  const single = vi.fn(async () => ({ data: error ? null : { id }, error }))
  return {
    client: { from: () => ({ insert: () => ({ select: () => ({ single }) }) }) } as never,
    single,
  }
}

const base = (over: Record<string, unknown> = {}) => ({
  userId: 'u1', script: 'A tight explainer script.', sourceUrl: 'https://news/x',
  elevenlabsVoiceId: 'voice-abc', title: 'Big Story', serviceClient: svc().client, ...over,
})

beforeEach(() => { vi.restoreAllMocks() })

describe('createPaperExplainerPending', () => {
  it('inserts a pending paper_explainer row and returns its id', async () => {
    const s = svc('reel-42')
    const { id } = await createPaperExplainerPending(base({ userId: 'solo', serviceClient: s.client }))
    expect(id).toBe('reel-42')
    expect(s.single).toHaveBeenCalledOnce()
  })

  it('rejects a second concurrent job for the same user (in-flight guard)', async () => {
    const user = 'dup-user'
    await createPaperExplainerPending(base({ userId: user }))
    await expect(createPaperExplainerPending(base({ userId: user }))).rejects.toBeInstanceOf(PaperInFlightError)
  })
})
