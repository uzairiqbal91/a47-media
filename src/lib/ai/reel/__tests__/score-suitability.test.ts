import { beforeEach, describe, expect, it, vi } from 'vitest'

// Mock ONLY the LLM call; keep the real parseAIResponse.
vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: vi.fn() }
})

import { callOpenRouter } from '@/lib/ai/openrouter'
import { scoreSuitability } from '@/lib/ai/reel/score-suitability'

const mockCall = vi.mocked(callOpenRouter)

beforeEach(() => { mockCall.mockReset() })

describe('scoreSuitability', () => {
  it('passes an article with numbers + conflict + stakes', async () => {
    mockCall.mockResolvedValueOnce(JSON.stringify({
      ok: true, score: 0.9, reason: 'Strong story.',
      signals: { numbers: true, conflict: true, stakes: true },
    }))
    const r = await scoreSuitability('IBIT lost $445M in a single session as outflows spiked...')
    expect(r.ok).toBe(true)
    expect(r.score).toBe(0.9)
    expect(r.signals).toEqual({ numbers: true, conflict: true, stakes: true })
  })

  it('rejects a numbers-free PR piece with a reason', async () => {
    mockCall.mockResolvedValueOnce(JSON.stringify({
      ok: false, score: 0.2, reason: 'No concrete numbers or tension — reads as a press release.',
      signals: { numbers: false, conflict: false, stakes: false },
    }))
    const r = await scoreSuitability('We are thrilled to announce our new brand refresh...')
    expect(r.ok).toBe(false)
    expect(r.reason).toMatch(/press release/i)
  })

  it('fails OPEN when the classifier throws', async () => {
    mockCall.mockRejectedValueOnce(new Error('LLM down'))
    const r = await scoreSuitability('some article')
    expect(r.ok).toBe(true)
    expect(r.reason).toMatch(/skipped/i)
  })

  it('fails OPEN on a malformed response (no boolean ok)', async () => {
    mockCall.mockResolvedValueOnce('not json at all')
    const r = await scoreSuitability('some article')
    expect(r.ok).toBe(true)
    expect(r.reason).toMatch(/unexpected/i)
  })

  it('coerces missing score/signals to sane defaults', async () => {
    mockCall.mockResolvedValueOnce(JSON.stringify({ ok: true }))
    const r = await scoreSuitability('article')
    expect(r.ok).toBe(true)
    expect(r.score).toBe(0.7)
    expect(r.signals).toEqual({ numbers: false, conflict: false, stakes: false })
  })
})
