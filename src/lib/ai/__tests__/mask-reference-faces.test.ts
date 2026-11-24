/**
 * ENG-422 — a face in a STYLE reference must not survive to the image model.
 *
 * Each property here failed silently in production before it was asserted. The reproduction (prod
 * run 86c897a4) had a real, named person's likeness rendered onto a story about someone else, and
 * every layer between the reference and the output believed it was behaving correctly.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import sharp from 'sharp'

const visionMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return { ...actual, callOpenRouterVisionWithFinishReason: (...a: unknown[]) => visionMock(...a) }
})

import {
  maskReferenceFaces,
  mosaicFaces,
  detectReferenceFaces,
  __resetReferenceFaceCache,
} from '@/lib/ai/mask-reference-faces'

/**
 * A 1px checkerboard: every neighbouring pixel differs.
 *
 * Fine detail is the thing a mosaic has to destroy, and it is what a face IS to an image model.
 * A flat two-tone image would not test anything — averaging a hard edge that happens to fall on a
 * block boundary returns the same two tones and looks identical to no masking at all.
 */
async function checkerImage(size = 120): Promise<Buffer> {
  const raw = Buffer.alloc(size * size * 3)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = (x + y) % 2 === 0 ? 0 : 255
      const i = (y * size + x) * 3
      raw[i] = v; raw[i + 1] = v; raw[i + 2] = v
    }
  }
  return sharp(raw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer()
}

async function pixelAt(bytes: Buffer, x: number, y: number): Promise<number> {
  const { data } = await sharp(bytes)
    .extract({ left: x, top: y, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return data[0]
}

function facesResponse(faces: Array<Record<string, number>>, finishReason = 'stop') {
  return { content: JSON.stringify({ faces }), finishReason }
}

beforeEach(() => {
  visionMock.mockReset()
  __resetReferenceFaceCache()
})

describe('mosaicFaces', () => {
  it('averages the boxed region and leaves the rest of the reference untouched', async () => {
    const source = await checkerImage()
    // A box straddling the black/white edge. Averaging it must produce neither pure black nor white.
    // Neighbouring pixels differ everywhere before masking.
    expect(await pixelAt(source, 60, 60)).not.toBe(await pixelAt(source, 61, 60))

    const { bytes: out } = await mosaicFaces(source, [{ x: 0.3, y: 0.3, width: 0.4, height: 0.4 }])

    // Inside the box, neighbours now share one block value: the detail is gone.
    expect(await pixelAt(out, 60, 60)).toBe(await pixelAt(out, 61, 60))
    expect(await pixelAt(out, 60, 60)).toBe(await pixelAt(out, 60, 61))

    // Outside the padded box the checkerboard survives untouched.
    expect(await pixelAt(out, 2, 2)).not.toBe(await pixelAt(out, 3, 2))
    expect(await pixelAt(out, 117, 117)).not.toBe(await pixelAt(out, 116, 117))
  })

  it('returns the original bytes when there is nothing to mask', async () => {
    const source = await checkerImage()
    expect((await mosaicFaces(source, [])).bytes).toBe(source)
  })

  it('ignores a degenerate box rather than throwing', async () => {
    const source = await checkerImage()
    const { bytes: out } = await mosaicFaces(source, [{ x: 0.5, y: 0.5, width: 0.0001, height: 0.0001 }])
    expect(out).toBe(source)
  })
})

describe('detectReferenceFaces', () => {
  it('drops boxes the model returned in an unusable shape', async () => {
    visionMock.mockResolvedValue(facesResponse([
      { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
      { x: 0.5, y: 0.5, width: 0, height: 0.2 },
      { x: 9, y: 9, width: 0.2, height: 0.2 },
    ] as Array<Record<string, number>>))
    const boxes = await detectReferenceFaces(Buffer.from('a'), 'image/png')
    expect(boxes).toEqual([{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }])
  })

  it('asks once for identical bytes — a carousel repeats one style reference across every slide', async () => {
    visionMock.mockResolvedValue(facesResponse([{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }]))
    const bytes = Buffer.from('same-reference')
    await Promise.all([
      detectReferenceFaces(bytes, 'image/png'),
      detectReferenceFaces(bytes, 'image/png'),
      detectReferenceFaces(bytes, 'image/png'),
    ])
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('ENG-2244 — an own short attempt answers while the shared scan is stuck, and a finished scan is taken at once', async () => {
    const bytes = Buffer.from('stuck-reference')
    // The shared scan never answers; the own attempt does.
    visionMock.mockImplementationOnce(() => new Promise(() => {}))
    visionMock.mockResolvedValueOnce(facesResponse([{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }]))
    void detectReferenceFaces(bytes, 'image/png')
    const own = await detectReferenceFaces(bytes, 'image/png', undefined, { ownAttempt: { timeoutMs: 12_000 } })
    expect(own).toEqual([{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }])
    // One try, on its own short timeout.
    expect(visionMock.mock.calls[1][3]).toMatchObject({ timeout: 12_000, maxRetries: 1 })
    // Finished now: another own attempt makes no call.
    await detectReferenceFaces(bytes, 'image/png', undefined, { ownAttempt: { timeoutMs: 12_000 } })
    expect(visionMock).toHaveBeenCalledTimes(2)
  })

  it('ENG-2244 (review 2) — concurrent own attempts of the same bytes pay for one scan', async () => {
    const bytes = Buffer.from('retried-reference')
    visionMock.mockResolvedValue(facesResponse([]))
    await Promise.all([
      detectReferenceFaces(bytes, 'image/png', undefined, { ownAttempt: { timeoutMs: 12_000 } }),
      detectReferenceFaces(bytes, 'image/png', undefined, { ownAttempt: { timeoutMs: 12_000 } }),
    ])
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('does not treat a length stop as no faces', async () => {
    visionMock.mockResolvedValue({ content: '{"faces":[]}', finishReason: 'length' })
    await expect(detectReferenceFaces(Buffer.from('cut-off'), 'image/png')).rejects.toThrow(/length/)
  })

  it('ENG-2297 — leaves the model room to finish its reasoning (1,024 cut off half the production scans)', async () => {
    visionMock.mockResolvedValue(facesResponse([]))
    await detectReferenceFaces(Buffer.from('room-to-reason'), 'image/png')
    const options = visionMock.mock.calls.at(-1)!.at(-1) as { maxTokens: number }
    expect(options.maxTokens).toBeGreaterThanOrEqual(4096)
  })

  it('ENG-2297 — a careful scan that runs out of time or room is asked again with less thinking, not the same way', async () => {
    const face = { x: 0.1, y: 0.1, width: 0.2, height: 0.2 }
    visionMock.mockRejectedValueOnce(new Error('OpenRouter Vision API timed out')).mockResolvedValueOnce(facesResponse([face]))
    expect(await detectReferenceFaces(Buffer.from('busy-picture'), 'image/png')).toHaveLength(1)
    visionMock.mockResolvedValueOnce({ content: '{"faces":[]}', finishReason: 'length' }).mockResolvedValueOnce(facesResponse([face]))
    expect(await detectReferenceFaces(Buffer.from('very-busy-picture'), 'image/png')).toHaveLength(1)
    const options = visionMock.mock.calls.map((call) => call.at(-1) as { maxRetries: number; reasoning?: { effort: string } })
    expect(options.map((option) => option.reasoning?.effort)).toEqual([undefined, 'low', undefined, 'low'])
    expect(options.map((option) => option.maxRetries)).toEqual([1, 2, 1, 2])
  })

  it('ENG-2297 — a failure that is not about time keeps the careful scan', async () => {
    visionMock.mockRejectedValueOnce(new Error('HTTP 429')).mockResolvedValueOnce(facesResponse([]))
    await detectReferenceFaces(Buffer.from('rate-limited'), 'image/png')
    expect(visionMock).toHaveBeenCalledTimes(2)
    expect((visionMock.mock.calls[1].at(-1) as { reasoning?: unknown }).reasoning).toBeUndefined()
  })

  it('does not treat an unreadable reply as no faces', async () => {
    visionMock.mockResolvedValue({ content: 'not json', finishReason: 'stop' })
    await expect(detectReferenceFaces(Buffer.from('garbled'), 'image/png')).rejects.toThrow(/unreadable/)
  })

  it('does not cache a failure — a transient outage must not disable masking for the process', async () => {
    visionMock.mockRejectedValueOnce(new Error('vision down')).mockRejectedValueOnce(new Error('vision down'))
    visionMock.mockResolvedValueOnce(facesResponse([{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }]))
    const bytes = Buffer.from('retry-me')
    await expect(detectReferenceFaces(bytes, 'image/png')).rejects.toThrow('vision down')
    expect(await detectReferenceFaces(bytes, 'image/png')).toHaveLength(1)
  })
})

describe('maskReferenceFaces', () => {
  it('mosaics a detected face and reports what it did', async () => {
    visionMock.mockResolvedValue(facesResponse([{ x: 0.3, y: 0.3, width: 0.4, height: 0.4 }]))
    const source = await checkerImage()
    const result = await maskReferenceFaces(source, 'image/png')

    expect(result.facesDetected).toBe(1)
    expect(result.facesMasked).toBe(1)
    expect(result.detectionFailed).toBeUndefined()
    expect(result.bytes).not.toBe(source)
    expect(await pixelAt(result.bytes, 60, 60)).toBe(await pixelAt(result.bytes, 61, 60))
  })

  it('passes a face-free reference through untouched', async () => {
    visionMock.mockResolvedValue(facesResponse([]))
    const source = await checkerImage()
    const result = await maskReferenceFaces(source, 'image/png')

    expect(result.bytes).toBe(source)
    expect(result.facesDetected).toBe(0)
    expect(result.facesMasked).toBe(0)
    expect(result.detectionFailed).toBeUndefined()
  })

  it('fails OPEN on a length stop — a cut-off reply is not "there was no face"', async () => {
    visionMock.mockResolvedValue({ content: '{"faces":[]}', finishReason: 'length' })
    const source = await checkerImage()
    const result = await maskReferenceFaces(source, 'image/png')

    expect(result.bytes).toBe(source)
    expect(result.detectionFailed).toBe(true)
    expect(result.facesDetected).toBe(0)
  })

  it('fails OPEN and flags it — "we did not check" must never read as "there was no face"', async () => {
    visionMock.mockRejectedValue(new Error('vision unavailable'))
    const source = await checkerImage()
    const result = await maskReferenceFaces(source, 'image/png')

    expect(result.bytes).toBe(source)
    expect(result.detectionFailed).toBe(true)
    expect(result.facesMasked).toBe(0)
  })
})
