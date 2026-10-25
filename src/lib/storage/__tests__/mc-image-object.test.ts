/** ENG-588 (2) — which links the browser fetches through the server's checked download. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { mcImageRunOf, storedPictureFetchUrl } from '@/lib/storage/mc-image-object'

const ORIGIN = 'https://proj.supabase.co'
const SLIDE = `${ORIGIN}/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png`
const HERO = `${ORIGIN}/storage/v1/object/public/hero-images/run-1/hero.png`

beforeEach(() => vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', ORIGIN))
afterEach(() => vi.unstubAllEnvs())

describe('storedPictureFetchUrl', () => {
  it('sends a stored A47 / hero-images link of this project through /api/media/download', () => {
    expect(storedPictureFetchUrl(SLIDE, 'slide-1.png')).toBe(
      `/api/media/download?url=${encodeURIComponent(SLIDE)}&filename=slide-1.png`,
    )
    expect(storedPictureFetchUrl(HERO)).toBe(`/api/media/download?url=${encodeURIComponent(HERO)}&filename=picture`)
  })

  it('fetches a signed link, another bucket, another project or a web photo directly, as before', () => {
    for (const url of [
      `${ORIGIN}/storage/v1/object/sign/A47/CarouselVariants/run-1/v-1/slide-1.png?token=a.b.c`,
      `${ORIGIN}/storage/v1/object/public/ai_videos/u/clip.mp4`,
      'https://other.supabase.co/storage/v1/object/public/A47/CarouselVariants/run-1/v-1/slide-1.png',
      'https://news.example/photo.jpg',
      'not a url',
    ]) {
      expect(storedPictureFetchUrl(url)).toBe(url)
    }
  })
})

describe('mcImageRunOf', () => {
  it('reads the run from the carousel, graphic and hero folders only', () => {
    expect(mcImageRunOf('A47', 'CarouselVariants/run-1/v-1/slide-1.png')).toBe('run-1')
    expect(mcImageRunOf('A47', 'Graphic/run-1/slide.png')).toBe('run-1')
    expect(mcImageRunOf('hero-images', 'run-1/hero.png')).toBe('run-1')
    expect(mcImageRunOf('A47', 'presenters/maya/portrait.png')).toBeNull()
    expect(mcImageRunOf('A47', 'CarouselVariants/run-1')).toBeNull()
    expect(mcImageRunOf('hero-images', 'hero.png')).toBeNull()
  })
})
