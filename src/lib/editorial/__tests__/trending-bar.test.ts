/**
 * ENG-599 — the trending bar, and the difference between an account we could not read and one that
 * was quiet.
 *
 * Both numbers in the bar are MEASURED, not chosen: a week of A47 News's real 11 watched accounts,
 * 2026-09-10, 334 posts. The measurement is recorded on the ticket; the parts of it that constrain
 * this code are restated where they bite.
 */
import { describe, expect, it } from 'vitest'

import { clearsTrendingBar, unreadableNotePart } from '../morning-pack-loader'
import { TRENDING_MIN_LIKES, TRENDING_MIN_VIEWS } from '../types'
import type { AccountPost } from '@/lib/ingest/instagram-account-posts'

const post = (over: Partial<AccountPost> = {}): AccountPost => ({
  account: '@rival',
  ownerConfirmed: true,
  caption: 'Something happened',
  postUrl: 'https://instagram.com/p/a',
  postedAt: '2026-09-10T04:00:00.000Z',
  postType: 'Sidecar',
  engagement: null,
  likes: null,
  comments: null,
  views: null,
  ...over,
})

describe('clearsTrendingBar', () => {
  it('admits a post on likes alone', () => {
    // MORE THAN (Andre, 6 Oct 2026): exactly 500 does not clear it, 501 does.
    expect(clearsTrendingBar(post({ likes: TRENDING_MIN_LIKES + 1 }))).toBe(true)
    expect(clearsTrendingBar(post({ likes: TRENDING_MIN_LIKES }))).toBe(false)
  })

  it('admits a video on views alone', () => {
    // MEASURED: over a week this was true of just 6 posts out of 334 that likes had not already
    // caught. It is a video tiebreak, not half a rule — but it is the only traction signal a
    // watched video with hidden likes has.
    expect(clearsTrendingBar(post({ postType: 'Video', views: TRENDING_MIN_VIEWS + 1 }))).toBe(true)
    expect(clearsTrendingBar(post({ postType: 'Video', views: TRENDING_MIN_VIEWS }))).toBe(false)
  })

  it('does NOT let a missing count clear the bar', () => {
    /**
     * The rule this rests on: a null is not a zero AND not a pass. A post whose likes Instagram hid
     * (`-1`, which the parser turns into null) has not demonstrated traction — it has declined to
     * say. Treating null as passing would let every hidden-count post onto the card; treating it as
     * 0 is already wrong for ranking.
     */
    expect(clearsTrendingBar(post())).toBe(false)
    expect(clearsTrendingBar(post({ likes: null, views: null }))).toBe(false)
  })

  it('judges a carousel on likes, because Instagram gives it no views at all', () => {
    // MEASURED: 133 Sidecar posts, 0% carrying a view count. 100% of the 143 Video posts carried
    // one. ENG-603 makes the routine carousel-only, so this is the ordinary case and not the edge.
    const carousel = post({ postType: 'Sidecar', views: null, likes: 650 })
    expect(clearsTrendingBar(carousel)).toBe(true)
    expect(clearsTrendingBar(post({ postType: 'Sidecar', views: null, likes: 499 }))).toBe(false)
  })

  it('holds Andre\'s numbers: more than 500 likes or more than 5,000 views (6 Oct 2026)', () => {
    expect(TRENDING_MIN_LIKES).toBe(500)
    expect(TRENDING_MIN_VIEWS).toBe(5_000)
  })
})

describe('ENG-1072 — a refresh judges a post on a bar scaled to its age', () => {
  const now = new Date('2026-09-10T07:00:00.000Z')
  it('a three-hour-old post needs about 63 likes, not 500', async () => {
    const { trendingBarScale } = await import('../morning-pack-loader')
    const threeHours = post({ postedAt: '2026-09-10T04:00:00.000Z' })
    expect(trendingBarScale(threeHours, now)).toBeCloseTo(3 / 24)
    expect(clearsTrendingBar({ ...threeHours, likes: 64 }, now)).toBe(true)
    expect(clearsTrendingBar({ ...threeHours, likes: 62 }, now)).toBe(false)
    // Without the scale it is the full bar, exactly as every morning has it.
    expect(clearsTrendingBar({ ...threeHours, likes: 64 })).toBe(false)
  })

  it('counts from one hour, keeps the full bar past a day, and the full bar for a post with no time', async () => {
    const { trendingBarScale } = await import('../morning-pack-loader')
    expect(trendingBarScale(post({ postedAt: '2026-09-10T06:50:00.000Z' }), now)).toBeCloseTo(1 / 24)
    expect(trendingBarScale(post({ postedAt: '2026-09-08T07:00:00.000Z' }), now)).toBe(1)
    expect(trendingBarScale(post({ postedAt: null }), now)).toBe(1)
  })

  it('reads the hours since the last card: at least one, at most the day', async () => {
    const { refreshWindowHours } = await import('../morning-pack-loader')
    expect(refreshWindowHours(new Date('2026-09-10T00:30:00.000Z'), now)).toBe(7)
    expect(refreshWindowHours(new Date('2026-09-10T06:59:00.000Z'), now)).toBe(1)
    expect(refreshWindowHours(new Date('2026-09-08T00:00:00.000Z'), now)).toBe(24)
  })
})

describe('ENG-1148 — the watch-list note names our reader\'s spent budget as the cause', () => {
  it('says why, when it is the Apify cap', () => {
    expect(unreadableNotePart(['@a', '@b'], true)).toBe('2 could not be read because our Instagram reader has used up its monthly budget (@a, @b)')
    expect(unreadableNotePart(['@a'], false)).toBe('1 could not be read (@a)')
  })
})
