import { describe, expect, it } from 'vitest'
import {
  customerShowcasePoster,
  ownedShowcasePosterUrl,
  ownedShowcaseVideoUrl,
  preferredShowcaseVideoUrl,
  showcaseStorageTarget,
  showcaseVideoCodecFromHeader,
} from '../showcase-playback'

const VIDEO = 'https://example.supabase.co/storage/v1/object/public/ai_videos/showcase/row.mp4'
const POSTER = 'https://example.supabase.co/storage/v1/object/public/ai-generated-images/showcase/row.jpg'
const SOURCE = 'https://d8j0ntlcm91z4.cloudfront.net/community/clip.mp4'

describe('showcase playback targets', () => {
  it('keeps our stored video and poster, and drops the source clip', () => {
    expect(showcaseStorageTarget(VIDEO)).toEqual({ bucket: 'ai_videos', path: 'showcase/row.mp4' })
    expect(showcaseStorageTarget(POSTER)?.bucket).toBe('ai-generated-images')
    expect(showcaseStorageTarget(SOURCE)).toBeNull()
    expect(showcaseStorageTarget('/inspiration/posters/showcase-recipe.webp')).toBeNull()
    expect(ownedShowcaseVideoUrl({ final_video_url: SOURCE, owned_video_url: VIDEO })).toBe(VIDEO)
    expect(ownedShowcaseVideoUrl({ final_video_url: null, owned_video_url: SOURCE })).toBeNull()
    expect(ownedShowcasePosterUrl(POSTER)).toBe(POSTER)
    expect(ownedShowcasePosterUrl('/inspiration/posters/showcase-recipe.webp')).toBeNull()
    const videoBucketPoster = 'https://example.supabase.co/storage/v1/object/public/ai_videos/showcase/row-poster.jpg'
    expect(ownedShowcasePosterUrl(videoBucketPoster)).toBe(videoBucketPoster)
    expect(ownedShowcasePosterUrl(VIDEO)).toBeNull()
    expect(customerShowcasePoster(videoBucketPoster, 'https://signed.example/poster')).toBe('https://signed.example/poster')
    expect(customerShowcasePoster(videoBucketPoster, null)).toBe('')
    expect(customerShowcasePoster('/inspiration/posters/showcase-recipe.webp', null)).toBe('/inspiration/posters/showcase-recipe.webp')
  })

  it('prefers an H.264 copy over an HEVC original stored beside it', () => {
    const hevc = 'https://example.supabase.co/storage/v1/object/public/ai_videos/showcase/final.mp4'
    const h264 = 'https://example.supabase.co/storage/v1/object/public/ai_videos/showcase/copy.mp4'
    const ftyp = (major: string, ...compatible: string[]) => {
      const body = Buffer.concat([
        Buffer.from(major),
        Buffer.alloc(4),
        ...compatible.map((brand) => Buffer.from(brand)),
      ])
      const header = Buffer.alloc(8)
      header.writeUInt32BE(8 + body.length, 0)
      header.write('ftyp', 4)
      return Buffer.concat([header, body])
    }

    expect(showcaseVideoCodecFromHeader(ftyp('isom', 'isom', 'iso2', 'avc1', 'mp41'))).toBe('h264')
    expect(showcaseVideoCodecFromHeader(ftyp('isom', 'isom', 'iso2', 'hvc1', 'mp41'))).toBe('hevc')
    expect(showcaseVideoCodecFromHeader(ftyp('isom', 'isom', 'iso2', 'mp41'))).toBe('unknown')
    expect(preferredShowcaseVideoUrl([
      { url: hevc, codec: 'hevc' },
      { url: h264, codec: 'h264' },
    ])).toBe(h264)
    expect(preferredShowcaseVideoUrl([
      { url: hevc, codec: 'unknown' },
      { url: h264, codec: 'h264' },
    ])).toBe(h264)
    expect(preferredShowcaseVideoUrl([
      { url: hevc, codec: 'unknown' },
      { url: h264, codec: 'unknown' },
    ])).toBe(hevc)
    expect(preferredShowcaseVideoUrl([])).toBeNull()
  })
})
