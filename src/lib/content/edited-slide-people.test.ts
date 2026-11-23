import sharp from 'sharp'
import { aiImageLabelBox } from './ai-image-label'
import { describe, expect, it, vi } from 'vitest'

import {
  checkEditedSlidePeople,
  deckCodesAfterEdit,
  EDITED_PERSON_UNCHECKED_CODE,
  EDITED_FACE_RESTORED_CODE,
  EDITED_PERSON_DRAWN_CODE,
  EDITED_PERSON_SKETCHED_CODE,
  EDITED_REAL_FACE_CHANGED_CODE,
  editAsksForFaceChange,
  editAsksForSketch,
  editedSlideCodes,
  restoreOriginalFaces,
  slideShowsRealPhoto,
} from '@/lib/content/edited-slide-people'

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
  describe('ENG-2233 PR B — an edit asked for a sketch of the person', () => {
    const figure = async () => ({ status: 'figure' as const, what: 'man in a jacket, drawn', confidence: 0.9 })
    const run = async (readsAsPhoto: (() => Promise<boolean | null>) | undefined, sketchAsked = true) => checkEditedSlidePeople({
      sourceSlide: artworkSlide, sourcePng: await solid([0, 0, 0]), resultPng: await solid([10, 10, 10]),
      deps: { checkFigure: figure, ...(readsAsPhoto ? { readsAsPhoto } : {}) },
      ...(sketchAsked ? { sketchAsked: true } : {}),
    })

    it('a clearly drawn person is a note, never the held "drew a person"', async () => {
      const checked = await run(async () => false)
      expect(checked.reasonCodes).toEqual([EDITED_PERSON_SKETCHED_CODE])
      expect(checked.record).toMatchObject({ mode: 'person_check', status: 'figure', sketch_asked: true, reads_as_photo: false })
    })

    it('a photo-like result, or one that cannot be read, stays held', async () => {
      expect((await run(async () => true)).reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
      expect((await run(async () => null)).reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
      expect((await run(async () => { throw new Error('vision down') })).reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
    })

    it('never on a slide with a real photo (or one whose record does not say): its new face stays held', async () => {
      const readsAsPhoto = vi.fn(async () => false)
      const checked = await checkEditedSlidePeople({
        sourceSlide: realPhotoSlide, sourcePng: await solid([0, 0, 0]), resultPng: await solid([10, 10, 10]), sketchAsked: true,
        deps: { detectFaces: async (png: Buffer) => ((await sharp(png).stats()).channels[0].mean > 5 ? [face] : []), readsAsPhoto },
      })
      expect(checked.reasonCodes).toContain(EDITED_PERSON_DRAWN_CODE)
      expect(readsAsPhoto).not.toHaveBeenCalled()
    })

    it('without a sketch ask nothing more is read', async () => {
      const readsAsPhoto = vi.fn(async () => false)
      expect((await run(readsAsPhoto, false)).reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
      expect(readsAsPhoto).not.toHaveBeenCalled()
    })

    it('reads a sketch ask from the instruction, never a photo ask', () => {
      for (const ask of ['make him a pencil sketch', 'add a drawing of Jensen Huang here', 'turn the picture into a cartoon', 'line art of the CEO', 'turn it into an illustration', 'hand-drawn portrait of the minister']) {
        expect(editAsksForSketch(ask), ask).toBe(true)
      }
      for (const other of ['put a verified archival photo of MS Dhoni', 'replace the background with blue', 'a realistic portrait of the CEO drawn from life', 'pink background',
        'draw attention to the minister and add him by the podium', 'figures drawn from the report', 'illustrate the point', 'ink-blue background', 'a sketch of the CEO as a photo']) {
        expect(editAsksForSketch(other), other).toBe(false)
      }
    })
  })

  it('flags an edited slide with no real photo that now shows one specific person (the drawn MS Dhoni, 92d6da0d)', async () => {
    const result = await solid([10, 10, 10])
    const checked = await checkEditedSlidePeople({
      sourceSlide: artworkSlide,
      sourcePng: await solid([0, 0, 0]),
      resultPng: result,
      deps: { checkFigure: async () => ({ status: 'figure', what: 'cricketer batting', confidence: 0.9 }) },
    })
    expect(checked.reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
    expect(checked.record).toEqual({ mode: 'person_check', status: 'figure', what: 'cricketer batting' })
    expect(checked.png).toBe(result)
  })

  it('leaves a clear edit unflagged; a check that cannot run flags the slide, never a silent pass', async () => {
    const clear = await checkEditedSlidePeople({ sourceSlide: artworkSlide, sourcePng: null, resultPng: await solid([1, 1, 1]), deps: { checkFigure: async () => ({ status: 'clear', confidence: 0.9 }) } })
    expect(clear.reasonCodes).toEqual([])
    const failed = await checkEditedSlidePeople({ sourceSlide: artworkSlide, sourcePng: null, resultPng: await solid([1, 1, 1]), deps: { checkFigure: async () => { throw new Error('vision down') } } })
    expect(failed.reasonCodes).toEqual([EDITED_PERSON_UNCHECKED_CODE])
    expect(failed.record).toMatchObject({ mode: 'person_check', status: 'unavailable', reason: 'vision down' })
    const unavailable = await checkEditedSlidePeople({ sourceSlide: artworkSlide, sourcePng: null, resultPng: await solid([1, 1, 1]), deps: { checkFigure: async () => ({ status: 'unavailable', reason: 'timeout' }) } })
    expect(unavailable.reasonCodes).toEqual([EDITED_PERSON_UNCHECKED_CODE])
  })

  it('treats a real photo the template left off the slide as no real photo: the drawn-person check runs', async () => {
    expect(slideShowsRealPhoto({ content_asset: { asset_type: 'real_photo', rendered: false } })).toBe(false)
    expect(slideShowsRealPhoto({ status: 'failed', content_asset: { asset_type: 'real_photo' } })).toBe(false)
    const checked = await checkEditedSlidePeople({
      sourceSlide: { position: 2, content_asset: { asset_type: 'real_photo', rendered: false } },
      sourcePng: null,
      resultPng: await solid([1, 1, 1]),
      deps: { checkFigure: async () => ({ status: 'figure', what: 'man batting', confidence: 0.8 }) },
    })
    expect(checked.reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
  })

  it('on a real photo, flags a face the edit added (or moved): it was drawn', async () => {
    const stadium = await solid([40, 90, 40])
    const added = await checkEditedSlidePeople({
      sourceSlide: realPhotoSlide,
      sourcePng: stadium,
      resultPng: await solid([40, 90, 41]),
      // The stadium had nobody; the edit added a batsman in the foreground.
      deps: { detectFaces: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([face]) },
    })
    expect(added.reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
    expect(added.record).toEqual({ mode: 'face_restore', faces: 0, restored: 0, new_faces: 1, changed_faces: 0 })
    const moved = await checkEditedSlidePeople({
      sourceSlide: realPhotoSlide,
      sourcePng: stadium,
      resultPng: await solid([40, 90, 41]),
      deps: { detectFaces: vi.fn().mockResolvedValueOnce([face]).mockResolvedValueOnce([{ ...face, x: face.x + 0.12 }]) },
    })
    // Shifted too far to be the same face: never pasted at its old place, flagged instead.
    expect(moved.record).toEqual({ mode: 'face_restore', faces: 1, restored: 0, new_faces: 1, changed_faces: 0 })
    expect(moved.reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
  })

  it('on a real photo, puts back the original face where the edit changed it, pixel for pixel', async () => {
    const source = await sharp(await solid([200, 200, 200])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 230, g: 150, b: 120 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    // The edit redrew the face with a slight drift, and repainted the background.
    const result = await sharp(await solid([20, 60, 20])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 215, g: 160, b: 110 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const detectFaces = vi.fn(async () => [face])
    const checkFigure = vi.fn()
    const checked = await checkEditedSlidePeople({ sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result, deps: { detectFaces, checkFigure } })
    expect(checked.record).toEqual({ mode: 'face_restore', faces: 1, restored: 1, new_faces: 0, changed_faces: 0 })
    expect(await pixel(checked.png, 100, 75)).toEqual([230, 150, 120])
    // The rest of the edit stays, the box's corners included (an ellipse, not a rectangle, is put back).
    expect(await pixel(checked.png, 10, 240)).toEqual([20, 60, 20])
    expect(await pixel(checked.png, 75, 45)).toEqual([20, 60, 20])
    // A real photo's person is expected: no drawn-person check, no hold; a review note says the face was kept.
    expect(checkFigure).not.toHaveBeenCalled()
    expect(checked.reasonCodes).toEqual([EDITED_FACE_RESTORED_CODE])
  })

  it('never pastes a face back where the edit was aimed at it, or moved it: flagged as changed instead', async () => {
    const source = await solid([200, 200, 200])
    const result = await solid([20, 60, 20])
    // "Replace him with MS Dhoni": the box is on his face, and the new face is drawn in the same place.
    const aimed = await checkEditedSlidePeople({
      sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result,
      selection: { type: 'bbox', x1: 380, y1: 180, x2: 620, y2: 420 },
      deps: { detectFaces: vi.fn().mockResolvedValueOnce([face]).mockResolvedValueOnce([face]) },
    })
    expect(aimed.record).toEqual({ mode: 'face_restore', faces: 1, restored: 0, new_faces: 0, changed_faces: 1 })
    expect(aimed.reasonCodes).toEqual([EDITED_REAL_FACE_CHANGED_CODE])
    expect(await pixel(aimed.png, 100, 75)).toEqual([20, 60, 20])
    // A background edit that shifted the person a little: not pasted at the old place (it would double the face).
    const shifted = await checkEditedSlidePeople({
      sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result,
      selection: { type: 'whole' },
      deps: { detectFaces: vi.fn().mockResolvedValueOnce([face]).mockResolvedValueOnce([{ ...face, x: face.x + 0.04 }]) },
    })
    expect(shifted.record).toMatchObject({ restored: 0, new_faces: 0, changed_faces: 1 })
    expect(shifted.reasonCodes).toEqual([EDITED_REAL_FACE_CHANGED_CODE])
  })

  it('ENG-2231 — an edit asked to change the face never gets the original face pasted back: held as changed', async () => {
    const source = await sharp(await solid([200, 200, 200])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 230, g: 150, b: 120 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const result = await sharp(await solid([200, 200, 200])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 215, g: 160, b: 110 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    // "Make him smile", no area picked: the same face in place, which a background edit would get back.
    const checked = await checkEditedSlidePeople({
      sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result, faceChangeAsked: true,
      deps: { detectFaces: vi.fn(async () => [face]), checkFigure: vi.fn() },
    })
    expect(checked.record).toEqual({ mode: 'face_restore', faces: 1, restored: 0, new_faces: 0, changed_faces: 1, face_change_asked: true })
    // An AI-changed real face is an AI image of a real person: labelled and `ai_person_likeness`, beside the hold.
    expect(checked.reasonCodes).toEqual([EDITED_REAL_FACE_CHANGED_CODE, 'ai_person_likeness'])
    expect(await pixel(checked.png, 100, 75)).toEqual([215, 160, 110])
    expect(checked.png.equals(result)).toBe(false)
  })

  it('ENG-2294 — the label on an edit asked to change a face keeps clear of the words it is given', async () => {
    const source = await solid([200, 200, 200])
    const result = await solid([190, 190, 190])
    const run = (labelAvoid?: Array<{ x: number; y: number; width: number; height: number }>) => checkEditedSlidePeople({
      sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result, faceChangeAsked: true,
      deps: { detectFaces: vi.fn(async () => [face]), checkFigure: vi.fn() },
      ...(labelAvoid ? { labelAvoid } : {}),
    })
    // The words fill the bottom of the 200×250 slide.
    const words = [{ x: 0, y: 180, width: 200, height: 70 }]
    const plain = await run()
    const clear = await run(words)
    const bottomLeft = aiImageLabelBox(200, 250)
    const chosen = aiImageLabelBox(200, 250, words)
    expect(chosen.corner).toBe('top_left')
    const centre = (box: { x: number; y: number; width: number; height: number }) => [Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)] as const
    // Without the words, the label is bottom-left; with them, it moves to the top and the words' corner is untouched.
    expect(await pixel(plain.png, ...centre(bottomLeft))).not.toEqual([190, 190, 190])
    expect(await pixel(clear.png, ...centre(bottomLeft))).toEqual([190, 190, 190])
    expect(await pixel(clear.png, ...centre(chosen))).not.toEqual([190, 190, 190])
    // The words can be read off the edited picture instead, only once a label is stamped.
    const read = vi.fn(async () => words)
    const readClear = await checkEditedSlidePeople({
      sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result, faceChangeAsked: true,
      deps: { detectFaces: vi.fn(async () => [face]), checkFigure: vi.fn() },
      labelAvoid: read,
    })
    expect(read).toHaveBeenCalledTimes(1)
    expect(await pixel(readClear.png, ...centre(bottomLeft))).toEqual([190, 190, 190])
  })

  it('ENG-2231 — with an area marked, only the marked face is left as changed; the others are put back', async () => {
    const other = { x: 0.05, y: 0.6, width: 0.2, height: 0.2 }
    const checked = await checkEditedSlidePeople({
      sourceSlide: realPhotoSlide, sourcePng: await solid([200, 200, 200]), resultPng: await solid([200, 200, 200]), faceChangeAsked: true,
      selection: { type: 'bbox', x1: 380, y1: 180, x2: 620, y2: 420 },
      deps: { detectFaces: vi.fn(async () => [face, other]), checkFigure: vi.fn() },
    })
    expect(checked.record).toMatchObject({ faces: 2, changed_faces: 1 })
  })

  it('ENG-2231 — reads a face-change ask from the instruction, never a background, colour or text ask', () => {
    for (const ask of [
      'Make him smile', 'make her look older', 'Change his expression to serious', 'change her hair to blonde',
      'make his hair darker', 'Replace him with MS Dhoni', 'swap the person for the CEO', 'face swap with Jensen Huang',
      'give him a different face', 'make the man look younger', 'make them smile', 'make the woman’s hair darker',
      'change the man’s face',
    ]) expect(editAsksForFaceChange(ask), ask).toBe(true)
    for (const ask of [
      'change only the background to dark blue', 'make the headline bigger', 'make it black and white',
      'brighten the photo', 'remove the logo', 'move the text up', 'make the background look older',
      'replace them with icons', 'swap them for the 2025 figures',
    ]) expect(editAsksForFaceChange(ask), ask).toBe(false)
    expect(editAsksForFaceChange(undefined)).toBe(false)
  })

  it('on a slide whose record does not say, with no face left, the figure check looks for a faceless drawn figure', async () => {
    const png = await solid([9, 9, 9])
    const checked = await checkEditedSlidePeople({
      sourceSlide: { position: 2 }, sourcePng: png, resultPng: png,
      deps: {
        detectFaces: async () => [],
        // The edited picture shows a batsman from behind; the picture before showed nobody.
        checkFigure: vi.fn().mockResolvedValueOnce({ status: 'figure', what: 'batsman from behind', confidence: 0.8 }).mockResolvedValueOnce({ status: 'clear', confidence: 0.9 }),
      },
    })
    expect(checked.reasonCodes).toEqual([EDITED_PERSON_DRAWN_CODE])
    expect(checked.record).toMatchObject({ mode: 'face_restore', figure: 'figure' })
  })

  it('a figure already in the picture before the edit is not the edit\'s', async () => {
    const png = await solid([9, 9, 9])
    const checked = await checkEditedSlidePeople({
      sourceSlide: { position: 2 }, sourcePng: png, resultPng: png,
      deps: { detectFaces: async () => [], checkFigure: async () => ({ status: 'figure', what: 'batsman from behind', confidence: 0.8 }) },
    })
    expect(checked.reasonCodes).toEqual([])
  })

  it('never patches back a face the edit redrew outright: it is reported as changed', async () => {
    const source = await sharp(await solid([200, 200, 200])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 230, g: 150, b: 120 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const result = await sharp(await solid([20, 60, 20])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 60, g: 60, b: 200 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const checked = await checkEditedSlidePeople({ sourceSlide: realPhotoSlide, sourcePng: source, resultPng: result, selection: { type: 'whole' }, deps: { detectFaces: async () => [face] } })
    expect(checked.record).toMatchObject({ restored: 0, changed_faces: 1 })
    expect(checked.reasonCodes).toEqual([EDITED_REAL_FACE_CHANGED_CODE])
    expect(await pixel(checked.png, 100, 75)).toEqual([60, 60, 200])
  })

  it('puts back the face but leaves the repainted background around it (no ring of the old backdrop)', async () => {
    const source = await sharp(await solid([180, 180, 185])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 230, g: 150, b: 120 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const result = await sharp(await solid([10, 40, 110])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 225, g: 155, b: 118 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const restored = await restoreOriginalFaces({ source, result, sourceFaces: [face], resultFaces: [face] })
    expect(restored.restored).toBe(1)
    expect(await pixel(restored.png, 100, 75)).toEqual([230, 150, 120])
    // Inside the patch but outside the face: the new backdrop stays.
    expect(await pixel(restored.png, 78, 50)).toEqual([10, 40, 110])
  })

  it('never pastes the original colour face into an edit that made the picture black and white', async () => {
    const source = await sharp(await solid([180, 180, 185])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 230, g: 150, b: 120 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const result = await sharp(source).greyscale().toColourspace('srgb').png().toBuffer()
    const restored = await restoreOriginalFaces({ source, result, sourceFaces: [face], resultFaces: [face] })
    expect(restored).toMatchObject({ restored: 0, redrawn: 1 })
  })

  it('reads a greyscale original as colour, so its faces are compared and put back', async () => {
    const source = await sharp(await solid([180, 180, 180])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 90, g: 90, b: 90 } } }).png().toBuffer(), left: 80, top: 50 }]).greyscale().png().toBuffer()
    const result = await sharp(await solid([30, 30, 30])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 95, g: 92, b: 90 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const restored = await restoreOriginalFaces({ source, result, sourceFaces: [face], resultFaces: [face] })
    expect(restored).toMatchObject({ restored: 1, redrawn: 0 })
    expect(await pixel(restored.png, 100, 75)).toEqual([90, 90, 90])
  })

  it('never pastes the original face into an edit that brightened the whole picture', async () => {
    const source = await sharp(await solid([120, 120, 125])).composite([{ input: await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 170, g: 110, b: 90 } } }).png().toBuffer(), left: 80, top: 50 }]).png().toBuffer()
    const result = await sharp(source).linear(1, 40).png().toBuffer()
    expect(await restoreOriginalFaces({ source, result, sourceFaces: [face], resultFaces: [face] })).toMatchObject({ restored: 0, redrawn: 1 })
  })

  it('leaves a face too small to judge as the edit made it, neither put back nor counted as changed', async () => {
    const source = await solid([120, 120, 125])
    const tiny = { x: 0.5, y: 0.5, width: 0.02, height: 0.02 }
    expect(await restoreOriginalFaces({ source, result: await solid([10, 40, 110]), sourceFaces: [tiny], resultFaces: [tiny] })).toMatchObject({ restored: 0, redrawn: 0 })
  })

  it('does not paste a face back where the edit removed the person', async () => {
    const restored = await restoreOriginalFaces({ source: await solid([230, 150, 120]), result: await solid([20, 60, 20]), sourceFaces: [face], resultFaces: [] })
    expect(restored.restored).toBe(0)
    expect(await pixel(restored.png, 100, 75)).toEqual([20, 60, 20])
  })

  it('keeps the edit as it is, flagged, when the real photo slide cannot be read or scanned', async () => {
    const result = await solid([5, 5, 5])
    const unread = await checkEditedSlidePeople({ sourceSlide: realPhotoSlide, sourcePng: null, resultPng: result })
    expect(unread).toMatchObject({ png: result, reasonCodes: [EDITED_PERSON_UNCHECKED_CODE], record: { mode: 'face_restore', failed: 'source_unreadable' } })
    const unscanned = await checkEditedSlidePeople({ sourceSlide: realPhotoSlide, sourcePng: await solid([1, 1, 1]), resultPng: result, deps: { detectFaces: async () => { throw new Error('face detection unfinished') } } })
    expect(unscanned).toMatchObject({ png: result, reasonCodes: [EDITED_PERSON_UNCHECKED_CODE], record: { mode: 'face_restore', failed: 'face detection unfinished' } })
  })

  it("an edit re-decides its own slide's codes and keeps only the untouched slides' codes", () => {
    expect(editedSlideCodes({ reason_codes: ['a', EDITED_PERSON_DRAWN_CODE] }, [])).toEqual(['a'])
    expect(editedSlideCodes({ reason_codes: ['a'] }, [EDITED_PERSON_UNCHECKED_CODE])).toEqual(['a', EDITED_PERSON_UNCHECKED_CODE])
    // The old slide's QA codes (measured on its old pixels) leave its record, so they never come back.
    expect(editedSlideCodes({ reason_codes: ['ai_generated_whole_slide', 'headline_overflow'] }, [], ['headline_overflow'])).toEqual(['ai_generated_whole_slide'])
    const slides = [{ position: 1, reason_codes: ['html_fallback'] }, { position: 2, reason_codes: [] }]
    // Slide 2 had the overflow and the drawn person; slide 1 is still a template slide.
    expect(deckCodesAfterEdit({ before: ['html_fallback', 'headline_overflow', EDITED_PERSON_DRAWN_CODE], position: 2, slidesAfter: slides, own: ['seedream_targeted_edit'] }))
      .toEqual(['html_fallback', 'seedream_targeted_edit'])
    // A code an untouched slide still carries stays, people codes included.
    expect(deckCodesAfterEdit({ before: [EDITED_PERSON_DRAWN_CODE], position: 2, slidesAfter: [{ position: 1, reason_codes: [EDITED_PERSON_DRAWN_CODE] }], own: [] }))
      .toEqual([EDITED_PERSON_DRAWN_CODE])
  })

  it('ENG-2273: an edit never clears ai_person_likeness from its slide or the deck', () => {
    // Production 28acad74: the deck carried the code too, so the edited slide lost it.
    const before = { reason_codes: ['ai_generated_whole_slide', 'ai_person_likeness', 'artwork_off_copy'] }
    expect(editedSlideCodes(before, [EDITED_PERSON_DRAWN_CODE], ['ai_person_likeness', 'artwork_off_copy']))
      .toEqual(['ai_generated_whole_slide', 'ai_person_likeness', EDITED_PERSON_DRAWN_CODE])
    const slidesAfter = [{ position: 1, reason_codes: [] }, { position: 3, reason_codes: ['ai_person_likeness', EDITED_PERSON_DRAWN_CODE] }]
    expect(deckCodesAfterEdit({ before: ['ai_person_likeness', 'artwork_off_copy'], position: 3, slidesAfter, own: [EDITED_PERSON_DRAWN_CODE] }))
      .toEqual(['ai_person_likeness', EDITED_PERSON_DRAWN_CODE])
    // Only while the edited slide's record still carries it.
    expect(deckCodesAfterEdit({ before: ['ai_person_likeness'], position: 3, slidesAfter: [{ position: 3, reason_codes: [] }], own: [] })).toEqual([])
  })
})

describe('checkEditedSlidePeople — unknown slides and time', () => {
  it('protects the faces on a slide whose record does not say whether its photo is real, and flags any face left', async () => {
    const png = await solid([9, 9, 9])
    const checkFigure = vi.fn()
    const checked = await checkEditedSlidePeople({
      sourceSlide: { position: 2 },
      sourcePng: png,
      resultPng: png,
      deps: { detectFaces: async () => [face], checkFigure },
    })
    expect(checkFigure).not.toHaveBeenCalled()
    expect(checked.record).toMatchObject({ mode: 'face_restore', faces: 1, restored: 1, new_faces: 0 })
    expect(checked.reasonCodes).toEqual([EDITED_FACE_RESTORED_CODE, EDITED_PERSON_UNCHECKED_CODE])
  })

  it('starts no check without time for it: the slide is flagged as unchecked', async () => {
    const checkFigure = vi.fn()
    const checked = await checkEditedSlidePeople({ sourceSlide: artworkSlide, sourcePng: null, resultPng: await solid([1, 1, 1]), budgetMs: 5_000, deps: { checkFigure } })
    expect(checkFigure).not.toHaveBeenCalled()
    expect(checked).toMatchObject({ reasonCodes: [EDITED_PERSON_UNCHECKED_CODE], record: { mode: 'person_check', status: 'unavailable', reason: 'no_time' } })
  })

  it('reads the layered slide shape too', () => {
    expect(slideShowsRealPhoto({ asset: { type: 'real_photo' } })).toBe(true)
    expect(slideShowsRealPhoto({ asset: { type: 'ai_fallback' } })).toBe(false)
    expect(slideShowsRealPhoto({})).toBeNull()
  })
})
