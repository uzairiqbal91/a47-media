import { describe, expect, it } from 'vitest'
import {
  copyableCheck,
  median,
  normaliseAdText,
  scoreAdLibrary,
  type AdScoreInput,
} from '../ad-library-score'

const NOW = new Date('2026-11-04T00:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()

function ad(over: Partial<AdScoreInput> & { id: string; source: AdScoreInput['source'] }): AdScoreInput {
  return {
    category: 'coffee',
    advertiser: 'Brand',
    searchedFor: null,
    mediaType: 'VIDEO',
    text: null,
    cta: null,
    startedAt: daysAgo(10),
    daysRunning: null,
    versions: null,
    lengthSeconds: 20,
    plays: null,
    shares: null,
    saves: null,
    engagementRate: null,
    ctr: null,
    language: 'en',
    labels: null,
    ...over,
  }
}

describe('median', () => {
  it('handles odd, even, empty and nulls', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(median([])).toBeNull()
    expect(median([null, undefined, 5])).toBe(5)
  })
})

describe('normaliseAdText', () => {
  it('treats case, punctuation and links as the same text, and ignores very short text', () => {
    expect(normaliseAdText('Shop the NEW roast! https://x.co/a')).toBe(normaliseAdText('shop the new roast'))
    expect(normaliseAdText('Hi')).toBeNull()
  })
})

describe('scoreAdLibrary — Meta', () => {
  const meta = [
    ad({ id: 'long', source: 'meta_ad_library', daysRunning: 120, versions: 5, text: 'Same bold roast for everyone' }),
    ad({ id: 'copy', source: 'meta_ad_library', daysRunning: 30, versions: 1, text: 'same bold roast, for everyone!' }),
    ad({ id: 'copy2', source: 'meta_ad_library', daysRunning: 30, versions: 1, text: 'Same bold roast for everyone' }),
    ad({ id: 'short', source: 'meta_ad_library', daysRunning: 5, versions: 1, text: 'A completely different message' }),
  ]
  const scores = scoreAdLibrary(meta, NOW)

  it('ranks a long-running, many-version, copied ad above a new one-off', () => {
    expect(scores.get('long')!.score!).toBeGreaterThan(scores.get('short')!.score!)
    expect(scores.get('long')!.score).toBe(100)
  })

  it('counts near-copies and compares days with the brand median', () => {
    const signals = scores.get('long')!.signals
    expect(signals.find((s) => s.key === 'near_copies')).toMatchObject({ value: '2', strong: true })
    expect(signals.find((s) => s.key === 'days')).toMatchObject({ strong: true })
    expect(scores.get('short')!.signals.find((s) => s.key === 'near_copies')).toMatchObject({ value: '0', strong: false })
  })
})

describe('scoreAdLibrary — TikTok posts', () => {
  const posts = [
    ad({ id: 'hit', source: 'tiktok_competitor_profile', advertiser: 'dunkin', plays: 900_000, shares: 9_000, saves: 9_000, engagementRate: 0.12 }),
    ad({ id: 'a', source: 'tiktok_competitor_profile', advertiser: 'dunkin', plays: 100_000, shares: 100, saves: 100, engagementRate: 0.04 }),
    ad({ id: 'b', source: 'tiktok_competitor_profile', advertiser: 'dunkin', plays: 100_000, shares: 100, saves: 100, engagementRate: 0.04 }),
    ad({ id: 'c', source: 'tiktok_competitor_profile', advertiser: 'dunkin', plays: 80_000, shares: 0, saves: 0, engagementRate: 0.03 }),
  ]
  const scores = scoreAdLibrary(posts, NOW)

  it('marks 3x plays, 1.5x engagement and 1.5% shares+saves as strong', () => {
    const s = scores.get('hit')!
    expect(s.signals.find((x) => x.key === 'plays_ratio')).toMatchObject({ value: '9.0x', strong: true })
    expect(s.signals.find((x) => x.key === 'engagement')!.strong).toBe(true)
    expect(s.signals.find((x) => x.key === 'share_save')).toMatchObject({ value: '2.0%', strong: true })
    expect(s.score).toBe(100)
  })

  it('scores an ordinary post lower', () => {
    expect(scores.get('a')!.score!).toBeLessThan(50)
    expect(scores.get('a')!.signals.find((x) => x.key === 'plays_ratio')!.strong).toBe(false)
  })

  it('compares trending posts with their own search, not with other searches', () => {
    const trend = scoreAdLibrary(
      [
        ad({ id: 't1', source: 'tiktok_trending_post', advertiser: 'x', searchedFor: '#coffee', plays: 3_000 }),
        ad({ id: 't2', source: 'tiktok_trending_post', advertiser: 'y', searchedFor: '#coffee', plays: 1_000 }),
        ad({ id: 't3', source: 'tiktok_trending_post', advertiser: 'z', searchedFor: '#latte', plays: 1_000_000 }),
      ],
      NOW,
    )
    expect(trend.get('t1')!.signals.find((x) => x.key === 'plays_ratio')!.value).toBe('1.5x')
    expect(trend.get('t3')!.signals.find((x) => x.key === 'plays_ratio')!.value).toBe('1.0x')
  })

  it('gives a null score when nothing was measured', () => {
    const s = scoreAdLibrary([ad({ id: 'n', source: 'tiktok_competitor_profile', advertiser: null })], NOW)
    expect(s.get('n')!.score).toBeNull()
  })
})

describe('scoreAdLibrary — Creative Center', () => {
  it('ranks by CTR within the category', () => {
    const scores = scoreAdLibrary(
      [
        ad({ id: 'top', source: 'tiktok_creative_center', ctr: 0.05 }),
        ad({ id: 'mid', source: 'tiktok_creative_center', ctr: 0.03 }),
        ad({ id: 'low', source: 'tiktok_creative_center', ctr: 0.01 }),
        ad({ id: 'none', source: 'tiktok_creative_center', ctr: null }),
      ],
      NOW,
    )
    expect(scores.get('top')!.score).toBe(100)
    expect(scores.get('mid')!.score).toBe(50)
    expect(scores.get('low')!.score).toBe(0)
    expect(scores.get('top')!.signals[0]).toMatchObject({ value: '#1 of 3 · 5.0% CTR', strong: true })
    expect(scores.get('none')!.score).toBeNull()
  })
})

describe('copyableCheck', () => {
  const ok = ad({ id: 'ok', source: 'tiktok_competitor_profile', labels: { famousPeople: false } })

  it('passes a short, recent, English, non-install ad with no famous people', () => {
    expect(copyableCheck(ok, NOW).result).toBe('pass')
  })

  it.each([
    ['over 60 seconds', { lengthSeconds: 75 }, 'length'],
    ['older than 90 days', { startedAt: daysAgo(120) }, 'age'],
    ['not English', { language: 'es' }, 'language'],
    ['an app-install CTA', { cta: 'Install now' }, 'cta'],
    ['a famous person named by the detector', { labels: { famousPeople: true } }, 'famous'],
    ['an athlete in the hook', { labels: { hook: { description: 'NBA athlete laces up' } } }, 'famous'],
    ['a celebrity trend', { labels: { trend: 'celebrity recommendation stitch' } }, 'famous'],
  ] as const)('fails %s', (_name, over, key) => {
    const result = copyableCheck({ ...ok, ...over } as AdScoreInput, NOW)
    expect(result.result).toBe('fail')
    expect(result.checks.find((c) => c.key === key)!.result).toBe('fail')
  })

  it('asks for a person to check when famous people and language are unknown', () => {
    const result = copyableCheck({ ...ok, labels: null, language: null }, NOW)
    expect(result.result).toBe('check')
    expect(result.checks.find((c) => c.key === 'famous')!.detail).toMatch(/check by hand/i)
    expect(result.checks.find((c) => c.key === 'language')!.result).toBe('check')
  })

  it('passes the length check for image ads and asks when a video length is unknown', () => {
    expect(copyableCheck({ ...ok, mediaType: 'IMAGE', lengthSeconds: null }, NOW).checks.find((c) => c.key === 'length')!.result).toBe('pass')
    expect(copyableCheck({ ...ok, lengthSeconds: null }, NOW).checks.find((c) => c.key === 'length')!.result).toBe('check')
  })

  it('accepts exactly 60 seconds and exactly 90 days', () => {
    expect(copyableCheck({ ...ok, lengthSeconds: 60, startedAt: daysAgo(90) }, NOW).result).toBe('pass')
  })
})
