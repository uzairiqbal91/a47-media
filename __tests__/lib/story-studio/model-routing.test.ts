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
import { routeShot, isFaceBlockError } from '@/lib/story-studio/model-routing'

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

describe('routeShot — face-aware auto-routing (Seedance-first, HappyHorse only for photoreal faces)', () => {
  it('photoreal (cinematic) + character → HappyHorse (face-safe)', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], hasCharacterReference: true, visualStyle: 'cinematic' })
    expect(route.model).toBe('happyhorse-1.1-r2v')
  })

  it('non-photoreal (anime) + character → Seedance (no face block → seam-capable)', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], hasCharacterReference: true, visualStyle: 'anime' })
    expect(route.model).toBe('seedance-2-0')
  })

  it('face-less shot (no character) even in cinematic → Seedance', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], hasCharacterReference: false, visualStyle: 'cinematic' })
    expect(route.model).toBe('seedance-2-0')
  })

  it('photoreal-character SEAM stays HappyHorse (face wins over the seam → hard cut)', () => {
    const route = routeShot({ durationSec: 5, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], lastFrameUrl: REF_B, hasCharacterReference: true, visualStyle: 'cinematic' })
    expect(route.model).toBe('happyhorse-1.1-r2v')
  })

  it('legacy null style is treated as photoreal (character → HappyHorse, face-safe)', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], hasCharacterReference: true, visualStyle: null })
    expect(route.model).toBe('happyhorse-1.1-r2v')
  })

  it('explicit model override always wins', () => {
    const route = routeShot({ durationSec: 8, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], hasCharacterReference: false, visualStyle: 'anime' }, 'wan2.7-r2v')
    expect(route.model).toBe('wan2.7-r2v')
  })
})

describe('isFaceBlockError (Layer 2 — one-click HappyHorse fallback)', () => {
  it('matches Seedance real-face rejection messages', () => {
    expect(isFaceBlockError('InputImageSensitiveContentDetected.PrivacyInformation')).toBe(true)
    expect(isFaceBlockError('Real person faces detected. Seedance 2.0 ...')).toBe(true)
    expect(isFaceBlockError('Real faces are not supported in reference uploads')).toBe(true)
  })
  it('does not match unrelated errors', () => {
    expect(isFaceBlockError('Invalid generation settings')).toBe(false)
    expect(isFaceBlockError('copyrighted characters')).toBe(false)
    expect(isFaceBlockError(null)).toBe(false)
  })
})

describe('routeShot — credit cost', () => {
  it('charges usage cents from the price list: Seedance 2.0 by tokens, HappyHorse at 15.1¢ a second (ENG-1142)', () => {
    expect(routeShot({ durationSec: 12, keyframeUrl: KEYFRAME, referenceUrls: [] }).creditCost).toBe(441)
    expect(routeShot({ durationSec: 4, keyframeUrl: KEYFRAME, referenceUrls: [REF_A] }).creditCost).toBe(136)
  })
})

describe('routeShot — continuous-seam (first+last) keeps the ratio (gap F)', () => {
  it('seam on a face-safe shot (no override) stays seedance-2-0 with ratio', () => {
    // a face-less continuation shot (no character ref) → Seedance, so the seam chains
    const route = routeShot({ durationSec: 5, keyframeUrl: KEYFRAME, referenceUrls: [], lastFrameUrl: REF_B })
    expect(route.model).toBe('seedance-2-0')
    expect(route.options.ratio).toBe('9:16')
  })

  it('Seedance seam KEEPS refs (e.g. motion board) as reference_image alongside first+last', () => {
    const BOARD = 'https://x.supabase.co/storage/v1/object/public/ai_videos/u1/uploads/story/e1/board.png'
    // anime style → Seedance (non-photoreal, no face block) so we exercise the seam path
    const route = routeShot({ durationSec: 5, keyframeUrl: KEYFRAME, referenceUrls: [BOARD, REF_A], lastFrameUrl: REF_B, visualStyle: 'anime', hasCharacterReference: true })
    const refs = route.options.references as Array<{ role: string; url: string }>
    expect(refs.map(r => r.role)).toEqual(['first_frame', 'last_frame', 'reference_image', 'reference_image'])
    expect(refs[0].url).toBe(KEYFRAME)   // opening keyframe
    expect(refs[1].url).toBe(REF_B)      // last frame (seam)
    expect(refs[2].url).toBe(BOARD)      // motion board kept, not dropped
  })

  // The regression this guards: a wan2.7-r2v override + a continuous seam remaps
  // to wan2.7-i2v (first+last media). That branch dropped `ratio`, so DashScope
  // defaulted to 16:9 even on a 9:16 project.
  it('wan seam (override wan2.7-r2v + lastFrame) → wan2.7-i2v WITH ratio', () => {
    const route = routeShot(
      { durationSec: 5, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], lastFrameUrl: REF_B, aspectRatio: '9:16' },
      'wan2.7-r2v',
    )
    expect(route.model).toBe('wan2.7-i2v')
    expect(route.provider).toBe('dashscope')
    expect(route.options.ratio).toBe('9:16')
    const media = route.options.media as Array<{ type: string }>
    expect(media.map(m => m.type)).toEqual(['first_frame', 'last_frame'])
  })

  it('wan seam threads a non-default 16:9 orientation too', () => {
    const route = routeShot(
      { durationSec: 5, keyframeUrl: KEYFRAME, referenceUrls: [REF_A], lastFrameUrl: REF_B, aspectRatio: '16:9' },
      'wan2.7-r2v',
    )
    expect(route.options.ratio).toBe('16:9')
  })
})
