/**
 * ENG-598 (ENG-594 U4) — `parseTikTokAccountPost`.
 *
 * Row shapes below are the real ones the actor returned in the 2026-09-10 spike
 * (`clockworks/tiktok-scraper`, profile mode). The two refusals this file exists to pin — pinned
 * posts and the precise window cut — are both things the actor will NOT do for us, so if these
 * tests go the number on the morning card becomes wrong rather than absent.
 */
import { describe, expect, it } from 'vitest'

import { oldestPostDateFor, parseTikTokAccountPost } from '../tiktok-account-posts'

const NOW = new Date('2026-09-10T06:00:00.000Z')
const SINCE = new Date(NOW.getTime() - 24 * 3_600_000) // 2026-09-09T06:00:00Z

/** A real row, trimmed to the fields the parser reads. */
const row = (over: Record<string, unknown> = {}) => ({
  id: '7548000000000000000',
  text: 'Chloé Zhao defends comic book movies',
  createTimeISO: '2026-09-10T01:45:00.000Z',
  webVideoUrl: 'https://www.tiktok.com/@varietymagazine/video/7548000000000000000',
  authorMeta: { name: 'varietymagazine' },
  diggCount: 329,
  playCount: 5922,
  commentCount: 12,
  isPinned: false,
  isSlideshow: false,
  ...over,
})

describe('parseTikTokAccountPost', () => {
  it('reads a real post, carrying views and likes separately', () => {
    const post = parseTikTokAccountPost(row(), '@varietymagazine', SINCE)
    expect(post).not.toBeNull()
    expect(post!.views).toBe(5922)
    expect(post!.likes).toBe(329)
    expect(post!.comments).toBe(12)
    // `engagement` stays likes + comments, as on Instagram — views are NOT folded in, or the two
    // halves of Andre's "100 likes or 5,000 views" bar could never be asked separately.
    expect(post!.engagement).toBe(341)
    expect(post!.postUrl).toContain('tiktok.com')
  })

  it('DROPS a pinned post, however big its numbers', () => {
    /**
     * MEASURED 2026-09-10: `@washingtonpost` returned a 7-month-old pinned post at 6,300,000 views
     * ahead of that morning's news at 3,205. The actor offers no `skipPinned` input, so this
     * function is the only place it can be refused — and a pinned post clears any traction bar
     * every morning, forever, and always outranks real news.
     */
    const pinned = row({
      isPinned: true,
      playCount: 6_300_000,
      diggCount: 484_800,
      createTimeISO: '2026-09-10T05:00:00.000Z', // INSIDE the window — the date filter cannot save us
    })
    expect(parseTikTokAccountPost(pinned, '@washingtonpost', SINCE)).toBeNull()
  })

  it('DROPS a post older than the window, because the actor only filters by day', () => {
    // MEASURED: asking for `2026-09-09` returned a post from 2026-09-09T01:00:00Z — about 30 hours
    // old, not 24. Without this cut "today's chatter" quietly becomes "the last day or two".
    const stale = row({ createTimeISO: '2026-09-09T01:00:00.000Z' })
    expect(parseTikTokAccountPost(stale, '@varietymagazine', SINCE)).toBeNull()
    // One minute inside the window survives, so the comparison is a real boundary and not a
    // day-rounding in disguise.
    const fresh = row({ createTimeISO: '2026-09-09T06:01:00.000Z' })
    expect(parseTikTokAccountPost(fresh, '@varietymagazine', SINCE)).not.toBeNull()
  })

  it('drops a post whose time it cannot read rather than assuming it is recent', () => {
    // "We could not tell when this was posted" must not become "it is from today".
    expect(parseTikTokAccountPost(row({ createTimeISO: undefined }), '@x', SINCE)).toBeNull()
    expect(parseTikTokAccountPost(row({ createTimeISO: 'not a date' }), '@x', SINCE)).toBeNull()
  })

  it('drops the actor’s marker rows', () => {
    // Both measured in the spike. They carry no caption or url so they would fall out anyway;
    // refusing them by name keeps that from being an accident of field order.
    expect(parseTikTokAccountPost({ error: 'This profile/hashtag does not exist.' }, '@x', SINCE)).toBeNull()
    expect(parseTikTokAccountPost(
      { note: 'Profile has no videos (or is behind a login wall)' }, '@x', SINCE,
    )).toBeNull()
  })

  it('attributes a repost to the account that OWNS it, not the one queried', () => {
    // Same rule as the Instagram reader: a listing returns collabs and reposts owned by others, and
    // stamping the queried handle on those puts a wrong factual claim on the morning card.
    const post = parseTikTokAccountPost(
      row({ authorMeta: { name: 'someoneelse' } }), '@varietymagazine', SINCE,
    )
    expect(post!.account).toBe('@someoneelse')
    expect(post!.ownerConfirmed).toBe(true)
  })

  it('falls back to the queried handle when the row names no owner, and says so', () => {
    const post = parseTikTokAccountPost(row({ authorMeta: undefined }), '@varietymagazine', SINCE)
    expect(post!.account).toBe('@varietymagazine')
    expect(post!.ownerConfirmed).toBe(false)
  })

  it('keeps a missing count NULL rather than zero', () => {
    // A number the platform did not report is not a score of nothing, and ranking it as zero is how
    // an unread field becomes a factual claim about somebody's post.
    const post = parseTikTokAccountPost(
      row({ playCount: undefined, diggCount: undefined, commentCount: undefined }), '@x', SINCE,
    )
    expect(post!.views).toBeNull()
    expect(post!.likes).toBeNull()
    expect(post!.engagement).toBeNull()
  })

  it('marks a photo carousel the way Instagram spells it', () => {
    // One downstream comparison should serve both platforms.
    expect(parseTikTokAccountPost(row({ isSlideshow: true }), '@x', SINCE)!.postType).toBe('Sidecar')
    expect(parseTikTokAccountPost(row(), '@x', SINCE)!.postType).toBe('Video')
  })

  it('drops a post with no caption — there is nothing to steer on', () => {
    expect(parseTikTokAccountPost(row({ text: '' }), '@x', SINCE)).toBeNull()
  })
})

describe('oldestPostDateFor', () => {
  it('renders the day the actor wants, and only the day', () => {
    // The actor takes YYYY-MM-DD. Sending an instant is silently truncated by it, which is exactly
    // the trap that makes the in-code cut above load-bearing.
    expect(oldestPostDateFor(new Date('2026-09-09T06:00:00.000Z'))).toBe('2026-09-09')
  })
})

describe('isEmptyWindowMarker (ENG-1082)', () => {
  it('reads "no videos found to match the filter" as a quiet account, not a broken one', async () => {
    const { isEmptyWindowMarker } = await import('../tiktok-account-posts')
    expect(isEmptyWindowMarker('No videos found to match the filter')).toBe(true)
    expect(isEmptyWindowMarker('Profile is private')).toBe(false)
    expect(isEmptyWindowMarker('User not found')).toBe(false)
  })
})
