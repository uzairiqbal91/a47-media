/**
 * ENG-1170 — X post links are recognised, and the best mp4 of an X video is read from X's embed JSON.
 */
import { describe, expect, it } from 'vitest'

import { canonicalXStatusUrl, parseSyndicationVideo, pickVariant, syndicationToken, xIdTime, xStatusId } from '../x-video'

describe('X post links', () => {
  it('reads the post id from every status link shape', () => {
    expect(xStatusId('https://x.com/GulfNews/status/1843567890123456789')).toBe('1843567890123456789')
    expect(xStatusId('https://twitter.com/GulfNews/status/1843567890123456789?s=20')).toBe('1843567890123456789')
    expect(xStatusId('https://mobile.x.com/i/web/status/1843567890123456789')).toBe('1843567890123456789')
    expect(xStatusId('https://x.com/GulfNews/status/1843567890123456789/video/1')).toBe('1843567890123456789')
  })

  it('a profile, a search or a lookalike host is not a post', () => {
    expect(xStatusId('https://x.com/GulfNews')).toBeNull()
    expect(xStatusId('https://x.com/search?q=dubai')).toBeNull()
    expect(xStatusId('https://x.com.evil.io/GulfNews/status/1843567890123456789')).toBeNull()
    expect(xStatusId('not a url')).toBeNull()
  })

  it('the token is derived from the id, with no zeros or dot', () => {
    expect(syndicationToken('1843567890123456789')).toMatch(/^[1-9a-z]+$/)
  })
})

describe('the embed JSON', () => {
  const json = {
    text: 'Rain in Dubai today',
    created_at: '2026-10-09T05:10:00.000Z',
    user: { screen_name: 'GulfNews', followers_count: 1_200_000, is_blue_verified: true },
    mediaDetails: [
      { type: 'photo' },
      {
        type: 'video',
        original_info: { width: 1080, height: 1920 },
        video_info: {
          duration_millis: 31_500,
          variants: [
            { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/x.m3u8' },
            { content_type: 'video/mp4', bitrate: 832_000, url: 'https://video.twimg.com/low.mp4' },
            { content_type: 'video/mp4', bitrate: 2_176_000, url: 'https://video.twimg.com/high.mp4' },
          ],
        },
      },
    ],
  }

  it('takes the highest-bitrate mp4 and what the post says about itself', () => {
    expect(parseSyndicationVideo(json)).toEqual({
      videoUrl: 'https://video.twimg.com/high.mp4',
      sharedFromStatusId: null,
      authorHandle: '@GulfNews',
      authorFollowers: 1_200_000,
      authorVerified: true,
      text: 'Rain in Dubai today',
      postedAt: '2026-10-09T05:10:00.000Z',
      durationSeconds: 31.5,
      width: 1080,
      height: 1920,
      hlsUrl: 'https://video.twimg.com/x.m3u8',
      smallestVideoUrl: 'https://video.twimg.com/low.mp4',
      smallestBitrate: 832_000,
    })
  })

  it('a post with no video, or a video with no mp4, is null', () => {
    expect(parseSyndicationVideo({ ...json, mediaDetails: [{ type: 'photo' }] })).toBeNull()
    expect(parseSyndicationVideo({ ...json, mediaDetails: [{ type: 'video', video_info: { variants: [{ content_type: 'application/x-mpegURL', url: 'x' }] } }] })).toBeNull()
    expect(parseSyndicationVideo(null)).toBeNull()
  })
})

describe('review of ENG-1170', () => {
  const variants = [
    { content_type: 'video/mp4', bitrate: 832_000, url: 'low' },
    { content_type: 'video/mp4', bitrate: 25_000_000, url: 'top' },
    { content_type: 'video/mp4', bitrate: 10_400_000, url: 'mid' },
  ]
  it('picks the best variant that fits the byte cap, never one that would fail as too large', () => {
    expect(pickVariant(variants, 30, 200 * 1024 * 1024)?.url).toBe('top')
    expect(pickVariant(variants, 120, 200 * 1024 * 1024)?.url).toBe('mid')
    expect(pickVariant(variants, 290, 200 * 1024 * 1024)?.url).toBe('low')
  })
  it('one spelling per post: no tracking query, x.com host', () => {
    expect(canonicalXStatusUrl('https://twitter.com/GulfNews/status/1843567890123456789?s=20&t=abc')).toBe('https://x.com/GulfNews/status/1843567890123456789')
    expect(canonicalXStatusUrl('https://mobile.x.com/i/web/status/1843567890123456789')).toBe('https://x.com/i/status/1843567890123456789')
  })
  it('a post sharing someone else\'s video says whose it is', () => {
    expect(parseSyndicationVideo({ mediaDetails: [{ type: 'video', source_status_id_str: '42424242424', video_info: { variants: [{ content_type: 'video/mp4', bitrate: 1, url: 'https://video.twimg.com/a.mp4' }] } }] })?.sharedFromStatusId).toBe('42424242424')
  })
})

describe('review round 2', () => {
  it('an id too long to be a date is no date, never a throw', () => {
    expect(xIdTime('9'.repeat(23))).toBeNull()
    expect(xIdTime('2035362793696727219')!.slice(0, 7)).toBe('2026-03')
  })
})
