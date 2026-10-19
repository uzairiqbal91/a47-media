// @vitest-environment node
/**
 * ENG-1177 — the cleaned cover: only what held text or logos is taken from the model's frame (lined
 * up again — the model drifts), every other pixel stays the original's, a changed face or a redrawn
 * scene is refused, and a clean-up that removed nothing keeps the plain frame.
 */
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import { CLEAN_PROMPT, KEEP_OWN_WORDS_CLAUSE, cleanCheckedCover, cleanCoverFrame, cleanPrompt, closestModelRatio, coverCleanMask, finishCleanedFrame, inKeep, pictureBox, withLook } from '../reel-cover-clean'
import { COVER_LOOK_PROMPT, type CoverLook } from '../cover-look'

const W = 180
const H = 320
const FACE = { top: 0.4, bottom: 0.6, kind: 'face' as const }

/** A test frame: a grey wall with a gradient, a "face" (checker) in the middle, and an optional red logo bottom-right. */
async function frame(opts: { logo?: boolean; tag?: boolean; board?: boolean; face?: 'checker' | 'flat'; shiftY?: number; scene?: 'wall' | 'other' } = {}): Promise<Buffer> {
  const data = Buffer.alloc(W * H * 3)
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const sy = y - (opts.shiftY ?? 0)
      const j = (y * W + x) * 3
      let rgb = opts.scene === 'other' ? [200 - (x % 50) * 3, 40 + (sy % 60) * 2, 90] : [110 + Math.round((sy / H) * 40), 110 + Math.round((x / W) * 30), 120]
      if (sy >= H * 0.42 && sy < H * 0.58 && x >= 60 && x < 120) {
        rgb = opts.face === 'flat' ? [210, 170, 150] : ((Math.floor(x / 6) + Math.floor(sy / 6)) % 2 ? [230, 190, 170] : [90, 60, 50])
      }
      if (opts.logo && sy >= H * 0.86 && sy < H * 0.94 && x >= 140 && x < 172) rgb = [235, 30, 40]
      // An added caption top-left ("to be continued").
      if (opts.tag && sy >= H * 0.06 && sy < H * 0.12 && x >= 10 && x < 40) rgb = [30, 40, 235]
      // An advertising board beside the face, on the face's rows.
      if (opts.board && sy >= H * 0.45 && sy < H * 0.55 && x >= 5 && x < 45) rgb = [160, 40, 200]
      data[j] = rgb[0]; data[j + 1] = rgb[1]; data[j + 2] = rgb[2]
    }
  }
  return sharp(data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
}

const MASK = { bands: [], corners: ['bottom_right' as const] }

async function rgb(png: Buffer) {
  return sharp(png).removeAlpha().raw().toBuffer()
}

describe('what may be cleaned', () => {
  it('the clutter showing at that moment and the clip\'s own text bands, never the poster\'s logo corner (ENG-1322); nothing = no model call', () => {
    const analysis = {
      clutter: [
        { kind: 'captions' as const, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null },
        { kind: 'graphic' as const, top: 0.1, bottom: 0.2, left: 0, right: 1, from_seconds: 30, to_seconds: 40 },
      ],
      keepClear: [{ top: 0.05, bottom: 0.15, kind: 'text' as const }, FACE],
      ownLogoCorners: ['top_left' as const],
    }
    expect(coverCleanMask(analysis, 5)).toEqual({ bands: [{ top: 0.8, bottom: 0.9 }, { top: 0.05, bottom: 0.15 }], corners: [] })
    // Only the poster's own logo on it: nothing to clean.
    expect(coverCleanMask({ clutter: [], keepClear: [], ownLogoCorners: ['top_left'] }, 5)).toBeNull()
    expect(coverCleanMask(analysis, 35)?.bands).toContainEqual({ top: 0.1, bottom: 0.2 })
    expect(coverCleanMask({ clutter: [], keepClear: [FACE], ownLogoCorners: [] }, 5)).toBeNull()
    expect(coverCleanMask(null, 5)).toBeNull()
  })

  it('letterbox bars are found, so a logo is looked for in the corner of the PICTURE', async () => {
    const data = Buffer.alloc(100 * 200, 0)
    for (let y = 40; y < 160; y += 1) data.fill(120, y * 100, (y + 1) * 100)
    expect(pictureBox(data, 100, 200)).toEqual({ left: 0, top: 0.2, right: 1, bottom: 0.8 })
    expect(pictureBox(Buffer.alloc(100 * 200, 120), 100, 200)).toEqual({ left: 0, top: 0, right: 1, bottom: 1 })
  })

  it('the model\'s nearest shape', () => {
    expect(closestModelRatio(1080, 1920).name).toBe('9:16')
    expect(closestModelRatio(1080, 1350).name).toBe('3:4')
    expect(closestModelRatio(1920, 1080).name).toBe('16:9')
  })
})

describe('finishCleanedFrame', () => {
  it('a logo removed by a model that drifted 4 px: the logo goes, every pixel outside it stays the original (faces included)', async () => {
    const original = await frame({ logo: true })
    const model = await frame({ logo: false, shiftY: 4 })
    const out = await finishCleanedFrame(original, model, MASK, [FACE])
    expect(out.check.ok).toBe(true)
    expect(out.check.shift.y).toBeCloseTo(4 / H, 2)
    const [a, b] = await Promise.all([rgb(original), rgb(out.png!)])
    const px = (buf: Buffer, x: number, y: number) => [...buf.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)]
    // The logo's middle is the wall now.
    expect(px(b, 156, Math.round(H * 0.9))[0]).toBeLessThan(180)
    // The face and the far side of the frame are untouched, pixel for pixel.
    for (const [x, y] of [[80, 150], [100, 170], [20, 300], [10, 10]]) expect(px(b, x, y)).toEqual(px(a, x, y))
  })

  it('a model that changed the face is refused: the plain frame is kept', async () => {
    const out = await finishCleanedFrame(await frame({ logo: true }), await frame({ logo: false, face: 'flat' }), MASK, [FACE])
    expect(out.png).toBeNull()
    expect(out.check.reason).toMatch(/changed a face/)
  })

  it('a model that drew another picture is refused', async () => {
    const out = await finishCleanedFrame(await frame({ logo: true }), await frame({ scene: 'other' }), MASK, [])
    expect(out.png).toBeNull()
    expect(out.check.reason).toMatch(/more than the text and logos/)
  })

  it('a clean-up that removed nothing keeps the plain frame — also when the model re-drew (and moved) it', async () => {
    const original = await frame({ logo: true })
    for (const model of [original, await frame({ logo: true, shiftY: 4 })]) {
      const out = await finishCleanedFrame(original, model, MASK, [FACE])
      expect(out.png).toBeNull()
      expect(out.check.reason).toMatch(/removed nothing/)
    }
  })

  it('review: a face-sized change on a face\'s rows inside a logo corner is refused', async () => {
    // The "face" band covers the corner's rows; the model replaced a big block there (not a logo).
    const original = await frame({ logo: true })
    const data = await sharp(await frame({ logo: false })).removeAlpha().raw().toBuffer()
    for (let y = Math.round(H * 0.75); y < H; y += 1) for (let x = 110; x < W; x += 1) data[(y * W + x) * 3] = 30
    const model = await sharp(data, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer()
    const out = await finishCleanedFrame(original, model, MASK, [{ top: 0.7, bottom: 1, kind: 'face' }])
    expect(out.png).toBeNull()
    expect(out.check.reason).toMatch(/reached a face|changed a face/)
  })

  it('review: what was really cleared is reported (a logo corner, not an untouched text band)', async () => {
    const out = await finishCleanedFrame(await frame({ logo: true }), await frame({ logo: false }), { bands: [{ top: 0.1, bottom: 0.2 }], corners: ['bottom_right'] }, [FACE])
    expect(out.cleared).toEqual({ bands: [], corners: ['bottom_right'] })
  })

  it('review: a model frame with an alpha channel is compared correctly', async () => {
    const model = await sharp(await frame({ logo: false })).ensureAlpha().png().toBuffer()
    expect((await finishCleanedFrame(await frame({ logo: true }), model, MASK, [FACE])).check.ok).toBe(true)
  })
})

describe('cleanCoverFrame', () => {
  it('calls the image model once with the frame, at the frame\'s shape, and reports the cost', async () => {
    const original = await frame({ logo: true })
    const cleaned = await frame({ logo: false })
    const imageGen = vi.fn(async (_p: string, o: { attribution?: { onCost?: (usd: number) => void } }) => {
      o.attribution?.onCost?.(0.016)
      return { base64Data: cleaned.toString('base64'), mimeType: 'image/png' }
    })
    const result = await cleanCoverFrame({ frame: original, mask: MASK, faces: [FACE], timeoutMs: 60_000, workspaceId: 'ws-1', imageGen: imageGen as never })
    expect(result).toMatchObject({ called: true, costUsd: 0.016, note: 'Cover cleaned of text and logos.' })
    expect(result.png).not.toBeNull()
    expect(imageGen).toHaveBeenCalledWith(CLEAN_PROMPT, expect.objectContaining({ aspectRatio: '9:16', maxRetries: 1, timeoutMs: 60_000 }))
  })

  it('review: a frame of another shape is padded to the model\'s shape and cut back (nothing stretched)', async () => {
    const original = await sharp(await frame({ logo: true })).resize(W, 225, { fit: 'fill' }).png().toBuffer()
    const imageGen = vi.fn(async (_p: string, o: { aspectRatio?: string; referenceImageBase64s?: Array<{ base64: string }> }) => {
      // The model returns the padded input as it was, with the logo area painted over.
      const sent = Buffer.from(o.referenceImageBase64s![0].base64, 'base64')
      return { base64Data: sent.toString('base64'), mimeType: 'image/png' }
    })
    const result = await cleanCoverFrame({ frame: original, mask: MASK, faces: [], timeoutMs: 60_000, workspaceId: 'ws-1', imageGen: imageGen as never })
    expect(imageGen).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ aspectRatio: '3:4' }))
    const sentMeta = await sharp(Buffer.from((imageGen.mock.calls[0] as unknown as [string, { referenceImageBase64s: Array<{ base64: string }> }])[1].referenceImageBase64s[0].base64, 'base64')).metadata()
    expect(sentMeta.width! / sentMeta.height!).toBeCloseTo(3 / 4, 1)
    // Unchanged → nothing removed → the plain frame, at its own size.
    expect(result.png).toBeNull()
    expect(result.check?.reason).toMatch(/removed nothing/)
  })

  it('a model call that fails keeps the plain frame (and says a call was made)', async () => {
    const result = await cleanCoverFrame({ frame: await frame({ logo: true }), mask: MASK, faces: [], timeoutMs: 60_000, workspaceId: 'ws-1', imageGen: (async () => { throw new Error('timeout') }) as never })
    expect(result).toMatchObject({ png: null, called: true, note: 'The cover could not be cleaned, so the plain frame is used.' })
  })
})

/* ───────────── ENG-1177 fix (10 Oct, reel 4cca57f0) ───────────── */

describe('what the clean-up removes (Andre, 10 Oct)', () => {
  it('removes what was added on top of the video AND the venue\'s advertising boards', () => {
    for (const thing of [/captions/, /subtitles/, /watermarks/, /account handles/, /broadcaster or channel logos/, /score bugs/, /stadium, LED, perimeter/, /advertising boards/]) {
      expect(CLEAN_PROMPT).toMatch(thing)
    }
  })

  it('keeps kits, team crests, shirt sponsors and faces, so people look unchanged', () => {
    expect(CLEAN_PROMPT).toMatch(/KEEP exactly as they are: every person, their face/)
    expect(CLEAN_PROMPT).toMatch(/kits and clothing, team\s+crests, shirt sponsors/)
    expect(CLEAN_PROMPT).toMatch(/Never change a face/)
    // The look that checks the frame never asks for them to go either.
    expect(COVER_LOOK_PROMPT).toMatch(/NEVER list what people wear or hold: kits, shirts, team crests, shirt sponsors/)
    expect(COVER_LOOK_PROMPT).toMatch(/"ad_board": advertising in the venue: stadium, LED, perimeter/)
  })

  it('the check counts a board whose lettering is blurred or cut off (4cca57f0: "…x", "up…" behind the player)', () => {
    expect(COVER_LOOK_PROMPT).toMatch(/even blurred,\s+out of focus, partly hidden behind a person or cut off at the edge of the frame/)
    expect(COVER_LOOK_PROMPT).toMatch(/a coloured board with large blurred letters or a logo behind a player IS an "ad_board"/)
  })
})

const LOGO_BOX = { left: 0.76, top: 0.85, right: 0.97, bottom: 0.95 }
const TAG_BOX = { left: 0.04, top: 0.05, right: 0.24, bottom: 0.13 }
const lookSays = (...replies: Array<(Omit<CoverLook, 'unreadable'> & { unreadable?: number }) | null>) => {
  const look = vi.fn(async (_png: Buffer, _ms: number): Promise<CoverLook | null> => {
    const reply = replies.length > 0 ? replies.shift()! : null
    return reply ? { unreadable: 0, ...reply } : null
  })
  return look
}
const modelReturns = (...frames: Buffer[]) => vi.fn(async (_p: string, o: { attribution?: { onCost?: (usd: number) => void } }) => {
  o.attribution?.onCost?.(0.02)
  return { base64Data: frames.shift()!.toString('base64'), mimeType: 'image/png' }
})
const checked = (params: { frame: Buffer; look: ReturnType<typeof lookSays>; imageGen: ReturnType<typeof modelReturns>; editMsLeft?: () => number }) => cleanCheckedCover({
  frame: params.frame,
  watchMask: null,
  faces: [FACE],
  look: params.look,
  editMsLeft: params.editMsLeft ?? (() => 200_000),
  minEditMs: 45_000,
  maxEditMs: 90_000,
  workspaceId: 'ws-1',
  imageGen: params.imageGen as never,
})

describe('cleanCheckedCover — a cover is called clean only when a look finds nothing left', () => {
  it('(a) text still on the cleaned frame after one retry: NOT clean, the plain frame, an honest note', async () => {
    const look = lookSays(
      { marks: [{ kind: 'overlay_logo', ...LOGO_BOX }, { kind: 'overlay_text', ...TAG_BOX }], faces: [] },
      // The model removed the logo but left the caption…
      { marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] },
      // …and after the second try still sees text.
      { marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] },
    )
    const imageGen = modelReturns(await frame({ tag: true }), await frame({}))
    const result = await checked({ frame: await frame({ logo: true, tag: true }), look, imageGen })
    expect(result.png).toBeNull()
    expect(result.note).toBe('Cover not cleaned: text remained, so the plain frame is used.')
    // One retry at most: two edits, three looks; both edits are paid for.
    expect(imageGen).toHaveBeenCalledTimes(2)
    expect(look).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({ attempts: 2, attemptCosts: [0.02, 0.02] })
  })

  it('a mark the watch never saw (the look found it) is cleaned, and a clean look calls it clean', async () => {
    const look = lookSays({ marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] }, { marks: [], faces: [] })
    const imageGen = modelReturns(await frame({}))
    const result = await checked({ frame: await frame({ tag: true }), look, imageGen })
    expect(result.note).toBe('Cover cleaned of text and logos.')
    expect(result.png).not.toBeNull()
    expect(imageGen).toHaveBeenCalledTimes(1)
    // The look is shown the cleaned frame, not the plain one.
    expect((look.mock.calls[1] as unknown[])[0]).toBe(result.png)
  })

  it('a second try that clears what the first left is clean (aimed at what remained)', async () => {
    const look = lookSays(
      { marks: [{ kind: 'overlay_logo', ...LOGO_BOX }], faces: [] },
      { marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] },
      { marks: [], faces: [] },
    )
    const imageGen = modelReturns(await frame({ tag: true }), await frame({}))
    const result = await checked({ frame: await frame({ logo: true, tag: true }), look, imageGen })
    expect(result).toMatchObject({ note: 'Cover cleaned of text and logos.', attempts: 2 })
    const [a, b] = await Promise.all([rgb(await frame({})), rgb(result.png!)])
    const px = (buf: Buffer, x: number, y: number) => [...buf.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)]
    // Both the logo and the caption are gone; the face is the original's.
    expect(px(b, 156, Math.round(H * 0.9))[0]).toBeLessThan(180)
    expect(px(b, 25, Math.round(H * 0.09))[2]).toBeLessThan(180)
    expect(px(b, 80, 150)).toEqual(px(a, 80, 150))
  })

  it('a cleaned frame that could not be checked is never called clean', async () => {
    const look = lookSays({ marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] }, null)
    const result = await checked({ frame: await frame({ tag: true }), look, imageGen: modelReturns(await frame({})) })
    expect(result.png).toBeNull()
    expect(result.note).toBe('Cover not cleaned: the cleaned cover could not be checked, so the plain frame is used.')
  })

  it('nothing on the frame: no image model call, no note', async () => {
    const imageGen = modelReturns()
    const result = await checked({ frame: await frame({}), look: lookSays({ marks: [], faces: [] }), imageGen })
    expect(result).toMatchObject({ png: null, note: null, attemptCosts: [] })
    expect(imageGen).not.toHaveBeenCalled()
  })

  it('board advertising beside a face, on the face\'s rows, is cleaned; the face stays pixel for pixel', async () => {
    const BOARD_BOX = { left: 0.02, top: 0.44, right: 0.26, bottom: 0.56 }
    const FACE_BOX = { left: 0.33, top: 0.42, right: 0.67, bottom: 0.58 }
    const look = lookSays({ marks: [{ kind: 'ad_board', ...BOARD_BOX }], faces: [FACE_BOX] }, { marks: [], faces: [FACE_BOX] })
    const result = await checked({ frame: await frame({ board: true }), look, imageGen: modelReturns(await frame({})) })
    expect(result.note).toBe('Cover cleaned of text and logos.')
    const [a, b] = await Promise.all([rgb(await frame({ board: true })), rgb(result.png!)])
    const px = (buf: Buffer, x: number, y: number) => [...buf.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)]
    expect(px(b, 25, 160)[2]).toBeLessThan(180)
    for (const [x, y] of [[80, 150], [100, 170], [62, 140]]) expect(px(b, x, y)).toEqual(px(a, x, y))
  })

  it('a model that changed a face inside a board\'s box is refused (the face the look found is kept)', async () => {
    const WIDE = { left: 0, top: 0.4, right: 1, bottom: 0.6 }
    const FACE_BOX = { left: 0.33, top: 0.42, right: 0.67, bottom: 0.58 }
    const look = lookSays({ marks: [{ kind: 'ad_board', ...WIDE }], faces: [FACE_BOX] }, { marks: [], faces: [] })
    const result = await checked({ frame: await frame({ board: true }), look, imageGen: modelReturns(await frame({ face: 'flat' })) })
    expect(result.png).toBeNull()
    expect(result.note).toMatch(/changed a face/)
  })
})

describe('cleanCheckedCover — review (fail closed)', () => {
  it('a check whose only reply could not be read is never "nothing left"', async () => {
    const look = lookSays({ marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] }, { marks: [], faces: [], unreadable: 1 })
    const result = await checked({ frame: await frame({ tag: true }), look, imageGen: modelReturns(await frame({})) })
    expect(result.png).toBeNull()
    expect(result.note).toBe('Cover not cleaned: the cleaned cover could not be checked, so the plain frame is used.')
  })

  it('a first look that failed (and no watch mask) says so, never silence', async () => {
    const imageGen = modelReturns()
    const result = await checked({ frame: await frame({ tag: true }), look: lookSays(null), imageGen })
    expect(result).toMatchObject({ png: null, note: 'The cover could not be checked for text or advertising, so it was not cleaned.' })
    expect(imageGen).not.toHaveBeenCalled()
  })

  it('a whole-frame "board" is not trusted as a mask: a redrawn scene is never let through', async () => {
    const look = lookSays({ marks: [{ kind: 'ad_board', left: 0, top: 0, right: 1, bottom: 1 }], faces: [] }, { marks: [], faces: [] })
    const imageGen = modelReturns()
    const result = await checked({ frame: await frame({}), look, imageGen })
    // Too big to be a mask: nothing to clean with it (the frame stays plain, no edit is paid for), and the card says why.
    expect(result.png).toBeNull()
    expect(result.note).toBe('Cover not cleaned: board advertising covered too much of the frame to remove safely.')
    expect(imageGen).not.toHaveBeenCalled()
  })

  it('a mask covering most of the frame is refused, however the boxes add up', async () => {
    const half = { bands: [], corners: [], boxes: [{ left: 0, top: 0, right: 1, bottom: 0.33 }, { left: 0, top: 0.34, right: 1, bottom: 0.67 }] }
    const out = await finishCleanedFrame(await frame({ logo: true }), await frame({ scene: 'other' }), half, [])
    expect(out.png).toBeNull()
    expect(out.check.reason).toMatch(/change too much of the frame/)
  })

  it('without faces from the look, a board box never reaches the watch\'s face rows', async () => {
    const BOARD_BOX = { left: 0.02, top: 0.44, right: 0.26, bottom: 0.56 }
    const original = await frame({ board: true })
    const out = await finishCleanedFrame(original, await frame({}), { bands: [], corners: [], boxes: [BOARD_BOX] }, [FACE])
    // The board sits on the face's rows: with no face box to keep, nothing there is taken.
    expect(out.png).toBeNull()
  })
})

describe('ENG-1322 — the poster\'s own logo stays on the cover (Andre, 15 Oct)', () => {
  it('the edit is told to keep it; its corner never changes; a mark found there is theirs', () => {
    expect(cleanPrompt([])).toBe(CLEAN_PROMPT)
    expect(cleanPrompt(['bottom_right'])).toMatch(/KEEP the logo or handle in the bottom-right corner exactly as it is: it is the poster's own\.$/)
    const mask = { bands: [{ top: 0.8, bottom: 0.95 }], corners: [], ownCorners: ['bottom_right' as const] }
    expect(inKeep(mask, 0.9, 0.9)).toBe(true)
    expect(inKeep(mask, 0.3, 0.9)).toBe(false)
    // The look's mark in the poster's corner is not added to what may change; one elsewhere is.
    expect(withLook(mask, { marks: [{ kind: 'overlay_logo', ...LOGO_BOX }, { kind: 'overlay_text', ...TAG_BOX }], faces: [], unreadable: 0 })?.boxes).toEqual([TAG_BOX])
  })

  it('only the poster\'s logo on the frame: no edit, no note; with a caption too, the caption is cleaned and the logo left is not "remained"', async () => {
    const onlyOwn = lookSays({ marks: [{ kind: 'overlay_logo', ...LOGO_BOX }], faces: [] })
    const noEdit = modelReturns()
    const plain = await cleanCheckedCover({ frame: await frame({ logo: true }), watchMask: null, ownCorners: ['bottom_right'], faces: [FACE], look: onlyOwn, editMsLeft: () => 200_000, minEditMs: 45_000, maxEditMs: 90_000, workspaceId: 'ws-1', imageGen: noEdit as never })
    expect(noEdit).not.toHaveBeenCalled()
    expect(plain).toMatchObject({ png: null, note: null })

    const look = lookSays({ marks: [{ kind: 'overlay_logo', ...LOGO_BOX }, { kind: 'overlay_text', ...TAG_BOX }], faces: [] }, { marks: [{ kind: 'overlay_logo', ...LOGO_BOX }], faces: [] })
    const imageGen = modelReturns(await frame({ logo: true }))
    const result = await cleanCheckedCover({ frame: await frame({ logo: true, tag: true }), watchMask: null, ownCorners: ['bottom_right'], faces: [FACE], look, editMsLeft: () => 200_000, minEditMs: 45_000, maxEditMs: 90_000, workspaceId: 'ws-1', imageGen: imageGen as never })
    expect((imageGen.mock.calls[0] as unknown[])[0]).toMatch(/bottom-right corner exactly as it is/)
    expect(result.png).not.toBeNull()
    expect(result.note).toMatch(/cleaned/i)
  })
})

describe('ENG-1442 — a pasted clip keeps its own captions on the cover (Andre, 19 Oct)', () => {
  it('keepsPastedCover — PURE: only a chat reel whose clip the operator pasted', async () => {
    const { keepsPastedCover } = await import('../reel-cover-clean')
    expect(keepsPastedCover({ origin: 'chat' }, { pasted: true })).toBe(true)
    expect(keepsPastedCover({ origin: 'chat' }, {})).toBe(false)
    expect(keepsPastedCover({ origin: 'chat' }, null)).toBe(false)
    // The morning's clips are ours: the 15 Oct caption-erasing cover rule stays.
    expect(keepsPastedCover({ origin: 'morning' }, { pasted: true })).toBe(false)
  })

  it('the mask leaves its captions and own text bands; another outlet\'s logo is still masked', () => {
    const analysis = {
      clutter: [
        { kind: 'captions' as const, top: 0.7, bottom: 0.8, left: 0, right: 1, from_seconds: null, to_seconds: null },
        { kind: 'outlet_logo' as const, top: 0.02, bottom: 0.08, left: 0.8, right: 0.97, from_seconds: null, to_seconds: null },
      ],
      keepClear: [{ top: 0.1, bottom: 0.2, kind: 'text' as const }],
    }
    expect(coverCleanMask(analysis, 5, { keepOwnWords: true })).toEqual({ bands: [{ top: 0.02, bottom: 0.08 }], corners: [] })
    expect(coverCleanMask({ ...analysis, clutter: [analysis.clutter[0]] }, 5, { keepOwnWords: true })).toBeNull()
    // A clip we found ourselves: all three go, as before.
    expect(coverCleanMask(analysis, 5)?.bands).toHaveLength(3)
  })

  it('the look\'s added words are kept, never cleaned or counted as left; venue advertising is still cleaned', async () => {
    const onlyWords = lookSays({ marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] })
    const noEdit = modelReturns()
    const plain = await cleanCheckedCover({ frame: await frame({ tag: true }), watchMask: null, keepOwnWords: true, faces: [FACE], look: onlyWords, editMsLeft: () => 200_000, minEditMs: 45_000, maxEditMs: 90_000, workspaceId: 'ws-1', imageGen: noEdit as never })
    expect(noEdit).not.toHaveBeenCalled()
    expect(plain).toMatchObject({ png: null, note: null })

    const BOARD_BOX = { left: 0.02, top: 0.44, right: 0.26, bottom: 0.56 }
    const look = lookSays({ marks: [{ kind: 'ad_board', ...BOARD_BOX }, { kind: 'overlay_text', ...TAG_BOX }], faces: [] }, { marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] })
    const imageGen = modelReturns(await frame({}))
    const result = await cleanCheckedCover({ frame: await frame({ tag: true, board: true }), watchMask: null, keepOwnWords: true, faces: [], look, editMsLeft: () => 200_000, minEditMs: 45_000, maxEditMs: 90_000, workspaceId: 'ws-1', imageGen: imageGen as never })
    expect(result.png).not.toBeNull()
    // Its caption (top-left) is the original's pixel for pixel, though the edit returned a frame without it.
    const [a, b] = await Promise.all([rgb(await frame({ tag: true, board: true })), rgb(result.png!)])
    const px = (buf: Buffer, x: number, y: number) => [...buf.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)]
    expect(px(b, 25, 28)).toEqual(px(a, 25, 28))
    expect(px(b, 25, 160)[2]).toBeLessThan(180)
  })

  it('a caption on the same rows as another outlet\'s logo band is kept; the edit is told to keep its words', async () => {
    // The watch's band for another outlet's logo spans the whole width, the caption's rows included.
    const watchMask = { bands: [{ top: 0.05, bottom: 0.13 }, { top: 0.85, bottom: 0.95 }], corners: [] }
    const look = lookSays({ marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] }, { marks: [{ kind: 'overlay_text', ...TAG_BOX }], faces: [] })
    const imageGen = modelReturns(await frame({}))
    const result = await cleanCheckedCover({ frame: await frame({ tag: true, logo: true }), watchMask, keepOwnWords: true, faces: [], look, editMsLeft: () => 200_000, minEditMs: 45_000, maxEditMs: 90_000, workspaceId: 'ws-1', imageGen: imageGen as never })
    expect((imageGen.mock.calls[0] as unknown[])[0]).toContain(KEEP_OWN_WORDS_CLAUSE)
    expect(result.png).not.toBeNull()
    const [a, b] = await Promise.all([rgb(await frame({ tag: true, logo: true })), rgb(result.png!)])
    const px = (buf: Buffer, x: number, y: number) => [...buf.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)]
    // The caption: the original's pixels. The logo: gone.
    expect(px(b, 25, 28)).toEqual(px(a, 25, 28))
    expect(px(b, 155, 288)).not.toEqual(px(a, 155, 288))
    // A clip we found ourselves is told nothing of the kind.
    expect(cleanPrompt([])).not.toContain(KEEP_OWN_WORDS_CLAUSE)
    expect(cleanPrompt([], { keepOwnWords: true })).toContain(KEEP_OWN_WORDS_CLAUSE)
    // ...and is never also told to remove captions (no contradictory orders).
    expect(cleanPrompt(['top_left'], { keepOwnWords: true })).not.toMatch(/captions, subtitles/)
    expect(cleanPrompt(['top_left'], { keepOwnWords: true })).toMatch(/top-left corner exactly as it is/)
  })
})
