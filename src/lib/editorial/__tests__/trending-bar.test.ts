/**
 * ENG-599 — the trending bar, and the difference between an account we could not read and one that
 * was quiet.
 *
 * Both numbers in the bar are MEASURED, not chosen: a week of A47 News's real 11 watched accounts,
 * 2026-09-10, 334 posts. The measurement is recorded on the ticket; the parts of it that constrain
 * this code are restated where they bite.
 */
import { describe, expect, it } from 'vitest'

import { clearsTrendingBar } from '../morning-pack-loader'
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
    expect(clearsTrendingBar(post({ likes: TRENDING_MIN_LIKES }))).toBe(true)
    expect(clearsTrendingBar(post({ likes: TRENDING_MIN_LIKES - 1 }))).toBe(false)
  })

  it('admits a video on views alone', () => {
    // MEASURED: over a week this was true of just 6 posts out of 334 that likes had not already
    // caught. It is a video tiebreak, not half a rule — but it is the only traction signal a
    // watched video with hidden likes has.
    expect(clearsTrendingBar(post({ postType: 'Video', views: TRENDING_MIN_VIEWS }))).toBe(true)
    expect(clearsTrendingBar(post({ postType: 'Video', views: TRENDING_MIN_VIEWS - 1 }))).toBe(false)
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
    const carousel = post({ postType: 'Sidecar', views: null, likes: 150 })
    expect(clearsTrendingBar(carousel)).toBe(true)
    expect(clearsTrendingBar(post({ postType: 'Sidecar', views: null, likes: 99 }))).toBe(false)
  })

  it('holds the measured numbers', () => {
    // A guard on the constants themselves. Raising the likes bar is not a tuning knob: at 200 the
    // measurement showed more than a third of mornings arriving empty.
    expect(TRENDING_MIN_LIKES).toBe(100)
    expect(TRENDING_MIN_VIEWS).toBe(5_000)
  })
})
