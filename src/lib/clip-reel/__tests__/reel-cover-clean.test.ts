// @vitest-environment node
/**
 * ENG-1177 — the cleaned cover: only what held text or logos is taken from the model's frame (lined
 * up again — the model drifts), every other pixel stays the original's, a changed face or a redrawn
 * scene is refused, and a clean-up that removed nothing keeps the plain frame.
 */
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'

import { cleanCoverFrame, closestModelRatio, coverCleanMask, finishCleanedFrame, pictureBox } from '../reel-cover-clean'

const W = 180
const H = 320
const FACE = { top: 0.4, bottom: 0.6, kind: 'face' as const }

/** A test frame: a grey wall with a gradient, a "face" (checker) in the middle, and an optional red logo bottom-right. */
async function frame(opts: { logo?: boolean; face?: 'checker' | 'flat'; shiftY?: number; scene?: 'wall' | 'other' } = {}): Promise<Buffer> {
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
  it('the clutter showing at that moment, the clip\'s own text bands and its logo corners; nothing = no model call', () => {
    const analysis = {
      clutter: [
        { kind: 'captions' as const, top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null },
        { kind: 'graphic' as const, top: 0.1, bottom: 0.2, from_seconds: 30, to_seconds: 40 },
      ],
      keepClear: [{ top: 0.05, bottom: 0.15, kind: 'text' as const }, FACE],
      ownLogoCorners: ['top_left' as const],
    }
    expect(coverCleanMask(analysis, 5)).toEqual({ bands: [{ top: 0.8, bottom: 0.9 }, { top: 0.05, bottom: 0.15 }], corners: ['top_left'] })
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
    expect(imageGen).toHaveBeenCalledWith(expect.stringMatching(/Remove ONLY the overlaid graphics/), expect.objectContaining({ aspectRatio: '9:16', maxRetries: 1, timeoutMs: 60_000 }))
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
