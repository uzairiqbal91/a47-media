/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdLibraryRow } from '@/lib/ads/ad-library-view'
import {
  filterAdLibraryByLabels,
  SEARCH_AD_LIBRARY_BUCKET,
  SEARCH_AD_LIBRARY_EMPTY,
  SEARCH_AD_LIBRARY_UNAVAILABLE,
  searchAdLibrary,
  searchAdLibraryText,
  toSearchAdLibraryHit,
} from '@/lib/mcp/search-ad-library'
import { MCP_TOOL_ROLE_REFUSAL_SUFFIX } from '@/lib/mcp/tool-access'

const base: Omit<AdLibraryRow, 'id'> = {
  source: 'meta_ad_library',
  category: 'coffee',
  advertiser: 'Dunkin',
  searchedFor: null,
  mediaType: 'VIDEO',
  text: 'Try our latte',
  cta: 'Shop now',
  startedAt: '2026-01-01T00:00:00Z',
  daysRunning: 40,
  versions: 3,
  lengthSeconds: 15,
  plays: 50_000,
  shares: 100,
  saves: 80,
  engagementRate: 0.04,
  link: 'https://example.com/ad',
  storagePaths: ['coffee/dunkin-1.mp4'],
  unreadableReason: null,
  likes: 200,
  comments: 10,
  pulledAt: '2026-11-04T00:00:00Z',
  labels: {
    format: 'talking head',
    pace: 'fast',
    offer: 'BOGO',
    trend: 'coffee hack',
    hook: { description: 'Wait for the pour' },
    isAd: true,
  },
}

const rows: AdLibraryRow[] = [
  { ...base, id: 'ad-coffee' },
  {
    ...base,
    id: 'ad-skin',
    category: 'skincare',
    advertiser: 'GlowCo',
    source: 'tiktok_creative_center',
    daysRunning: 10,
    plays: 5_000,
    storagePaths: ['skincare/glow.mp4'],
    labels: {
      format: 'before and after',
      pace: 'slow',
      offer: '20% off',
      trend: 'glass skin',
      hook: { description: 'Day 1 vs day 30' },
      isAd: true,
    },
  },
  {
    ...base,
    id: 'ad-sneaker',
    category: 'sneakers',
    advertiser: 'RunFast',
    source: 'tiktok_competitor_profile',
    daysRunning: 5,
    plays: 900_000,
    storagePaths: [],
    labels: {
      format: 'unboxing',
      pace: 'medium',
      offer: null,
      trend: 'drop day',
      hook: { description: 'Box open reveal' },
      isAd: true,
    },
  },
]

describe('filterAdLibraryByLabels', () => {
  it('filters format, hook, offer and trend case-insensitively', () => {
    expect(filterAdLibraryByLabels(rows, { format: 'talking' }).map((r) => r.id)).toEqual(['ad-coffee'])
    expect(filterAdLibraryByLabels(rows, { hook: 'day 1' }).map((r) => r.id)).toEqual(['ad-skin'])
    expect(filterAdLibraryByLabels(rows, { offer: 'bogo' }).map((r) => r.id)).toEqual(['ad-coffee'])
    expect(filterAdLibraryByLabels(rows, { trend: 'drop' }).map((r) => r.id)).toEqual(['ad-sneaker'])
  })
})

describe('toSearchAdLibraryHit', () => {
  it('maps labels and a signed file link', () => {
    const hit = toSearchAdLibraryHit(rows[0], { score: 88, signals: [] }, new Map([
      ['coffee/dunkin-1.mp4', 'https://signed.example/dunkin'],
    ]))
    expect(hit).toMatchObject({
      id: 'ad-coffee',
      advertiser: 'Dunkin',
      labels: {
        hook: 'Wait for the pour',
        format: 'talking head',
        pace: 'fast',
        offer: 'BOGO',
        trend: 'coffee hack',
      },
      fileUrl: 'https://signed.example/dunkin',
      fileExpiresInSec: 3600,
      originalLink: 'https://example.com/ad',
    })
  })
})

describe('searchAdLibraryText', () => {
  it('warns that competitor text must not enter brand Knowledge', () => {
    const hit = toSearchAdLibraryHit(rows[0], { score: 88, signals: [] }, new Map())
    const text = searchAdLibraryText([hit], 1, 1, 1)
    expect(text).toContain('do not save the text into any brand Knowledge')
    expect(text).toContain('Dunkin')
  })

  it('returns the empty sentence when there are no hits', () => {
    expect(searchAdLibraryText([], 0, 1, 1)).toBe(SEARCH_AD_LIBRARY_EMPTY)
  })
})

describe('searchAdLibrary', () => {
  const service = {} as SupabaseClient

  it('refuses a B2C actor before loading', async () => {
    const load = vi.fn()
    const outcome = await searchAdLibrary({ role: 'b2c' }, { category: 'coffee' }, { service, load })
    expect(outcome).toEqual({
      ok: false,
      text: `search_ad_library ${MCP_TOOL_ROLE_REFUSAL_SUFFIX}`,
    })
    expect(load).not.toHaveBeenCalled()
  })

  it('filters, sorts by days, and signs files for staff', async () => {
    const load = vi.fn(async () => rows)
    const sign = vi.fn(async (_client: SupabaseClient, paths: string[]) => {
      expect(paths).toEqual(['coffee/dunkin-1.mp4'])
      return new Map([['coffee/dunkin-1.mp4', 'https://signed.example/dunkin']])
    })
    const outcome = await searchAdLibrary(
      { role: 'staff' },
      { category: 'coffee', sort: 'days' },
      { service, load, sign },
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.total).toBe(1)
    expect(outcome.hits[0].id).toBe('ad-coffee')
    expect(outcome.hits[0].fileUrl).toBe('https://signed.example/dunkin')
    expect(outcome.text).toContain('https://signed.example/dunkin')
    expect(sign).toHaveBeenCalledOnce()
  })

  it('sorts by plays descending', async () => {
    const load = vi.fn(async () => rows)
    const sign = vi.fn(async () => new Map())
    const outcome = await searchAdLibrary(
      { role: 'staff' },
      { sort: 'plays' },
      { service, load, sign },
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.hits.map((h) => h.id)).toEqual(['ad-sneaker', 'ad-coffee', 'ad-skin'])
  })

  it('returns unavailable when the library cannot be read', async () => {
    const load = vi.fn(async () => {
      throw new Error('ad_library_items: relation missing')
    })
    const outcome = await searchAdLibrary({ role: 'staff' }, {}, { service, load })
    expect(outcome).toEqual({ ok: false, text: SEARCH_AD_LIBRARY_UNAVAILABLE })
  })

  it('keeps the private ad-library bucket name', () => {
    expect(SEARCH_AD_LIBRARY_BUCKET).toBe('ad-library')
  })
})

describe('search_ad_library sound (ENG-2480)', () => {
  it('returns each hit’s TikTok sound and filters by trending', async () => {
    const service = {} as SupabaseClient
    const day = 86_400_000
    const tiktok: AdLibraryRow[] = [
      { ...base, id: 'ad-trend', source: 'tiktok_competitor_profile', music: { musicId: '111111', name: 'Restless', author: 'untitled', original: false } },
      { ...base, id: 'ad-own', source: 'tiktok_competitor_profile', music: { musicId: '222222', name: 'original sound', author: 'Nike', original: true } },
    ]
    const stats = new Map([
      ['111111', { videoCount: 19_700, checkedAt: new Date(Date.now() - day).toISOString(), videoCountPrev: 12_000, checkedAtPrev: new Date(Date.now() - 8 * day).toISOString() }],
    ])
    const outcome = await searchAdLibrary(
      { role: 'staff' },
      { sound: 'trending' },
      { service, load: async () => tiktok, sign: async () => new Map(), loadSounds: async () => ({ stats, heard: new Map() }) },
    )
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.hits.map((h) => h.id)).toEqual(['ad-trend'])
    expect(outcome.hits[0].sound).toEqual({ name: 'Restless', author: 'untitled', original: false, videos: 19_700, trending: true })
    expect(outcome.text).toContain('Sound: Restless by untitled · licensed music · 19.7K videos · Trending.')
  })

  it('adds the deep breakdown’s short version to each hit', async () => {
    const service = {} as SupabaseClient
    const deep = { kind: 'Unboxing', whyItWorks: 'Suspense, then payoff.', whatToKeep: ['Reveal on the gasp'], song: null }
    const outcome = await searchAdLibrary(
      { role: 'staff' },
      {},
      { service, load: async () => [{ ...base, id: 'ad-1' }], sign: async () => new Map(), loadSounds: async () => ({ stats: new Map(), heard: new Map() }), loadDeep: async () => new Map([['ad-1', deep]]) },
    )
    if (!outcome.ok) throw new Error(outcome.text)
    expect(outcome.hits[0].deep).toEqual(deep)
    expect(outcome.text).toContain('Type: Unboxing. Why it works: Suspense, then payoff. Keep in a remake: Reveal on the gasp.')
  })
})
