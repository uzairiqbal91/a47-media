import { describe, expect, it } from 'vitest'
import { AD_NEVER_LIST, AD_NEVER_PROMPT, withAdNeverList } from '../ad-never-list'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'

describe('ENG-2268 ad never list', () => {
  it('names the ticket\'s examples and fits every video model\'s negative prompt cap', () => {
    for (const ban of ['hands', 'fingers', 'melting', 'gibberish', 'stock-footage']) {
      expect(AD_NEVER_PROMPT).toContain(ban)
    }
    expect(AD_NEVER_PROMPT).toBe(AD_NEVER_LIST.join(', '))
    const smallestCap = Math.min(...Object.values(AI_VIDEO_MODELS).map((model) => model.maxNegativePromptChars))
    expect(AD_NEVER_PROMPT.length).toBeLessThanOrEqual(smallestCap)
  })

  it('is the whole list when the caller sent no negatives', () => {
    expect(withAdNeverList()).toBe(AD_NEVER_PROMPT)
    expect(withAdNeverList('  ')).toBe(AD_NEVER_PROMPT)
    expect(withAdNeverList(AD_NEVER_PROMPT)).toBe(AD_NEVER_PROMPT)
  })

  it('ENG-2360: bans a changing pack, never what comes out of it, and drops the old wording a saved plan carries', () => {
    expect(AD_NEVER_PROMPT).not.toContain('shape-shifting product')
    expect(AD_NEVER_PROMPT).toContain('a pack, bottle, tube or solid product that melts, warps or changes shape')
    const saved = 'warped or deformed hands, a melting, warping or shape-shifting product, a red cap'
    expect(withAdNeverList(saved)).toBe(`${AD_NEVER_PROMPT}, a red cap`)
  })

  it('adds the caller\'s own items once, after the list', () => {
    expect(withAdNeverList('Flicker; a red cap.\nsmoke')).toBe(`${AD_NEVER_PROMPT}, a red cap, smoke`)
  })

  it('keeps the list whole and stays under 500 characters when the caller sent a long list', () => {
    const long = Array.from({ length: 40 }, (_, i) => `unwanted thing ${i}`).join(', ')
    const merged = withAdNeverList(long)
    expect(merged.startsWith(AD_NEVER_PROMPT)).toBe(true)
    expect(merged.length).toBeLessThanOrEqual(500)
    expect(merged).toContain('unwanted thing 0')
  })
})
