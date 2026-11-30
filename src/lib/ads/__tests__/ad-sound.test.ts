/**
 * ENG-2480 part 4 — reading an ad's TikTok sound, trending, the Sound filter and the monthly ceiling.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ingest/apify', () => ({ fetchDatasetItems: vi.fn(), runActorBounded: vi.fn() }))
vi.mock('@/lib/ops/vendor-wallets', () => ({ readApifyWallet: vi.fn() }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn() }))
import {
  adRowSound,
  adSoundMatches,
  adSoundMetaOf,
  fmtAdSound,
  fmtSoundGrowth,
  isTrendingSound,
  soundGrowth,
  tiktokMusicUrl,
  type AdSoundStats,
} from '../ad-sound'
import { adLibraryHref, parseAdLibraryParams, viewAdLibrary, withAdSounds, type AdLibraryRow } from '../ad-library-view'
import { scoreAdLibrary } from '../ad-library-score'
import { batchEstimateUsd, dueSounds, soundCheckPaused, soundCountsOf, soundRow } from '../ad-sound-check'
import { monthStartUtc, overAutoCeiling, sumAutoSpend } from '../../../../scripts/ad-research/ad-library-ceiling.mjs'

const NOW = new Date('2026-12-08T04:00:00Z')
const weekly = (count: number, prev: number, days = 7): AdSoundStats => ({
  videoCount: count,
  checkedAt: '2026-12-08T03:15:00Z',
  videoCountPrev: prev,
  checkedAtPrev: new Date(Date.parse('2026-12-08T03:15:00Z') - days * 86400000).toISOString(),
})

describe('adSoundMetaOf', () => {
  it('reads the four musicMeta fields and drops a row without a sound id', () => {
    expect(adSoundMetaOf({ musicId: '7569170629427513360', musicName: 'Restless', musicAuthor: 'untitled', musicOriginal: 'false' })).toEqual({
      musicId: '7569170629427513360',
      name: 'Restless',
      author: 'untitled',
      original: false,
    })
    expect(adSoundMetaOf({ musicId: null, musicName: 'x' })).toBeNull()
    expect(adSoundMetaOf({ musicId: 'not-a-number' })).toBeNull()
  })
})

describe('trending', () => {
  it('is 500+ more videos and 25%+ growth between checks about a week apart', () => {
    expect(isTrendingSound(weekly(2600, 2000), NOW)).toBe(true)
    // Big in share, too few videos.
    expect(isTrendingSound(weekly(400, 100), NOW)).toBe(false)
    // Many videos, small share.
    expect(isTrendingSound(weekly(1_100_000, 1_000_000), NOW)).toBe(false)
  })

  it('needs two checks 5–10 days apart, and a fresh count', () => {
    expect(soundGrowth(weekly(5000, 1000, 2))).toBeNull()
    expect(soundGrowth({ videoCount: 5000, checkedAt: '2026-12-08T03:15:00Z', videoCountPrev: null, checkedAtPrev: null })).toBeNull()
    expect(isTrendingSound(weekly(5000, 1000), new Date('2026-12-30T00:00:00Z'))).toBe(false)
  })

  it('says the growth in words', () => {
    expect(fmtSoundGrowth(soundGrowth(weekly(2600, 2000)))).toBe('+600 videos in 7 days (+30%)')
  })
})

describe('the Sound filter', () => {
  const base: Omit<AdLibraryRow, 'id'> = {
    source: 'tiktok_competitor_profile', category: 'coffee', advertiser: 'a', searchedFor: null, mediaType: 'VIDEO', text: null,
    cta: null, startedAt: null, daysRunning: null, versions: null, lengthSeconds: 20, plays: 1000, shares: null, saves: null,
    engagementRate: null, link: null, storagePaths: [], unreadableReason: null, likes: null, comments: null, pulledAt: '2026-11-04T00:00:00Z',
  }
  const rows: AdLibraryRow[] = [
    { ...base, id: 'trend', music: { musicId: '111111', name: 'Restless', author: 'untitled', original: false } },
    { ...base, id: 'own', music: { musicId: '222222', name: 'original sound', author: 'Nike', original: true } },
    { ...base, id: 'vo', source: 'meta_ad_library', music: null },
    { ...base, id: 'none', music: null },
  ]
  const enriched = withAdSounds(rows, new Map([['111111', weekly(9000, 5000)]]), new Map([['vo', 'voiceover']]), NOW)
  const scores = scoreAdLibrary(enriched)
  const ids = (sound: string) => viewAdLibrary(enriched, scores, parseAdLibraryParams({ sound })).rows.map((r) => r.id).sort()

  it('filters by trending, licensed, original and voiceover', () => {
    expect(ids('trending')).toEqual(['trend'])
    expect(ids('licensed')).toEqual(['trend'])
    expect(ids('original')).toEqual(['own'])
    expect(ids('voiceover')).toEqual(['vo'])
  })

  it('keeps the sound filter in links, and ignores an unknown one', () => {
    const params = parseAdLibraryParams({ sound: 'trending', page: '2' })
    expect(adLibraryHref(params, { page: 3 })).toBe('/mission-control/ads?sound=trending&page=3')
    expect(parseAdLibraryParams({ sound: 'loud' }).sound).toBeNull()
  })

  it('writes one line per row', () => {
    expect(fmtAdSound(enriched[0].sound)).toBe('Restless by untitled · licensed music · 9K videos · Trending')
    expect(fmtAdSound(enriched[1].sound)).toBe('Original sound by Nike')
    expect(fmtAdSound(enriched[2].sound)).toBe('Voiceover (the recipe heard)')
    expect(enriched[3].sound).toBeNull()
    expect(adSoundMatches(adRowSound(null, null, 'licensed music', NOW), 'licensed')).toBe(true)
    expect(adSoundMatches(adRowSound(null, null, 'original sound', NOW), 'original')).toBe(true)
    // The recipe's "trending sound" is its own guess: only the measured count is Trending.
    expect(adSoundMatches(adRowSound(null, null, 'trending sound', NOW), 'trending')).toBe(false)
    expect(fmtAdSound(adRowSound(null, null, 'trending sound', NOW))).toBe('Trending sound (the recipe heard)')
  })

  it('links to the sound on TikTok by its id', () => {
    expect(tiktokMusicUrl({ musicId: '7569170629427513360', name: 'Restless' })).toBe('https://www.tiktok.com/music/Restless-7569170629427513360')
    expect(tiktokMusicUrl({ musicId: '123456', name: null })).toBe('https://www.tiktok.com/music/sound-123456')
  })
})

describe('the weekly check', () => {
  const sounds = [{ musicId: '111111', name: 'a' }, { musicId: '222222', name: 'b' }, { musicId: '333333', name: 'c' }, { musicId: '444444', name: 'd' }]
  const row = (id: string, checkedDaysAgo: number | null, skipDays?: number) => ({
    music_id: id, video_count: 10, video_count_prev: null, checked_at_prev: null, last_error: null,
    checked_at: checkedDaysAgo == null ? null : new Date(NOW.getTime() - checkedDaysAgo * 86400000).toISOString(),
    skip_until: skipDays ? new Date(NOW.getTime() + skipDays * 86400000).toISOString() : null,
  })

  it('looks up a sound never checked, or checked 6+ days ago, and not one waiting after an unknown run', () => {
    const rows = new Map([['222222', row('222222', 2)], ['333333', row('333333', 7)], ['444444', row('444444', 9, 3)]])
    expect(dueSounds(sounds, rows, NOW).map((s) => s.musicId)).toEqual(['111111', '333333'])
  })

  it('reads the count from searchMusic.videos, by the sound id in the tag', () => {
    const counts = soundCountsOf([
      { musicMeta: { musicId: '999' }, searchMusic: { musicTag: 'Restless-7569170629427513360', videos: 19700 } },
      { musicMeta: { musicId: '222222' }, searchMusic: { videos: '42' } },
      { searchMusic: { videos: 'n/a' } },
      null,
    ])
    expect(Object.fromEntries(counts)).toEqual({ '7569170629427513360': 19700, '222222': 42 })
  })

  it('writes whole rows, so a batch save never blanks another field', () => {
    const old = { ...row('111111', 7), video_count_prev: 5, checked_at_prev: '2026-11-24T03:15:00Z' }
    expect(soundRow('111111', old, { last_error: 'x' }, 'now')).toEqual({
      music_id: '111111', video_count: 10, checked_at: old.checked_at, video_count_prev: 5, checked_at_prev: '2026-11-24T03:15:00Z',
      skip_until: null, last_error: 'x', updated_at: 'now',
    })
  })
})

describe('the $50 monthly ceiling', () => {
  it('sums this month\'s automatic spend and leaves one-off backfills out', () => {
    expect(sumAutoSpend([{ cost_usd: 1.25 }, { cost_usd: '0.5' }, { cost_usd: 30, units: { mode: 'backfill' } }, { cost_usd: null }])).toBe(1.75)
    expect(monthStartUtc(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe('2026-12-01T00:00:00.000Z')
  })

  it('stops before a batch would take the month past $50, and the page says paused', () => {
    expect(overAutoCeiling(49.9, batchEstimateUsd(25))).toBe(true)
    expect(overAutoCeiling(40, batchEstimateUsd(25))).toBe(false)
    expect(soundCheckPaused(49.95)).toBe(true)
    expect(soundCheckPaused(12)).toBe(false)
    expect(soundCheckPaused(null)).toBe(false)
  })
})
