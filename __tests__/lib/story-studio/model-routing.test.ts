/**
 * Tests for `routeShot` in `src/lib/story-studio/model-routing.ts`.
 *
 * Pins the Spike-A-resolved routing contract: character shots → HappyHorse
 * r2v with the keyframe as the FIRST reference_image (r2v rejects
 * first_frame media); reference-free shots → Seedance 2.0 with the keyframe
 * honored exactly via a first_frame-role reference. Credit cost = duration
 * (720p flat rate).
 */
import { describe, it, expect } from 'vitest'
import { routeShot } from '@/lib/story-studio/model-routing'

const KEYFRAME = 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/uploads/story/e1/kf-s1.png'
const REF_A = 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/uploads/story/e1/a.png'
const REF_B = 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/uploads/story/e1/b.png'

describe('routeShot — character shots (references present)', () => {
  it('routes to happyhorse-1.1-r2v on dashscope', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A] })
    expect(route.model).toBe('happyhorse-1.1-r2v')
    expect(route.provider).toBe('dashscope')
  })

  it('puts the keyframe FIRST in media, as reference_image (never first_frame)', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A, REF_B] })
    const media = route.options.media as Array<{ type: string; url: string }>
    expect(media[0]).toMatchObject({ type: 'reference_image', url: KEYFRAME })
    expect(media.every(m => m.type === 'reference_image')).toBe(true)
  })

  it('caps media at 5 items (keyframe + 4 refs)', () => {
    const refs = [REF_A, REF_B, REF_A, REF_B, REF_A, REF_B]
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: refs })
    expect((route.options.media as unknown[]).length).toBe(5)
  })

  it('sets ratio for HappyHorse R2V (required so DashScope renders vertical, not 16:9)', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A] })
    expect(route.options.ratio).toBe('9:16')
  })

  it('threads a non-default project orientation into the DashScope ratio', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], aspectRatio: '16:9' })
    expect(route.options.ratio).toBe('16:9')
  })
})

describe('routeShot — reference-free shots', () => {
  it('routes to seedance-2-0 on byteplus with the keyframe as first_frame role', () => {
    const route = routeShot({ durationSec: 6, keyframeUrl: KEYFRAME, referenceUrls: [] })
    expect(route.model).toBe('seedance-2-0')
    expect(route.provider).toBe('byteplus')
    expect(route.options.ratio).toBe('9:16')
    const refs = route.options.references as Array<{ type: string; role: string; url: string }>
    expect(refs).toEqual([{ type: 'image', url: KEYFRAME, role: 'first_frame' }])
  })
})

describe('routeShot — credit cost', () => {
  it('charges duration × 1 at 720p on both providers', () => {
    expect(routeShot({ durationSec: 12, keyframeUrl: KEYFRAME, referenceUrls: [] }).creditCost).toBe(12)
    expect(routeShot({ durationSec: 4, keyframeUrl: KEYFRAME, referenceUrls: [REF_A] }).creditCost).toBe(4)
  })
})
