import { describe, expect, it } from 'vitest'

import {
  AD_TEMPLATE_IDS,
  daysRunning,
  dedupe,
  engagementRate,
  labelsForRow,
  metaFilesOf,
  sourceAdIdOf,
  storagePathFor,
  templateFormat,
  tiktokPostsToDownload,
  toLibraryRow,
} from '../library-rows.mjs'
import { FORMATS } from '../detect-labels.mjs'

const PULLED_AT = '2026-11-04T10:00:00.000Z'

const metaRow = {
  brand: 'skincare',
  category: 'skincare',
  source: 'meta_ad_library',
  searchedFor: 'La Roche-Posay',
  pulledAt: PULLED_AT,
  advertiser: 'La Roche-Posay',
  link: 'https://www.facebook.com/ads/library/?id=111',
  mediaType: 'VIDEO',
  text: 'Our best sunscreen',
  callToAction: 'Shop now',
  runningSince: '2026-09-21T07:00:00.000Z',
  raw: {
    adArchiveID: '111',
    startDate: 1789974000,
    collationCount: 3,
    publisherPlatform: ['FACEBOOK', 'INSTAGRAM'],
    snapshot: { videos: [{ videoHdUrl: 'https://video.fbcdn.net/a.mp4' }] },
  },
}

const tiktokPost = {
  brand: 'coffee',
  category: 'coffee',
  source: 'tiktok_competitor_profile',
  searchedFor: '@dunkin',
  pulledAt: PULLED_AT,
  advertiser: 'dunkin',
  link: 'https://www.tiktok.com/@dunkin/video/7704055639995075847',
  mediaType: 'VIDEO',
  postedAt: '2026-11-01T10:00:00.000Z',
  plays: 23300,
  lengthSeconds: 6,
  raw: { id: '7704055639995075847', playCount: 23300, diggCount: 993, commentCount: 24, shareCount: 36, collectCount: 50 },
}

describe('templateFormat', () => {
  it('maps the detector name to the ENG-1842 template id where they differ', () => {
    expect(templateFormat('before-after')).toEqual({ format: 'before-and-after', templateId: 'before-and-after' })
  })

  it('keeps shared names and gives their template id', () => {
    for (const f of ['talking-head', 'unboxing', 'reaction', 'presenter', 'motion', 'versus', 'problem', 'reveal']) {
      expect(templateFormat(f)).toEqual({ format: f, templateId: f })
    }
  })

  it('keeps detector-only formats with no template id rather than forcing one', () => {
    expect(templateFormat('slideshow')).toEqual({ format: 'slideshow', templateId: null })
    expect(templateFormat('ugc-creator')).toEqual({ format: 'ugc-creator', templateId: null })
    expect(templateFormat(undefined)).toEqual({ format: 'other', templateId: null })
  })

  it('maps every detector format to a template id or leaves it unmapped, never to a wrong id', () => {
    for (const f of FORMATS) {
      const { templateId } = templateFormat(f)
      expect(templateId === null || AD_TEMPLATE_IDS.includes(templateId)).toBe(true)
    }
  })
})

describe('sourceAdIdOf', () => {
  it('reads each source its own way', () => {
    expect(sourceAdIdOf(metaRow)).toBe('111')
    expect(sourceAdIdOf(tiktokPost)).toBe('7704055639995075847')
    expect(sourceAdIdOf({ source: 'tiktok_creative_center', raw: { adId: '7522318542421245969' } })).toBe('7522318542421245969')
  })

  it('falls back to the post id in a TikTok link', () => {
    expect(sourceAdIdOf({ source: 'tiktok_trending_post', link: 'https://www.tiktok.com/@a/photo/123', raw: {} })).toBe('123')
  })

  it('returns null when there is no id, so the row is skipped', () => {
    expect(sourceAdIdOf({ source: 'meta_ad_library', raw: {} })).toBeNull()
  })
})

describe('daysRunning and engagementRate', () => {
  it('counts whole days from start to pull, from an epoch or ISO start', () => {
    expect(daysRunning(1789974000, PULLED_AT)).toBe(44)
    expect(daysRunning('2026-11-01T10:00:00.000Z', PULLED_AT)).toBe(3)
  })

  it('is null for a missing start or one after the pull', () => {
    expect(daysRunning(null, PULLED_AT)).toBeNull()
    expect(daysRunning('2026-12-01', PULLED_AT)).toBeNull()
  })

  it('divides likes, comments, shares and saves by plays', () => {
    expect(engagementRate({ plays: 1000, likes: 50, comments: 5, shares: 3, saves: 2 })).toBe(0.06)
  })

  it('does not invent a rate without plays', () => {
    expect(engagementRate({ plays: null, likes: 8800 })).toBeNull()
    expect(engagementRate({ plays: 0, likes: 5 })).toBeNull()
  })
})

describe('toLibraryRow', () => {
  it('builds a Meta row with days running, versions and platforms', () => {
    const row = toLibraryRow(metaRow)
    expect(row).toMatchObject({
      category: 'skincare',
      source: 'meta_ad_library',
      source_ad_id: '111',
      media_type: 'VIDEO',
      cta: 'Shop now',
      days_running: 44,
      versions: 3,
      platforms: ['FACEBOOK', 'INSTAGRAM'],
      plays: null,
      engagement_rate: null,
      pulled_at: PULLED_AT,
    })
  })

  it('builds a TikTok row with engagement and no versions', () => {
    const row = toLibraryRow(tiktokPost)
    expect(row).toMatchObject({
      source_ad_id: '7704055639995075847',
      versions: null,
      plays: 23300,
      likes: 993,
      comments: 24,
      shares: 36,
      saves: 50,
      engagement_rate: 0.0473,
      days_running: 3,
      length_seconds: 6,
    })
  })

  it('never sets storage paths or labels, so an upsert cannot wipe stored files or analysis', () => {
    const row = toLibraryRow(tiktokPost)
    expect(row).not.toHaveProperty('storage_paths')
    expect(row).not.toHaveProperty('labels')
    expect(row).not.toHaveProperty('analysis_cost_usd')
  })

  it('skips a row with no id or an unknown source', () => {
    expect(toLibraryRow({ ...metaRow, raw: {} })).toBeNull()
    expect(toLibraryRow({ ...tiktokPost, source: 'youtube' })).toBeNull()
  })
})

describe('dedupe', () => {
  it('keeps one row per (source, source_ad_id), the last pull winning', () => {
    const a = toLibraryRow(tiktokPost)!
    const b = { ...a, plays: 99999 }
    const other = { ...a, source: 'tiktok_trending_post' }
    const out = dedupe([a, null, b, other])
    expect(out).toHaveLength(2)
    expect(out.find((r) => r.source === 'tiktok_competitor_profile')!.plays).toBe(99999)
  })
})

describe('files', () => {
  it('lays files out by category, source and id', () => {
    const row = toLibraryRow(tiktokPost)!
    expect(storagePathFor(row, 'mp4')).toBe('coffee/tiktok_competitor_profile/7704055639995075847.mp4')
    expect(storagePathFor(row, 'jpg', 2)).toBe('coffee/tiktok_competitor_profile/7704055639995075847-2.jpg')
  })

  it('downloads only TikTok posts with no stored file yet', () => {
    const post = toLibraryRow(tiktokPost)!
    const meta = toLibraryRow(metaRow)!
    expect(tiktokPostsToDownload([post, meta])).toEqual([tiktokPost.link])
    expect(tiktokPostsToDownload([post], new Set([`${post.source}:${post.source_ad_id}`]))).toEqual([])
  })

  it('takes a Meta video before its images, and dedupes card images', () => {
    expect(metaFilesOf(metaRow.raw)).toEqual({ video: 'https://video.fbcdn.net/a.mp4', images: [] })
    const imageAd = { snapshot: { images: [{ originalImageUrl: 'https://x/1.jpg' }], cards: [{ originalImageUrl: 'https://x/1.jpg' }, { resizedImageUrl: 'https://x/2.jpg' }] } }
    expect(metaFilesOf(imageAd)).toEqual({ video: null, images: ['https://x/1.jpg', 'https://x/2.jpg'] })
  })
})

describe('labelsForRow', () => {
  it('stores the template format and keeps the detector name, dropping the cost (it has its own column)', () => {
    const out = labelsForRow({ format: 'before-after', hook: { type: 'problem', description: 'x' }, costUsd: 0.01, analysedFrom: 'video' })
    expect(out).toMatchObject({ format: 'before-and-after', detectorFormat: 'before-after', templateId: 'before-and-after', analysedFrom: 'video' })
    expect(out).not.toHaveProperty('costUsd')
  })
})
