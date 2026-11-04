// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

import { ffmpegBinaryPath } from '../compose-seventy-thirty'
import { renderKitReelSequence } from '../kit-reel-sequence'
import { reelTemplatePreset } from '../reel-template-presets'
import { ensureVideoKitFonts } from '../video-kit-fonts'

const ffmpeg = ffmpegBinaryPath()
describe.skipIf(!ffmpeg)('a template reel\'s time (review of ENG-1856)', () => {
  it('stops as a timeout when no time is left, never running a part with no limit (review of ENG-1856)', async () => {
    ensureVideoKitFonts()
    const dir = await mkdtemp(join(tmpdir(), 'part-layouts-late-'))
    try {
      const clipPath = join(dir, 'clip.mp4')
      await promisify(execFile)(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'testsrc=s=360x640:d=4:r=30', '-f', 'lavfi', '-i', 'sine=d=4', '-pix_fmt', 'yuv420p', '-shortest', clipPath])
      await expect(renderKitReelSequence({
        kit: reelTemplatePreset('full_title')!.kit, format: 'reel', colours: { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' },
        text: { headline: 'Floods close the north road' }, logo: null, still: null,
        clips: [{ path: clipPath, startSeconds: 0, endSeconds: 4, clean: { x: 0, y: 0, width: 360, height: 640 }, focus: { x: 180, y: 260 }, hasAudio: true }],
        clipShape: { width: 360, height: 640 }, words: null,
        subtitleColours: { groundHex: '#f4efe6', accentHex: '#c8462b', inkHex: '#1f1d1a' },
        trackSubject: async () => null,
        outPath: join(dir, 'out.mp4'), workDir: dir, timeoutMs: () => -500,
      })).rejects.toThrow(/timed out/)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('a timed-out render\'s retry does not look for the subject again (review of ENG-1856)', async () => {
    ensureVideoKitFonts()
    const dir = await mkdtemp(join(tmpdir(), 'part-layouts-cache-'))
    try {
      const trackCache = new Map<string, Promise<Array<{ t: number; x: number; y: number }> | null>>()
      let looks = 0
      const attempt = () => renderKitReelSequence({
        kit: { ...reelTemplatePreset('full_title')!.kit, wideFit: 'crop_follow' }, format: 'reel', colours: { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' },
        text: { headline: 'Floods close the north road' }, logo: null, still: null,
        clips: [{ path: join(dir, 'wide.mp4'), startSeconds: 0, endSeconds: 6, clean: { x: 0, y: 0, width: 1920, height: 1080 }, focus: { x: 960, y: 500 }, hasAudio: true }],
        clipShape: { width: 1920, height: 1080 }, words: null,
        subtitleColours: { groundHex: '#f4efe6', accentHex: '#c8462b', inkHex: '#1f1d1a' },
        trackSubject: async () => { looks++; return [{ t: 0, x: 0.3, y: 0.5 }, { t: 6, x: 0.7, y: 0.5 }] },
        trackCache,
        outPath: join(dir, 'out.mp4'), workDir: dir, timeoutMs: () => -1,
      })
      await expect(attempt()).rejects.toThrow(/timed out/)
      await expect(attempt()).rejects.toThrow(/timed out/)
      expect(looks).toBe(1)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
