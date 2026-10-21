import { execFile } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import ffmpegStatic from 'ffmpeg-static'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { burnShowcaseLogo, showcaseFfmpegPath, showcaseLogoChoice, showcaseLogoOverlay, showcaseLogoPixelWidth, showcaseLogoReady } from '../showcase-logo'
import { describeFfmpegFailure } from '../showcase-logo-exec'
import { showcaseVideoUrlAllowed } from '../showcase-logo-publish'

const execFileAsync = promisify(execFile)

describe('showcase video url', () => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
  afterEach(() => {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = previous
  })

  it('accepts our storage and a known video host, and refuses anything else', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://staging-project.supabase.co'
    expect(showcaseVideoUrlAllowed('https://staging-project.supabase.co/storage/v1/object/public/ai_videos/showcase/a.mp4')).toBe(true)
    expect(showcaseVideoUrlAllowed('https://v3b.fal.media/files/video.mp4')).toBe(true)
    expect(showcaseVideoUrlAllowed('http://169.254.169.254/latest/meta-data')).toBe(false)
    expect(showcaseVideoUrlAllowed('https://evil.example/ai_videos/a.mp4')).toBe(false)
    expect(showcaseVideoUrlAllowed('https://other-project.supabase.co/storage/v1/object/public/ai_videos/a.mp4')).toBe(false)
  })
})

describe('ffmpeg failure reason', () => {
  it('names a timeout instead of echoing the command line', async () => {
    const error = await execFileAsync('sleep', ['5'], { timeout: 100 }).catch((caught: unknown) => caught)
    expect(describeFfmpegFailure(error, 240_000)).toBe('ffmpeg timed out after 240s')
  })

  it('keeps the end of stderr when ffmpeg exits with an error', () => {
    const stderr = `${'x'.repeat(300)}\n[out#0/mp4] Error opening output out.mp4: No space left on device\n`
    const reason = describeFfmpegFailure({ code: 1, stderr }, 4_200)
    expect(reason.startsWith('ffmpeg failed (exit 1) after 4s: …')).toBe(true)
    expect(reason.endsWith('No space left on device')).toBe(true)
    expect(reason.length).toBeLessThanOrEqual(200)
  })

  it('names a kill from outside and a binary that never started', () => {
    expect(describeFfmpegFailure({ signal: 'SIGKILL', code: null }, 61_000)).toBe('ffmpeg was stopped by SIGKILL after 61s')
    expect(describeFfmpegFailure({ code: 'ENOENT' }, 0)).toBe('ffmpeg could not start (ENOENT)')
  })
})

describe('showcase logo', () => {
  // `npm run build` stages the binary the logo route ships with; a plain test run has to stage it too.
  beforeAll(async () => {
    await promisify(execFile)(process.execPath, [join(process.cwd(), 'scripts/stage-showcase-ffmpeg.mjs')])
  })

  it('stays off until corner, width, and margin are all stored', () => {
    expect(showcaseLogoReady({ logo_corner: null, logo_width_ratio: 0.12, logo_margin_px: 16 })).toBeNull()
    expect(showcaseLogoReady({ logo_corner: 'bottom-right', logo_width_ratio: null, logo_margin_px: 16 })).toBeNull()
    expect(showcaseLogoReady({ logo_corner: 'bottom-right', logo_width_ratio: 0.12, logo_margin_px: null })).toBeNull()
    expect(showcaseLogoReady({ logo_corner: 'bottom-right', logo_width_ratio: '0.12', logo_margin_px: '16' })).toEqual({
      corner: 'bottom-right',
      widthRatio: 0.12,
      marginPx: 16,
    })
  })

  it('places the mark from the stored corner without picking one itself', () => {
    expect(showcaseLogoPixelWidth(1920, 0.26)).toBe(498)
    expect(showcaseLogoPixelWidth(1080, 0.3)).toBe(324)
    expect(showcaseLogoOverlay('bottom-right', 0.26, 16, 1920)).toContain('overlay=W-w-16:H-h-16')
    expect(showcaseLogoOverlay('top-left', 0.12, 16, 1080)).toContain('overlay=16:16')
    expect(showcaseLogoOverlay('top-right', 0.3, 16, 1080)).toContain('overlay=W-w-16:16')
    expect(showcaseLogoOverlay('bottom-right', 0.26, 16, 1920)).toContain('scale=w=498:')
    expect(showcaseLogoReady({ logo_corner: 'top-right', logo_width_ratio: 0.5, logo_margin_px: 16 })).toEqual({
      corner: 'top-right',
      widthRatio: 0.5,
      marginPx: 16,
    })
    expect(showcaseLogoReady({ logo_corner: 'top-right', logo_width_ratio: 0.51, logo_margin_px: 16 })).toBeNull()
    expect(showcaseLogoChoice({ width: 1080, height: 1920 })).toEqual({
      logo_corner: 'top-right',
      logo_width_ratio: 0.3,
      logo_margin_px: 48,
    })
    expect(showcaseLogoChoice({ width: 1920, height: 1080 })).toEqual({
      logo_corner: 'top-right',
      logo_width_ratio: 0.18,
      logo_margin_px: 48,
    })
    expect(showcaseLogoReady({ logo_corner: 'top-right', logo_width_ratio: 0.26, logo_margin_px: 114 })?.marginPx).toBe(114)
    expect(showcaseLogoReady({ logo_corner: 'top-right', logo_width_ratio: 0.26, logo_margin_px: 129 })).toBeNull()
    expect(showcaseLogoChoice({ aspectRatio: '9:16' }).logo_width_ratio).toBe(0.3)
    expect(showcaseLogoChoice({ aspectRatio: '16:9' }).logo_width_ratio).toBe(0.18)
  })

  it('selects model-specific or default logo paths', async () => {
    const { resolveShowcaseLogoPath } = await import('../showcase-logo')
    expect(resolveShowcaseLogoPath('seedance-2-5')).toContain('a47-logo-seedance.png')
    expect(resolveShowcaseLogoPath('genjutsu')).toContain('a47-logo.png')
    expect(resolveShowcaseLogoPath(null)).toContain('a47-logo.png')
  })

  it('burns the wordmark with the staged ffmpeg-static binary', async () => {
    expect(typeof ffmpegStatic).toBe('string')
    expect(existsSync(ffmpegStatic as string)).toBe(true)
    const binary = join(process.cwd(), 'node_modules/showcase-ffmpeg/ffmpeg')
    expect(existsSync(binary)).toBe(true)
    expect(binary).not.toBe('/usr/bin/ffmpeg')
    expect(showcaseFfmpegPath()).toBe(ffmpegStatic)
    expect(statSync(binary as string).size).toBe(statSync(ffmpegStatic as string).size)
    const dir = await mkdtemp(join(tmpdir(), 'showcase-logo-src-'))
    try {
      const src = join(dir, 'src.mp4')
      const out = join(dir, 'burned.mp4')
      await execFileAsync(binary as string, [
        '-y',
        '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=1',
        '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
        '-shortest',
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        src,
      ])
      const burned = await burnShowcaseLogo({
        video: await readFile(src),
        corner: 'top-right',
        widthRatio: 0.18,
        marginPx: 8,
        modelKey: 'seedance-2-5',
        ffmpegPath: binary,
      })
      expect(burned.subarray(4, 8).toString()).toBe('ftyp')
      expect(burned.byteLength).toBeGreaterThan(500)
      await writeFile(out, burned)
      const probed = await probeMedia(out)
      expect(probed.width).toBe(320)
      expect(probed.height).toBe(180)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
