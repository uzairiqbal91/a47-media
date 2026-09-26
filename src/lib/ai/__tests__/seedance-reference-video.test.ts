import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { ffmpegBinaryPath, hdrSource, probeMedia, toneMapSteps } from '@/lib/clip-reel/compose-seventy-thirty'
import { frameSaturation, makeHlgClip } from '@/lib/clip-reel/__tests__/hdr-fixture'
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

describe('an iPhone HDR reference clip reaches Seedance with its colours (ENG-839)', () => {
  it('converts an HDR clip even when it is already H.264 at 720p', () => {
    expect(referenceVideoNeedsNormalize({ width: 1280, height: 720, videoCodec: 'h264', hdr: false })).toBe(false)
    expect(referenceVideoNeedsNormalize({ width: 1280, height: 720, videoCodec: 'h264', hdr: true })).toBe(true)
  })

  it('adds the tone-map steps after the resize, and nothing for an ordinary clip', () => {
    const vf = (args: string[]) => args[args.indexOf('-vf') + 1]
    expect(vf(buildReferenceNormalizeArgs('in.mov', 'out.mp4', 1280, 720))).toBe('scale=1280:720')
    expect(vf(buildReferenceNormalizeArgs('in.mov', 'out.mp4', 1280, 720, ['zscale=t=linear', 'format=yuv420p']))).toBe('scale=1280:720,zscale=t=linear,format=yuv420p')
  })

  const ffmpeg = ffmpegBinaryPath()
  it.skipIf(!ffmpeg)('normalizes a real HLG clip to ordinary BT.709 video, not washed out', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seedance-ref-hdr-'))
    try {
      const clip = await makeHlgClip(ffmpeg!, dir, 'iphone-hdr.mov', '1920x1080')
      const probed = await probeMedia(clip)
      const out = join(dir, 'out.mp4')
      await promisify(execFile)(ffmpeg!, buildReferenceNormalizeArgs(clip, out, 1280, 720, toneMapSteps(hdrSource(probed))), { timeout: 60_000 })
      expect((await probeMedia(out)).colorTransfer).toBe('bt709')
      expect(await frameSaturation(ffmpeg!, out)).toBeGreaterThan(0.85)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
