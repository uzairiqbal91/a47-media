// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

import { ffmpegBinaryPath, probeMedia } from '../compose-seventy-thirty'
import { REEL_PART_LAYOUTS, applyPartLayouts, partLayoutPage, renderKitReelSequence, type ReelSection } from '../kit-reel-sequence'
import { reelTemplatePreset } from '../reel-template-presets'
import { kitPageSchema } from '../video-kit'
import { ensureVideoKitFonts } from '../video-kit-fonts'

const sections: ReelSection[] = [{ page: 'reel_title', from: 0, to: 3 }, { page: 'reel', from: 3, to: 30 }, { page: 'reel_end', from: 30, to: 32.5 }]

describe('switching the layout for part of a reel (ENG-1858)', () => {
  it('splits the main page at the part and leaves the openers and end card alone', () => {
    expect(applyPartLayouts(sections, [{ from: 12, to: 20, layout: 'framed' }]).map((s) => [s.page, s.from, s.to, s.layout ?? null])).toEqual([
      ['reel_title', 0, 3, null], ['reel', 3, 12, null], ['reel', 12, 20, 'framed'], ['reel', 20, 30, null], ['reel_end', 30, 32.5, null],
    ])
  })
  it('a part over the title only changes the main page\'s share; a later part wins where two overlap', () => {
    expect(applyPartLayouts(sections, [{ from: 0, to: 10, layout: 'boxed' }, { from: 8, to: 14, layout: 'headline_card' }]).map((s) => [s.page, s.from, s.to, s.layout ?? null])).toEqual([
      ['reel_title', 0, 3, null], ['reel', 3, 8, 'boxed'], ['reel', 8, 14, 'headline_card'], ['reel', 14, 30, null], ['reel_end', 30, 32.5, null],
    ])
  })
  it('ignores a part with no length or an unknown layout', () => {
    expect(applyPartLayouts(sections, [{ from: 5, to: 5, layout: 'framed' }, { from: 5, to: 9, layout: 'diagonal' as never }])).toEqual(sections)
  })
  it('every layout draws a valid page from every ready-made template', () => {
    for (const preset of ['full_title', 'framed_headline', 'split_70_30', 'interview', 'podcast_crop', 'photo_story'] as const) {
      const kit = reelTemplatePreset(preset)!.kit
      for (const layout of REEL_PART_LAYOUTS) {
        const page = partLayoutPage(kit, kit.pages.reel!, layout)
        expect(kitPageSchema.safeParse(page).success).toBe(true)
        expect(page.media).toBeDefined()
      }
    }
  })
})

const ffmpeg = ffmpegBinaryPath()
describe.skipIf(!ffmpeg)('drawing a reel with a part in another layout', () => {
  it('renders the part as its own screen inside one reel', async () => {
    ensureVideoKitFonts()
    const dir = await mkdtemp(join(tmpdir(), 'part-layouts-'))
    try {
      const clipPath = join(dir, 'clip.mp4')
      await promisify(execFile)(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'testsrc=s=360x640:d=12:r=30', '-f', 'lavfi', '-i', 'sine=d=12', '-pix_fmt', 'yuv420p', '-shortest', clipPath])
      const outPath = join(dir, 'out.mp4')
      const result = await renderKitReelSequence({
        kit: reelTemplatePreset('full_title')!.kit, format: 'reel', colours: { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' },
        text: { headline: 'Floods close the north road', brandName: 'Torchlight' }, logo: null, still: null,
        clips: [{ path: clipPath, startSeconds: 0, endSeconds: 12, clean: { x: 0, y: 0, width: 360, height: 640 }, focus: { x: 180, y: 260 }, hasAudio: true }],
        clipShape: { width: 360, height: 640 }, words: null,
        subtitleColours: { groundHex: '#f4efe6', accentHex: '#c8462b', inkHex: '#1f1d1a' },
        trackSubject: async () => null,
        partLayouts: [{ from: 6, to: 9, layout: 'framed' }],
        outPath, workDir: dir, timeoutMs: () => 120_000,
      })
      expect(result.sections.map((s) => [s.page, s.layout ?? null])).toEqual([['reel_title', null], ['reel', null], ['reel', 'framed'], ['reel', null], ['reel_end', null]])
      expect(await probeMedia(outPath)).toMatchObject({ width: 1080, height: 1920, hasAudio: true })
      // Review of ENG-1856 — the headline counts as drawn when a screen drew it.
      expect(result.headlineShown).toBe(true)
      expect(typeof result.contextShown).toBe('boolean')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 120_000)
})
