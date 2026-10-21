import { describe, expect, it } from 'vitest'
import {
  closestLumaRatio,
  cropFollowFilter,
  fitInside,
  LUMA_MAX_FRAMES,
  lumaFrameRate,
  lumaRetimeArgs,
  parseRatio,
  reframeOutputSize,
  resolutionAllowed,
  sameShape,
  shapeAwayFromSource,
  smoothPath,
  sourceTooHeavy,
  tooHeavyMessage,
  tooLongMessage,
} from '@/lib/video-reframe/reframe-shape'
import { lumaReframeCents } from '@/lib/usage/prices'

describe('Reframe price (fal cost × 2.25 on started seconds)', () => {
  it('matches the approved staging prices', () => {
    expect(lumaReframeCents('720p', 10)).toBe(270)
    expect(lumaReframeCents('1080p', 10)).toBe(810)
    expect(lumaReframeCents('720p', 1)).toBe(27)
  })
  it('charges a started second as a whole one', () => {
    expect(lumaReframeCents('720p', 7.2)).toBe(216)
    expect(lumaReframeCents('720p', 8)).toBe(216)
  })
})

describe('shapes', () => {
  it('reads W:H and refuses slivers and junk', () => {
    expect(parseRatio('9:16')).toEqual({ w: 9, h: 16 })
    expect(parseRatio('4:5')).toEqual({ w: 4, h: 5 })
    expect(parseRatio('0:5')).toBeNull()
    expect(parseRatio('1:9')).toBeNull()
    expect(parseRatio('16x9')).toBeNull()
  })
  it('renders unsupported shapes at the closest Luma ratio', () => {
    expect(closestLumaRatio('9:16')).toBe('9:16')
    expect(closestLumaRatio('4:5')).toBe('3:4')
    expect(closestLumaRatio('2:1')).toBe('16:9')
    expect(closestLumaRatio('5:4')).toBe('4:3')
  })
  it('allows 1080p only for landscape and square', () => {
    expect(resolutionAllowed('16:9', '1080p')).toBe(true)
    expect(resolutionAllowed('1:1', '1080p')).toBe(true)
    expect(resolutionAllowed('9:16', '1080p')).toBe(false)
    expect(resolutionAllowed('4:5', '1080p')).toBe(false)
    expect(resolutionAllowed('9:16', '720p')).toBe(true)
  })
  it('sizes the output exactly', () => {
    expect(reframeOutputSize('ai_fill', '9:16', { width: 1920, height: 1080 })).toEqual({ width: 720, height: 1280 })
    expect(reframeOutputSize('ai_fill', '16:9', { width: 608, height: 1080 }, '1080p')).toEqual({ width: 1920, height: 1080 })
    expect(reframeOutputSize('ai_fill', '4:5', { width: 1920, height: 1080 })).toEqual({ width: 720, height: 900 })
    expect(reframeOutputSize('crop_follow', '9:16', { width: 1920, height: 1080 })).toEqual({ width: 606, height: 1080 })
    expect(fitInside(1080, 1920, '1:1')).toEqual({ width: 1080, height: 1080 })
  })
  it('knows when a clip is already the shape', () => {
    expect(sameShape(1920, 1080, '16:9')).toBe(true)
    expect(sameShape(1920, 1080, '9:16')).toBe(false)
  })
})

describe('frame rate sent to Luma (it keeps at most 241 frames)', () => {
  it('sends a clip that fits in 241 frames at its own rate', () => {
    expect(lumaFrameRate(10, 24)).toBe(24)
    expect(lumaFrameRate(8, 30)).toBe(30)
    expect(lumaFrameRate(4, 60)).toBe(60)
    expect(lumaFrameRate(10, 23.976)).toBe(23.976)
    expect(lumaFrameRate(10.05, 23.976)).toBe(23.976)
  })
  it('re-times a clip over 241 frames to 24 fps', () => {
    expect(lumaFrameRate(10, 30)).toBe(24)
    expect(lumaFrameRate(6, 60)).toBe(24)
    expect(lumaFrameRate(10, 29.97)).toBe(24)
  })
  it('re-encodes the 10.05 s slack edge at 24 fps (241.2 frames), where -frames:v 241 trims it', () => {
    expect(lumaFrameRate(10.05, 24)).toBe(24)
    expect(10.05 * 24).toBeGreaterThan(LUMA_MAX_FRAMES)
  })
  it('keeps every clip up to 10 s plus slack within 241 frames once re-timed', () => {
    for (const rate of [24, 25, 30, 50, 60, 120]) {
      expect(Math.floor(10 * lumaFrameRate(10, rate))).toBeLessThanOrEqual(LUMA_MAX_FRAMES)
    }
  })
})

describe('the 24 fps copy for Luma', () => {
  const args = lumaRetimeArgs('in.mov', 'out.mp4', ['-c:v', 'libx264'])
  it('re-times to 24 fps and shrinks the long side to 1920 at most, never up, keeping even sizes', () => {
    expect(args[args.indexOf('-vf') + 1]).toBe("fps=24,scale=w='if(gt(iw,ih),min(1920,iw),-2)':h='if(gt(iw,ih),-2,min(1920,ih))'")
    expect(args[args.indexOf('-frames:v') + 1]).toBe(String(LUMA_MAX_FRAMES))
  })
  it('caps the decoder and the encoder at two threads', () => {
    expect(args.slice(0, 4)).toEqual(['-threads', '2', '-i', 'in.mov'])
    expect(args.slice(-5)).toEqual(['-threads', '2', '-c:v', 'libx264', 'out.mp4'])
  })
})

describe('heaviest source we take (4K at 60 fps)', () => {
  it('takes 4K60 and cinema 4K60 (either way up), 1080p60 and 59.94 fps', () => {
    expect(sourceTooHeavy(4096, 2160, 60)).toBe(false)
    expect(sourceTooHeavy(2160, 4096, 60)).toBe(false)
    expect(sourceTooHeavy(3840, 2160, 60)).toBe(false)
    expect(sourceTooHeavy(2160, 3840, 60)).toBe(false)
    expect(sourceTooHeavy(1920, 1080, 60)).toBe(false)
    expect(sourceTooHeavy(3840, 2160, 59.94)).toBe(false)
  })
  it('refuses 8K30, 4K120 and 1080p240 (the same pixel rate as 4K60)', () => {
    expect(sourceTooHeavy(7680, 4320, 30)).toBe(true)
    expect(sourceTooHeavy(3840, 2160, 120)).toBe(true)
    expect(sourceTooHeavy(1920, 1080, 240)).toBe(true)
  })
  it('refuses anything wider than cinema 4K or taller than 2160 on the short side', () => {
    expect(sourceTooHeavy(4097, 2160, 30)).toBe(true)
    expect(sourceTooHeavy(3840, 2400, 30)).toBe(true)
  })
})

describe('refusal wording (block and server share it)', () => {
  it('names the clip length to one decimal', () => {
    expect(tooLongMessage(12.34)).toBe('This clip is 12.3 seconds. Reframe takes up to 10. Use a shorter clip.')
  })
  it('names the size and frame rate', () => {
    expect(tooHeavyMessage(3840, 2160, 120)).toBe('This clip is 3840×2160 at 120 fps. Reframe takes up to 4K at 60 fps. Use a smaller clip.')
    expect(tooHeavyMessage(1920, 1080, 239.76)).toBe('This clip is 1920×1080 at 239.76 fps. Reframe takes up to 4K at 60 fps. Use a smaller clip.')
  })
})

describe('shape picked away from the clip\'s own', () => {
  it('turns a wide clip tall, a tall clip wide, a square clip tall', () => {
    expect(shapeAwayFromSource(1920, 1080, '16:9')).toBe('9:16')
    expect(shapeAwayFromSource(1080, 1920, '9:16')).toBe('16:9')
    expect(shapeAwayFromSource(1080, 1080, '1:1')).toBe('9:16')
    expect(shapeAwayFromSource(1080, 1350, '4:5')).toBe('16:9')
  })
  it('leaves a shape that already differs from the clip', () => {
    expect(shapeAwayFromSource(1920, 1080, '1:1')).toBeNull()
    expect(shapeAwayFromSource(1920, 1080, '9:16')).toBeNull()
    expect(shapeAwayFromSource(1080, 1920, '4:5')).toBeNull()
  })
  it('does nothing without a size', () => {
    expect(shapeAwayFromSource(0, 0, '16:9')).toBeNull()
  })
})

describe('crop and follow path', () => {
  it('fills gaps from the nearest sighting and centres when nothing was seen', () => {
    const path = smoothPath([{ t: 0, x: 0.2, y: 0.5 }, { t: 1, x: null, y: null }])
    expect(path.every(p => p.x === 0.2)).toBe(true)
    expect(smoothPath([{ t: 0, x: null, y: null }])).toEqual([{ t: 0, x: 0.5, y: 0.5 }])
  })
  it('keeps the box inside the frame and moves it over time', () => {
    const filter = cropFollowFilter({ width: 1280, height: 720 }, '9:16', [{ t: 0, x: 0, y: 0.5 }, { t: 4, x: 1, y: 0.5 }])
    expect(filter.startsWith('crop=404:720:')).toBe(true)
    expect(filter).toContain('0+(876)*(t-0.000)/4.000')
  })
  it('uses a still crop where the person dragged the box', () => {
    expect(cropFollowFilter({ width: 1280, height: 720 }, '1:1', [], { x: 0.25, y: 0.5 })).toBe('crop=720:720:0:0')
  })
})
