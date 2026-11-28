import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { allowPhotoExtension, extensionFitsLayout, fitPhotoToWindow, withPhotoExtender, type ContainedPhotoWordRow, type PhotoExtender } from '@/lib/content/carousel-photo-window'
import { readSlidePhotoRequest, slideRunnerUp } from '@/lib/content/carousel-slide-photo-request'
import type { CarouselImageAssignment } from '@/lib/content/carousel-image-matcher'
import { resolveRealAsset } from '@/lib/content/render-html-carousel'

/** A photo with lettering across its whole width: shown whole in a narrow window, over a blur unless extended. */
const bannerPhoto = () => sharp({ create: { width: 850, height: 500, channels: 3, background: { r: 30, g: 90, b: 160 } } })
  .composite([{ input: Buffer.from('<svg width="850" height="500"><rect x="20" y="40" width="810" height="60" fill="white"/></svg>'), left: 0, top: 0 }])
  .png().toBuffer()
const wide = [{ x: 0.02, y: 0.08, width: 0.96, height: 0.12 }]

function operatorAssignment(extra: Record<string, unknown>): CarouselImageAssignment {
  return {
    slidePosition: 1,
    candidateId: 'operator-photo-1',
    semanticRelevance: 1,
    entityMatch: 1,
    sameEvent: true,
    totalScore: 1,
    reasonCodes: [],
    rationale: 'test',
    candidate: { id: 'operator-photo-1', imageUrl: 'https://img.example/a.jpg', sourceUrl: 'https://news.example/a', sourceName: 'Photo: news.example', ...extra },
  } as unknown as CarouselImageAssignment
}

/** Resolves the operator-photo slide in a render scope, then fits what it placed into a portrait window. */
async function placeAndFit(extra: Record<string, unknown>) {
  const extender = vi.fn<PhotoExtender>(async ({ width, height, photo, rect }) => sharp({ create: { width, height, channels: 3, background: { r: 0, g: 200, b: 0 } } })
    .composite([{ input: photo, left: rect.left, top: rect.top }]).png().toBuffer())
  const fitted = await withPhotoExtender(extender, async () => {
    const resolved = await resolveRealAsset(operatorAssignment(extra), 'test-model', false, { bytes: await bannerPhoto() })
    const placed = Buffer.from(resolved!.resolvedImageUrl!.split(',')[1], 'base64')
    return fitPhotoToWindow(placed, 300, 500, { protect: wide })
  })
  return { fitted, extender }
}

describe('ENG-2459 — a runner-up swapped in is extended like a first-choice photo', () => {
  it('a swapped-in runner-up (kept + keptSwap) is extended past its edges, not put on a blur of itself', async () => {
    const { fitted, extender } = await placeAndFit({ kept: true, keptSwap: true })
    expect(extender).toHaveBeenCalledTimes(1)
    expect(fitted.edits).toEqual(['text_safe_contain_extended'])
  })

  it('the operator\'s own upload is never extended', async () => {
    const { fitted, extender } = await placeAndFit({})
    expect(extender).not.toHaveBeenCalled()
    expect(fitted.edits).toContain('text_safe_contain_on_blur')
  })

  it('a photo kept for new words (not a swap) keeps its old behaviour', async () => {
    const { extender } = await placeAndFit({ kept: true })
    expect(extender).not.toHaveBeenCalled()
  })

  it('the swap request is marked by the server and survives the trip on the render copy', () => {
    const metadata = { slides: [{ position: 2, photo_desk: { runner_ups: [{ candidate_id: 'c1', image_url: 'https://img.example/1.jpg', source_url: 'https://news.example/1' }] } }] }
    const swap = slideRunnerUp(metadata, 2, 'c1')
    expect(swap).toMatchObject({ kind: 'keep_photo', swapped: true })
    expect(readSlidePhotoRequest({ photo_request: swap })).toMatchObject({ swapped: true })
    // A kept photo without the flag stays unflagged; a non-boolean flag is no flag.
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'https://img.example/1.jpg', sourceUrl: 'https://x' } })).not.toHaveProperty('swapped')
    expect(readSlidePhotoRequest({ photo_request: { kind: 'keep_photo', imageUrl: 'https://img.example/1.jpg', sourceUrl: 'https://x', swapped: 'yes' } })).not.toHaveProperty('swapped')
  })

  it('review — a render made before the runners-up left them out may offer the brand\'s product photo, a video still or the operator\'s own: swapped as is, never extended', () => {
    for (const id of ['brand-product-photo', 'video-still-3', 'operator-photo-1']) {
      const metadata = { slides: [{ position: 2, photo_desk: { runner_ups: [{ candidate_id: id, image_url: 'https://img.example/1.jpg', source_url: 'https://news.example/1' }] } }] }
      const swap = slideRunnerUp(metadata, 2, id)
      expect(swap).toMatchObject({ kind: 'keep_photo' })
      expect(swap).not.toHaveProperty('swapped')
    }
  })
})

describe('ENG-2459 — a template slide composed again for new words reuses the photo\'s extension where it still fits', () => {
  // The banner photo is shown whole 176 px tall in a 300 x 500 window; its lettering is its top fifth.
  const extendOk: PhotoExtender = async ({ width, height, photo, rect }) => sharp({ create: { width, height, channels: 3, background: { r: 0, g: 200, b: 0 } } })
    .composite([{ input: photo, left: rect.left, top: rect.top }]).png().toBuffer()

  async function fitEach(layouts: ContainedPhotoWordRow[][], answer: 'extend' | 'refuse') {
    const extender = vi.fn<PhotoExtender>(async (params) => (answer === 'refuse' ? null : extendOk(params)))
    const photo = await bannerPhoto()
    const fits = await withPhotoExtender(extender, async () => {
      allowPhotoExtension(photo)
      const out = []
      for (const wordRows of layouts) out.push(await fitPhotoToWindow(photo, 300, 500, { protect: wide, wordRows }))
      return out
    })
    return { fits, extender }
  }

  // production 98f1c8c1 — the next layout's words a little taller: the photo would move a few px.
  const near = [[{ y0: 0, y1: 220, title: true }], [{ y0: 0, y1: 236, title: true }]]
  // Words over the top, then over the foot: the first place would put the second layout's words on the photo.
  const apart = [[{ y0: 0, y1: 220, title: true }], [{ y0: 280, y1: 500, title: true }]]

  it('a layout whose words stay clear of the first place takes that same extension: one paid call, no blur', async () => {
    const { fits, extender } = await fitEach(near, 'extend')
    expect(extender).toHaveBeenCalledTimes(1)
    expect(fits.map((fit) => fit.edits)).toEqual([['text_safe_contain_extended'], ['text_safe_contain_extended']])
    expect(fits[1].letterbox).toEqual(fits[0].letterbox)
    expect(fits[1].photoRect).toEqual(fits[0].letterbox)
    expect(Buffer.compare(fits[0].raw, fits[1].raw)).toBe(0)
  })

  it('review — a layout the first place would put words on is extended at its own place, never handed the photo under its words', async () => {
    const { fits, extender } = await fitEach(apart, 'extend')
    expect(extender).toHaveBeenCalledTimes(2)
    expect(fits.map((fit) => fit.edits)).toEqual([['text_safe_contain_extended'], ['text_safe_contain_extended']])
    const [, second] = fits
    // The second photo lies clear of the second layout's words (280-500).
    expect(second.letterbox!.top + second.letterbox!.height).toBeLessThanOrEqual(280)
  })

  it('a refused try is never handed on: the next layout is tried at its own place, and with no picture the blur stands', async () => {
    const { fits, extender } = await fitEach(near, 'refuse')
    expect(extender).toHaveBeenCalledTimes(2)
    expect(fits.map((fit) => fit.edits)).toEqual([['text_safe_contain_on_blur'], ['text_safe_contain_on_blur']])
  })

  it('review — a reused place never puts a headline on the photo where its own place kept only body text there', () => {
    // Photo 200 px. Own place 124: body rows 100-120 do not touch it; at 90 the headline (60-100) would cover 10 px.
    const rows = [{ y0: 60, y1: 100, title: true }, { y0: 330, y1: 344 }]
    expect(extensionFitsLayout(200, 90, 124, rows, [])).toBe(false)
    expect(extensionFitsLayout(200, 90, 124, rows.map((row) => ({ y0: row.y0, y1: row.y1 })), [])).toBe(true)
  })

  it('another window size is its own extension', async () => {
    const extender = vi.fn<PhotoExtender>(extendOk)
    const photo = await bannerPhoto()
    await withPhotoExtender(extender, async () => {
      allowPhotoExtension(photo)
      await fitPhotoToWindow(photo, 300, 500, { protect: wide })
      await fitPhotoToWindow(photo, 320, 540, { protect: wide })
    })
    expect(extender).toHaveBeenCalledTimes(2)
  })

  it('extensionFitsLayout — never more of the photo\'s lettering or people under the words; at most a tenth of it more otherwise', () => {
    const rows = [{ y0: 0, y1: 100 }]
    // Body words. Photo 200 px tall, best placed at 124 (clear). At 90 the words cover 10 px of it, none of its lettering (lower half).
    const lower = [{ x: 0, y: 0.5, width: 1, height: 0.5 }]
    expect(extensionFitsLayout(200, 90, 124, rows, lower)).toBe(true)
    // Lettering at its top: the words now lie on it.
    expect(extensionFitsLayout(200, 90, 124, rows, [{ x: 0, y: 0, width: 1, height: 0.2 }])).toBe(false)
    // 40 px of the photo under the words (more than a tenth of 200 and the 24 px gap).
    expect(extensionFitsLayout(200, 60, 124, rows, lower)).toBe(false)
    expect(extensionFitsLayout(200, 124, 124, rows, lower)).toBe(true)
  })
})
