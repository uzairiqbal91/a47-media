import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RICH_IDEA_CHARS } from '@/types/story-studio'

// Mock ONLY the LLM call and the URL extractor; everything else is real.
vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: vi.fn() }
})
vi.mock('@/lib/rag/extractors', () => ({ extractText: vi.fn() }))

import { callOpenRouter } from '@/lib/ai/openrouter'
import { extractText } from '@/lib/rag/extractors'
import { planReelScript } from '@/lib/ai/reel/plan-reel'

const mockCall = vi.mocked(callOpenRouter)
const mockExtract = vi.mocked(extractText)

const EXPANDED_SCRIPT =
  'Okay, I have to tell you about this. I was drowning in busywork every morning — now this AI team does it for me. Try it today.'

beforeEach(() => {
  mockCall.mockReset()
  mockExtract.mockReset()
})

describe('planReelScript', () => {
  it('expands a thin idea into a full script (isExpanded, calls the LLM)', async () => {
    mockCall.mockResolvedValue(EXPANDED_SCRIPT)

    const result = await planReelScript({
      ideaOrScript: 'an ad for our AI marketing team that saves 2.5 hours a day',
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(true)
    expect(result.script).toBe(EXPANDED_SCRIPT)
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('returns a long finished script as-is (not expanded, no LLM call)', async () => {
    // A pasted script over the rich-input threshold is treated as finished.
    const longScript = 'This is my finished voiceover script. '.repeat(20)
    expect(longScript.length).toBeGreaterThanOrEqual(RICH_IDEA_CHARS)

    const result = await planReelScript({
      ideaOrScript: longScript,
      reelFormat: 'faceless',
    })

    expect(result.isExpanded).toBe(false)
    expect(result.script).toBe(longScript.trim())
    expect(mockCall).not.toHaveBeenCalled()
    expect(mockExtract).not.toHaveBeenCalled()
  })

  it('still returns a script when the product-link fetch fails', async () => {
    mockExtract.mockRejectedValue(new Error('network down'))
    mockCall.mockResolvedValue(EXPANDED_SCRIPT)

    const result = await planReelScript({
      ideaOrScript: 'a quick ad for my new water bottle',
      productLink: 'https://example.com/product',
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(true)
    expect(result.script).toBe(EXPANDED_SCRIPT)
    expect(mockExtract).toHaveBeenCalledTimes(1)
    expect(mockCall).toHaveBeenCalledTimes(1)
  })
})
