import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { allowPhotoExtension, fitPhotoToWindow, isContainedPhotoFit, withPhotoExtender, type PhotoExtender } from '@/lib/content/carousel-photo-window'
import { createPhotoExtender, EXTEND_PROMPT, type ExtendCheck } from '@/lib/content/carousel-photo-fix'

/** A photo with lettering across its whole width: shown whole in a narrow window (never cropped through the words). */
const bannerPhoto = () => sharp({ create: { width: 850, height: 500, channels: 3, background: { r: 30, g: 90, b: 160 } } })
  .composite([{ input: Buffer.from('<svg width="850" height="500"><rect x="20" y="40" width="810" height="60" fill="white"/></svg>'), left: 0, top: 0 }])
  .png().toBuffer()
const wide = [{ x: 0.02, y: 0.08, width: 0.96, height: 0.12 }]
const at = (raw: Buffer, width: number, x: number, y: number) => Array.from(raw.subarray((y * width + x) * 3, (y * width + x) * 3 + 3))

describe('ENG-2445 — extend: a photo shown whole gets its surroundings painted on, its own pixels kept', () => {
  it('with an extender set, the window is the extension with the photo laid back on top; the photo\'s pixels are its own', async () => {
    // The extender lays the photo back itself (here hard-edged, as a stand-in).
    const extender = vi.fn<PhotoExtender>(async ({ width, height, photo, rect }) => sharp({ create: { width, height, channels: 3, background: { r: 0, g: 200, b: 0 } } })
      .composite([{ input: photo, left: rect.left, top: rect.top }]).png().toBuffer())
    const photo = await bannerPhoto()
    const fitted = await withPhotoExtender(extender, async () => {
      allowPhotoExtension(photo)
      return fitPhotoToWindow(photo, 300, 500, { protect: wide })
    })
    expect(fitted.edits).toEqual(['text_safe_contain_extended'])
    const rect = fitted.photoRect!
    expect(extender).toHaveBeenCalledWith(expect.objectContaining({ width: 300, height: 500, rect }))
    // Above the photo: the extension; inside it: the photo's own blue.
    expect(at(fitted.raw, 300, 150, Math.max(0, rect.top - 5))).toEqual([0, 200, 0])
    const [r, g, b] = at(fitted.raw, 300, 150, rect.top + rect.height - 5)
    expect(Math.abs(r - 30) + Math.abs(g - 90) + Math.abs(b - 160)).toBeLessThan(12)
  })

  it('review — only a photo named by `allowPhotoExtension` in this render, and never on a trial fit', async () => {
    const extender = vi.fn<PhotoExtender>(async () => null)
    const photo = await bannerPhoto()
    // Not named (the operator's own, the brand's product, a video still, a replay's re-read): the blur, no call.
    const unnamed = await withPhotoExtender(extender, () => fitPhotoToWindow(photo, 300, 500, { protect: wide }))
    expect(unnamed.edits).toEqual(['text_safe_contain_on_blur'])
    // Named, but a trial fit whose place may still move: the blur, no call.
    const trial = await withPhotoExtender(extender, async () => {
      allowPhotoExtension(photo)
      return fitPhotoToWindow(photo, 300, 500, { protect: wide, extend: false })
    })
    expect(trial.edits).toEqual(['text_safe_contain_on_blur'])
    expect(extender).not.toHaveBeenCalled()
    // Named in another render: not this one's.
    await withPhotoExtender(extender, async () => allowPhotoExtension(photo))
    await withPhotoExtender(extender, () => fitPhotoToWindow(photo, 300, 500, { protect: wide }))
    expect(extender).not.toHaveBeenCalled()
  })

  it('review — an extended photo is a contained one (the template moves it clear of the words and checks its letters on it)', () => {
    expect(isContainedPhotoFit(['text_safe_contain_extended'])).toBe(true)
    expect(isContainedPhotoFit(['text_safe_contain_on_blur'])).toBe(true)
    expect(isContainedPhotoFit(['text_safe_crop'])).toBe(false)
  })

  it('no extender, or one that gives nothing, keeps the blur of itself', async () => {
    expect((await fitPhotoToWindow(await bannerPhoto(), 300, 500, { protect: wide })).edits).toEqual(['text_safe_contain_on_blur'])
    const nothing = await withPhotoExtender(async () => null, async () => { const p = await bannerPhoto(); allowPhotoExtension(p); return fitPhotoToWindow(p, 300, 500, { protect: wide }) })
    expect(nothing.edits).toEqual(['text_safe_contain_on_blur'])
    const broken = await withPhotoExtender(async () => { throw new Error('down') }, async () => { const p = await bannerPhoto(); allowPhotoExtension(p); return fitPhotoToWindow(p, 300, 500, { protect: wide }) })
    expect(broken.edits).toEqual(['text_safe_contain_on_blur'])
  })
})

describe('ENG-2445 — the render\'s extender', () => {
  const ok: ExtendCheck = { adds_people: false, adds_text_or_logo: false, looks_natural: true }
  const window = { width: 400, height: 300 }
  const rect = { left: 100, top: 0, width: 200, height: 300 }
  /** A photo with structure (four quarters), so only the whole of it matches itself: red, blue, yellow, white. */
  const quarters = (r: number) => sharp({ create: { width: 200, height: 300, channels: 3, background: { r, g: 40, b: 40 } } })
    .composite([
      { input: { create: { width: 100, height: 150, channels: 3, background: { r: 30, g: 60, b: 220 } } }, left: 100, top: 0 },
      { input: { create: { width: 100, height: 150, channels: 3, background: { r: 230, g: 210, b: 30 } } }, left: 0, top: 150 },
      { input: { create: { width: 100, height: 150, channels: 3, background: { r: 245, g: 245, b: 245 } } }, left: 100, top: 150 },
    ]).png().toBuffer()
  const make = async () => {
    const photo = await quarters(200)
    const canvas = await sharp({ create: { ...window, channels: 3, background: { r: 128, g: 128, b: 128 } } }).composite([{ input: photo, left: 100, top: 0 }]).jpeg().toBuffer()
    return { photo, canvas, ...window, rect }
  }
  /** Gemini's answer (twice the window's size): the photo where it was put, or moved, or zoomed out; the grey painted over. */
  const answer = (photoAt: number, scale = 1) => async () => {
    // Gemini's redraw of the photo: close to it, never its exact pixels.
    const photo = await quarters(170)
    const [w, h] = [Math.round(400 * scale), Math.round(600 * scale)]
    const png = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 90, g: 110, b: 70 } } })
      .composite([{ input: await sharp(photo).resize(w, h).png().toBuffer(), left: photoAt * 2, top: Math.round((600 - h) / 2) }]).png().toBuffer()
    return { base64Data: png.toString('base64'), mimeType: 'image/png' }
  }

  it('finds the photo in an answer that zoomed out, and scales the answer back so the photo is its own size in place', async () => {
    // The photo at 3/4 size, centred: found, the answer enlarged by 4/3 and the window cut round it.
    const extender = createPhotoExtender({ deps: { edit: vi.fn(answer(125, 0.75)), check: async () => ok } })
    const out = await extender(await make())
    expect(extender.attempts).toMatchObject([{ outcome: 'extended' }])
    const raw = await sharp(out!).removeAlpha().raw().toBuffer()
    const px = (x: number, y: number) => Array.from(raw.subarray((y * 400 + x) * 3, (y * 400 + x) * 3 + 3))
    // Left of the photo: the painted surround; its red quarter (window x 100–200, y 0–150): its own pixels.
    expect(px(50, 75)).toEqual([90, 110, 70])
    expect(px(150, 75)).toEqual([200, 40, 40])
    // The photo's edge (x = 100) is blended into the extension; a little way in (x = 115) it is its own pixels.
    expect(px(100, 75)[0]).toBeLessThan(195)
    expect(px(115, 75)).toEqual([200, 40, 40])
  })

  it('asks Flash at 2K in the window\'s ratio, keeps an answer that left the photo in place and passed the check', async () => {
    const edit = vi.fn(answer(100))
    const check = vi.fn(async () => ok)
    const extender = createPhotoExtender({ deadlineAt: Date.now() + 600_000, deps: { edit, check } })
    const out = await extender(await make())
    expect(out).toBeInstanceOf(Buffer)
    expect(edit).toHaveBeenCalledWith(EXTEND_PROMPT, expect.objectContaining({ model: 'nano-banana-flash', imageSize: '2K', aspectRatio: '4:3' }))
    expect(extender.attempts).toMatchObject([{ outcome: 'extended', width: 400, height: 300 }])
    // The same photo at the same size again (a repaint): no second call.
    await extender(await make())
    expect(edit).toHaveBeenCalledTimes(1)
  })

  it('refuses an answer that moved the photo, or added people, writing or a seam; never past the cap or near the deadline', async () => {
    const moved = createPhotoExtender({ deadlineAt: Date.now() + 600_000, deps: { edit: vi.fn(answer(0)), check: async () => ok } })
    expect(await moved(await make())).toBeNull()
    // Moved to the window's edge: no surround left on its left to cut round it.
    expect(moved.attempts[0]).toMatchObject({ outcome: 'refused', reason: expect.stringMatching(/^surround_short:/) })
    // An answer with no trace of the photo.
    const gone = createPhotoExtender({ deps: { edit: async () => ({ base64Data: (await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 10, g: 220, b: 240 } } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' }), check: async () => ok } })
    expect(await gone(await make())).toBeNull()
    expect(gone.attempts[0]).toMatchObject({ outcome: 'refused', reason: expect.stringMatching(/^photo_not_found:/) })
    for (const [verdict, reason] of [[{ ...ok, adds_people: true }, 'adds_people'], [{ ...ok, adds_text_or_logo: true }, 'adds_text_or_logo'], [{ ...ok, looks_natural: false }, 'not_natural']] as const) {
      const extender = createPhotoExtender({ deadlineAt: Date.now() + 600_000, deps: { edit: vi.fn(answer(100)), check: async () => verdict } })
      expect(await extender(await make())).toBeNull()
      expect(extender.attempts[0]).toMatchObject({ outcome: 'refused', reason })
    }
    const unread = createPhotoExtender({ deps: { edit: vi.fn(answer(100)), check: async () => null } })
    expect(await unread(await make())).toBeNull()
    expect(unread.attempts[0]).toMatchObject({ outcome: 'failed', reason: 'check_unreadable' })

    const edit = vi.fn(answer(100))
    const capped = createPhotoExtender({ max: 1, deps: { edit, check: async () => ok } })
    await capped(await make())
    const other = await make()
    expect(await capped({ ...other, width: 500, height: 300 })).toBeNull()
    expect(capped.attempts.at(-1)).toMatchObject({ outcome: 'skipped', reason: 'max_per_render' })
    const late = createPhotoExtender({ deadlineAt: Date.now() + 100_000, deps: { edit, check: async () => ok } })
    expect(await late(await make())).toBeNull()
    expect(late.attempts).toMatchObject([{ outcome: 'skipped', reason: 'no_time_left' }])
    expect(edit).toHaveBeenCalledTimes(1)
  })
})
