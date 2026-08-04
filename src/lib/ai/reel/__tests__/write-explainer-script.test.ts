import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: vi.fn() }
})

import { callOpenRouter } from '@/lib/ai/openrouter'
import { maxScriptChars } from '@/lib/ai/reel/reel-models'
import { writeExplainerScript } from '@/lib/ai/reel/write-explainer-script'

const mockCall = vi.mocked(callOpenRouter)

/**
 * The filter context is REQUIRED now, so these tests have to say they are opting out rather than
 * getting the opt-out by omission — which is exactly how the seam shipped inert.
 */
const NO_FILTER = { clientWorkspaceId: null, slopFilterClient: null }

beforeEach(() => { mockCall.mockReset() })

describe('writeExplainerScript', () => {
  it('returns the trimmed spoken script', async () => {
    mockCall.mockResolvedValueOnce('  These funds lost 445 million dollars in a single session. Here is why. ')
    const script = (await writeExplainerScript('IBIT saw record outflows...', NO_FILTER)).script
    expect(script).toBe('These funds lost 445 million dollars in a single session. Here is why.')
  })

  it('hard-caps to the paper_explainer script limit', async () => {
    const cap = maxScriptChars('paper_explainer')
    mockCall.mockResolvedValueOnce('x'.repeat(cap + 500))
    const script = (await writeExplainerScript('article', NO_FILTER)).script
    expect(script.length).toBe(cap)
  })

  it('throws on an empty article', async () => {
    await expect(writeExplainerScript('   ', NO_FILTER)).rejects.toThrow(/articleText is required/)
  })

  it('throws when the model returns nothing', async () => {
    mockCall.mockResolvedValueOnce('   ')
    await expect(writeExplainerScript('article', NO_FILTER)).rejects.toThrow(/empty response/)
  })
})
