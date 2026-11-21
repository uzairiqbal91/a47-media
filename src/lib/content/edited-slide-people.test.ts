import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import { PAINTED_PERSON_WITHOUT_SOURCE_CODE } from '@/lib/content/render-ai-reference-carousel'
import { checkEditedSlidePeople, EDITED_PERSON_WITHOUT_SOURCE_CODE, restoreOriginalFaces } from '@/lib/content/edited-slide-people'

/** ENG-2231 — a box edit never ships a drawn real person unflagged, and never changes a real photo's face. */

const solid = (rgb: [number, number, number]) => sharp({ create: { width: 200, height: 250, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer()
const pixel = async (png: Buffer, x: number, y: number) => {
  const { data } = await sharp(png).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return [...data]
}
const face = { x: 0.4, y: 0.2, width: 0.2, height: 0.2 }
const realPhotoSlide = { position: 2, content_asset: { asset_type: 'real_photo' } }
const artworkSlide = { position: 2, content_asset: { asset_type: 'typographic_fallback' } }

describe('checkEditedSlidePeople', () => {
  it('uses the renderer\'s own hold code, so a flagged edit is held and labelled like a painted person', () => {
    expect(EDITED_PERSON_WITHOUT_SOURCE_CODE).toBe(PAINTED_PERSON_WITHOUT_SOURCE_CODE)
  })

  it('flags an edited slide with no real photo that now shows one specific person (the drawn MS Dhoni, 92d6da0d)', async () => {
    const result = await solid([10, 10, 10])
    const checked = await checkEditedSlidePeople({
      sourceSlide: artworkSlide,
      sourcePng: await solid([0, 0, 0]),
      resultPng: result,
      deps: { checkFigure: async () => ({ status: 'figure', what: 'cricketer batting', confidence: 0.9 }) },
    })
    expect(checked.reasonCodes).toEqual([EDITED_PERSON_WITHOUT_SOURCE_CODE])
    expect(checked.record).toEqual({ mode: 'person_check', status: 'figure', what: 'cricketer batting' })
    expect(checked.png).toBe(result)
  })

  it('leaves a clear edit unflagged, and keeps the edit when the check cannot run', async () => {
    const clear = await checkEditedSlidePeople({ sourceSlide: artworkSlide, sourcePng: null, resultPng: await solid([1, 1, 1]), deps: { checkFigure: async () => ({ status: 'clear', confidence: 0.9 }) } })
    expect(clear.reasonCodes).toEqual([])
    const failed = await checkEditedSlidePeople({ sourceSlide: artworkSlide, sourcePng: null, resultPng: await solid([1, 1, 1]), deps: { checkFigure: async () => { throw new Error('vision down') } } })
    expect(failed.reasonCodes).toEqual([])
    expect(failed.record).toMatchObject({ mode: 'person_check', status: 'unavailable', reason: 'vision down' })
  })

  it('on a real photo, puts back the original face where the edit changed it, pixel for pixel', async () => {
    const source = await sharp(await solid([200, 200, 200])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 230, g: 150, b: 120 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    // The edit redrew the face in another colour, and changed the background.
    const result = await sharp(await solid([20, 60, 20])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 90, g: 90, b: 200 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const detectFaces = vi.fn(async () => [face])
    const checkFigure = vi.fn()
    const checked = await checkEditedSlidePeople({ sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result, deps: { detectFaces, checkFigure } })
    expect(checked.record).toEqual({ mode: 'face_restore', faces: 1, restored: 1 })
    expect(await pixel(checked.png, 100, 75)).toEqual([230, 150, 120])
    // The rest of the edit stays.
    expect(await pixel(checked.png, 10, 240)).toEqual([20, 60, 20])
    // A real photo's person is expected: no drawn-person check, no flag.
    expect(checkFigure).not.toHaveBeenCalled()
    expect(checked.reasonCodes).toEqual([])
  })

  it('does not paste a face back where the edit removed the person', async () => {
    const restored = await restoreOriginalFaces({ source: await solid([230, 150, 120]), result: await solid([20, 60, 20]), sourceFaces: [face], resultFaces: [] })
    expect(restored.restored).toBe(0)
    expect(await pixel(restored.png, 100, 75)).toEqual([20, 60, 20])
  })

  it('keeps the edit as it is when the real photo slide cannot be read or scanned', async () => {
    const result = await solid([5, 5, 5])
    const unread = await checkEditedSlidePeople({ sourceSlide: realPhotoSlide, sourcePng: null, resultPng: result })
    expect(unread).toMatchObject({ png: result, reasonCodes: [], record: { mode: 'face_restore', failed: 'source_unreadable' } })
    const unscanned = await checkEditedSlidePeople({ sourceSlide: realPhotoSlide, sourcePng: await solid([1, 1, 1]), resultPng: result, deps: { detectFaces: async () => { throw new Error('face detection unfinished') } } })
    expect(unscanned).toMatchObject({ png: result, record: { mode: 'face_restore', failed: 'face detection unfinished' } })
  })
})
