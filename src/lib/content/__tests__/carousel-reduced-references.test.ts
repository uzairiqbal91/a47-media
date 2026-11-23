/**
 * ENG-2244 — the smaller reference set a slide retries with when its full set misses its share of the
 * budget, and the staging switch that makes that path visible on a real render.
 */
import { describe, expect, it } from 'vitest'
import { reducedReferenceIndexes, slowReferencesForcedForTests } from '@/lib/content/carousel-reference-prewarm'

describe('reducedReferenceIndexes', () => {
  it('keeps the own STYLE, the DECK ANCHOR, the story picture and the brand mark; leaves out the BODY TYPE slide', () => {
    expect(reducedReferenceIndexes([
      { role: 'style' },
      { role: 'content' },
      { role: 'style', deckAnchor: true },
      { role: 'style', bodyType: true },
    ])).toEqual([0, 1, 2])
    expect(reducedReferenceIndexes([{ role: 'style' }, { role: 'logo' }, { role: 'style', deckAnchor: true }])).toEqual([0, 1, 2])
  })

  it('keeps a LAYOUT reference, and only the first own STYLE reference', () => {
    expect(reducedReferenceIndexes([{ role: 'layout' }, { role: 'style' }, { role: 'style' }, { role: 'content' }])).toEqual([0, 1, 3])
  })

  it('a slide painted from the deck alone keeps its anchor', () => {
    expect(reducedReferenceIndexes([{ role: 'style', deckAnchor: true }, { role: 'style', bodyType: true }])).toEqual([0])
    expect(reducedReferenceIndexes([])).toEqual([])
  })
})

describe('slowReferencesForcedForTests (staging switch)', () => {
  const on = { A47_FORCE_SLOW_REFERENCES_WORKSPACE: 'ws-test', VERCEL_ENV: 'preview' } as unknown as NodeJS.ProcessEnv

  it('is on only on a preview deployment, for the named workspace', () => {
    expect(slowReferencesForcedForTests('ws-test', on)).toBe(true)
    expect(slowReferencesForcedForTests('ws-test', { ...on, A47_FORCE_SLOW_REFERENCES_WORKSPACE: '  ws-test  ' })).toBe(true)
  })

  it('is off on production, locally and in scripts', () => {
    expect(slowReferencesForcedForTests('ws-test', { ...on, VERCEL_ENV: 'production' })).toBe(false)
    expect(slowReferencesForcedForTests('ws-test', { ...on, VERCEL_ENV: 'development' })).toBe(false)
    const { VERCEL_ENV: _unset, ...local } = on
    expect(slowReferencesForcedForTests('ws-test', local as NodeJS.ProcessEnv)).toBe(false)
  })

  it('is off for any other workspace, with no workspace, or with the switch unset or blank', () => {
    expect(slowReferencesForcedForTests('ws-other', on)).toBe(false)
    expect(slowReferencesForcedForTests(null, on)).toBe(false)
    expect(slowReferencesForcedForTests(undefined, on)).toBe(false)
    expect(slowReferencesForcedForTests('ws-test', { VERCEL_ENV: 'preview' } as unknown as NodeJS.ProcessEnv)).toBe(false)
    expect(slowReferencesForcedForTests('', { ...on, A47_FORCE_SLOW_REFERENCES_WORKSPACE: '' })).toBe(false)
    expect(slowReferencesForcedForTests('ws-test', { ...on, A47_FORCE_SLOW_REFERENCES_WORKSPACE: '   ' })).toBe(false)
  })
})
