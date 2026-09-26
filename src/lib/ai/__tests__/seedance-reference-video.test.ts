import { describe, expect, it } from 'vitest'
import {
  buildReferenceNormalizeArgs,
  normalizedSiblingPath,
  referenceVideoNeedsNormalize,
  seedanceTargetSize,
} from '@/lib/ai/seedance-reference-video'

describe('seedance reference normalize', () => {
  it('fits a 1080p phone clip inside 720p with even pixels', () => {
    expect(seedanceTargetSize(1920, 1080)).toEqual({ width: 1280, height: 720 })
    expect(seedanceTargetSize(1080, 1920)).toEqual({ width: 720, height: 1280 })
  })

  it('leaves an already-720p h264 clip alone and resizes hevc or oversized clips', () => {
    expect(referenceVideoNeedsNormalize({ width: 1280, height: 720, videoCodec: 'h264' })).toBe(false)
    expect(referenceVideoNeedsNormalize({ width: 1920, height: 1080, videoCodec: 'h264' })).toBe(true)
    expect(referenceVideoNeedsNormalize({ width: 1280, height: 720, videoCodec: 'hevc' })).toBe(true)
  })

  it('writes a sibling under the same uploads folder and does not stack suffixes', () => {
    expect(normalizedSiblingPath('user/uploads/video-1.mov')).toBe('user/uploads/video-1-720p.mp4')
    expect(normalizedSiblingPath('user/uploads/video-1-720p.mp4')).toBe('user/uploads/video-1-720p.mp4')
  })

  it('uses the clip-reel encode family and does not force 2 fps or CRF 30', () => {
    const args = buildReferenceNormalizeArgs('in.mov', 'out.mp4', 1280, 720)
    expect(args).toEqual(expect.arrayContaining(['-c:v', 'libx264', '-crf', '21', '-preset', 'veryfast', '-maxrate', '8M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']))
    expect(args).not.toContain('2')
    expect(args).not.toContain('30')
    expect(args.join(' ')).not.toContain('fps=2')
  })
})
