/**
 * ENG-298 KTD1 — the ONE sourced-ness test, pinned on the shapes `news.sources` actually holds.
 *
 * Live profile the plan was measured against (2026-08-19): 29,224 jsonb arrays and 519 jsonb
 * strings, zero NULLs. Both shapes are load-bearing — 506 of the strings are genuinely sourced
 * Jan–Mar 2026 rows, and `normalizeSources` alone reads every one of them as unsourced.
 */
import { describe, it, expect } from 'vitest'
import { articleHasSources, normalizeSources } from '@/lib/content/sources'

describe('articleHasSources', () => {
  it('is true for a normal array of sources', () => {
    expect(articleHasSources([{ url: 'https://reuters.com/a' }])).toBe(true)
  })

  it('is false for an empty array — the 16,834-row legacy case', () => {
    expect(articleHasSources([])).toBe(false)
  })

  it('is false for an array whose entries carry no usable URL', () => {
    expect(articleHasSources([{ title: 'no url' }, 'not-an-object', { url: 'ftp://x' }])).toBe(false)
  })

  it('is true for a legacy bare-URL string, which normalizeSources alone calls unsourced', () => {
    const legacy = 'https://www.bloomberg.com/news/articles/2026-02-13/us-details-new-china-limits'
    expect(normalizeSources(legacy)).toEqual([])
    expect(articleHasSources(legacy)).toBe(true)
  })

  it('is false for an empty or whitespace string — the 13-row unsourced string case', () => {
    expect(articleHasSources('')).toBe(false)
    expect(articleHasSources('   ')).toBe(false)
  })

  it('is false for null/undefined', () => {
    expect(articleHasSources(null)).toBe(false)
    expect(articleHasSources(undefined)).toBe(false)
  })
})
