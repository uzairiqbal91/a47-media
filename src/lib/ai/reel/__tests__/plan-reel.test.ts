import { beforeEach, describe, expect, it, vi } from 'vitest'

import { RICH_IDEA_CHARS } from '@/types/story-studio'

// Mock ONLY the LLM call and the URL extractor; everything else is real.
vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: vi.fn() }
})
vi.mock('@/lib/net/extract-text', () => ({ extractText: vi.fn() }))

import { callOpenRouter } from '@/lib/ai/openrouter'
import { extractText } from '@/lib/net/extract-text'
import { planReelScript } from '@/lib/ai/reel/plan-reel'

const mockCall = vi.mocked(callOpenRouter)
const mockExtract = vi.mocked(extractText)

const EXPANDED_SCRIPT =
  'Okay, I have to tell you about this. I was drowning in busywork every morning — now this AI team does it for me. Try it today.'

// A pasted script over the rich-input threshold but within the 900-char reel cap
// (~760 chars) is treated as finished (not expanded, returned as-is).
const FULL_SCRIPT = 'This is my finished voiceover script. '.repeat(20)

// A pasted script over the 900-char reel cap (~1530 chars) must be condensed by the LLM.
const OVERLONG_SCRIPT = 'This overlong pasted script keeps going and going. '.repeat(30)

/** Shape extractText returns; `.text` + `.metadata.image` are read by fetchProductContext. */
const productPage = (
  text: string,
  metadata: Record<string, unknown> = {},
): Awaited<ReturnType<typeof extractText>> => ({ text, metadata })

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
    expect(result.script.length).toBeLessThanOrEqual(900)
    expect(result.productContextFound).toBe(false)
    expect(result.mismatchWarning).toBeUndefined()
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('returns a within-cap finished script as-is (not expanded, no LLM call)', async () => {
    expect(FULL_SCRIPT.length).toBeGreaterThanOrEqual(RICH_IDEA_CHARS)
    expect(FULL_SCRIPT.length).toBeLessThanOrEqual(900)

    const result = await planReelScript({
      ideaOrScript: FULL_SCRIPT,
      reelFormat: 'faceless',
    })

    expect(result.isExpanded).toBe(false)
    expect(result.script).toBe(FULL_SCRIPT.trim())
    expect(result.productContextFound).toBe(false)
    expect(result.mismatchWarning).toBeUndefined()
    expect(mockCall).not.toHaveBeenCalled()
    expect(mockExtract).not.toHaveBeenCalled()
  })

  it('condenses a pasted script over 900 chars via the LLM (isExpanded, result ≤900)', async () => {
    expect(OVERLONG_SCRIPT.length).toBeGreaterThan(900)
    mockCall.mockResolvedValue(EXPANDED_SCRIPT)

    const result = await planReelScript({
      ideaOrScript: OVERLONG_SCRIPT,
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(true)
    expect(result.script).toBe(EXPANDED_SCRIPT)
    expect(result.script.length).toBeLessThanOrEqual(900)
    // The LLM condensed it — never the coherence check (no product context anyway).
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('hard-caps the returned script to 900 characters', async () => {
    mockCall.mockResolvedValue('x'.repeat(1200))

    const result = await planReelScript({
      ideaOrScript: 'a quick ad for my new water bottle',
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(true)
    expect(result.script.length).toBe(900)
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
    expect(result.productContextFound).toBe(false)
    expect(mockExtract).toHaveBeenCalledTimes(1)
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('reports productContextFound:false when the link is blocked (empty text) and runs no mismatch check', async () => {
    mockExtract.mockResolvedValue(productPage('   '))
    mockCall.mockResolvedValue(EXPANDED_SCRIPT)

    const result = await planReelScript({
      ideaOrScript: 'a quick ad for my new water bottle',
      productLink: 'https://blocked.example.com/product',
      reelFormat: 'ugc_ad',
    })

    expect(result.productContextFound).toBe(false)
    expect(result.isExpanded).toBe(true)
    expect(result.mismatchWarning).toBeUndefined()
    // Only the script-writer call — never a coherence check.
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('reports productContextFound:true on a thin idea + readable link, with no mismatch check (expanded)', async () => {
    mockExtract.mockResolvedValue(productPage('ACME bottle — keeps drinks cold for 24 hours.'))
    mockCall.mockResolvedValue(EXPANDED_SCRIPT)

    const result = await planReelScript({
      ideaOrScript: 'a quick ad for my new water bottle',
      productLink: 'https://acme.example.com/bottle',
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(true)
    expect(result.productContextFound).toBe(true)
    expect(result.mismatchWarning).toBeUndefined()
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('sets mismatchWarning when a full script + product context fails the coherence check', async () => {
    mockExtract.mockResolvedValue(productPage('ACME bottle — keeps drinks cold for 24 hours.'))
    mockCall.mockResolvedValue(
      JSON.stringify({ matches: false, note: 'The script is about a coffee subscription, not a water bottle.' }),
    )

    const result = await planReelScript({
      ideaOrScript: FULL_SCRIPT,
      productLink: 'https://acme.example.com/bottle',
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(false)
    expect(result.productContextFound).toBe(true)
    expect(result.mismatchWarning).toBe('The script is about a coffee subscription, not a water bottle.')
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('sets no mismatchWarning when the coherence check says the script matches', async () => {
    mockExtract.mockResolvedValue(productPage('ACME bottle — keeps drinks cold for 24 hours.'))
    mockCall.mockResolvedValue(JSON.stringify({ matches: true, note: '' }))

    const result = await planReelScript({
      ideaOrScript: FULL_SCRIPT,
      productLink: 'https://acme.example.com/bottle',
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(false)
    expect(result.productContextFound).toBe(true)
    expect(result.mismatchWarning).toBeUndefined()
    expect(mockCall).toHaveBeenCalledTimes(1)
  })

  it('surfaces productImageUrl from the linked page og:image', async () => {
    mockExtract.mockResolvedValue(
      productPage('ACME bottle — keeps drinks cold for 24 hours.', { image: 'https://acme.example.com/bottle.jpg' }),
    )
    mockCall.mockResolvedValue(EXPANDED_SCRIPT)

    const result = await planReelScript({
      ideaOrScript: 'a quick ad for my new water bottle',
      productLink: 'https://acme.example.com/bottle',
      reelFormat: 'ugc_ad',
    })

    expect(result.productImageUrl).toBe('https://acme.example.com/bottle.jpg')
    expect(result.productContextFound).toBe(true)
  })

  it('omits productImageUrl when the page exposes no og:image', async () => {
    mockExtract.mockResolvedValue(productPage('ACME bottle — keeps drinks cold for 24 hours.'))
    mockCall.mockResolvedValue(EXPANDED_SCRIPT)

    const result = await planReelScript({
      ideaOrScript: 'a quick ad for my new water bottle',
      productLink: 'https://acme.example.com/bottle',
      reelFormat: 'ugc_ad',
    })

    expect(result.productImageUrl).toBeUndefined()
  })

  it('fails open (no mismatchWarning) when the coherence check throws', async () => {
    mockExtract.mockResolvedValue(productPage('ACME bottle — keeps drinks cold for 24 hours.'))
    mockCall.mockRejectedValue(new Error('LLM down'))

    const result = await planReelScript({
      ideaOrScript: FULL_SCRIPT,
      productLink: 'https://acme.example.com/bottle',
      reelFormat: 'ugc_ad',
    })

    expect(result.isExpanded).toBe(false)
    expect(result.productContextFound).toBe(true)
    expect(result.mismatchWarning).toBeUndefined()
  })
})
