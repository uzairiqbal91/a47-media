import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { burnShowcaseLogo, showcaseFfmpegPath, showcaseLogoChoice, showcaseLogoOverlay, showcaseLogoPixelWidth, showcaseLogoReady } from '../showcase-logo'

const execFileAsync = promisify(execFile)

describe('showcase logo', () => {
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

  const binary = showcaseFfmpegPath()
  it.skipIf(!binary)('burns the wordmark onto a clip', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'showcase-logo-src-'))
    try {
      const src = join(dir, 'src.mp4')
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
        corner: 'bottom-right',
        widthRatio: 0.18,
        marginPx: 8,
      })
      expect(burned.subarray(4, 8).toString()).toBe('ftyp')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
