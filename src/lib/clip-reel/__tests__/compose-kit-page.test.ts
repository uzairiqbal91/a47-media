// @vitest-environment node
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { buildKitVideoArgs, composeFailureMessage, composeKitStill, composeKitVideo, cropForBox, ffmpegReason, kitSubtitleAvoid, kitSubtitleRecipe, segmentsSeconds } from '../compose-kit-page'
import { clearSubtitleBand } from '../reel-subtitles'
import { renderKitPage } from '../render-kit-page'
import { kitPageFor } from '../video-kit'
import { videoPreset } from '../video-kit-presets'

describe('ENG-1344 — ffmpegReason', () => {
  it('drops progress lines split by carriage returns and keeps the real error', () => {
    const stderr = '  Metadata:\n    encoder : Lavc61.3.100 aac\nframe=    0 fps=0.0 q=0.0 size=       0KiB time=N/A\rframe=    8 fps=4.0 q=27.0 size=     256KiB time=00:00:00.20\r[out#0/mp4] Error opening output file\nConversion failed!\n'
    expect(ffmpegReason(stderr)).toBe('encoder : Lavc61.3.100 aac [out#0/mp4] Error opening output file Conversion failed!')
  })
  it('a cut stopped by its limit says "timed out" (prepare-reel retries on that)', () => {
    const err = Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGKILL', stderr: 'frame=  97 fps= 10\r' })
    expect(composeFailureMessage(err, 330_000)).toBe('The video timed out after 330 s and was stopped.')
    expect(/timed out/i.test(composeFailureMessage(err, 330_000))).toBe(true)
  })
  it('a stderr flood is not reported as a timeout', () => {
    const err = Object.assign(new Error('stdout maxBuffer length exceeded'), { killed: true, code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', stderr: 'Past duration 0.99 too large\n' })
    expect(composeFailureMessage(err, 330_000)).toBe('The video could not be made: Past duration 0.99 too large')
  })
  it('is empty when ffmpeg printed only progress', () => {
    expect(ffmpegReason('frame=    1 fps=0.7\rframe=    8 fps=4.0\r')).toBe('')
  })
})

describe('cropForBox', () => {
  it('takes the largest crop of the box shape inside the clean area, around the focus', () => {
    // A 1920x1080 broadcast with a timing tower in the left 17% and a name banner below 87%.
    const clean = { x: 330, y: 60, width: 1590, height: 880 }
    const crop = cropForBox(clean, { x: 960, y: 500 }, { width: 1080, height: 608 })
    expect(crop.x).toBeGreaterThanOrEqual(330)
    expect(crop.y).toBeGreaterThanOrEqual(60)
    expect(crop.x + crop.width).toBeLessThanOrEqual(1920)
    expect(crop.y + crop.height).toBeLessThanOrEqual(940)
    expect(Math.abs(crop.width / crop.height - 1080 / 608)).toBeLessThan(0.01)
    expect(crop.width % 2 + crop.height % 2).toBe(0)
  })

  it('keeps the crop inside the clean area when the focus is near an edge', () => {
    const crop = cropForBox({ x: 0, y: 0, width: 1080, height: 1180 }, { x: 1070, y: 10 }, { width: 1080, height: 608 })
    expect(crop.x + crop.width).toBeLessThanOrEqual(1080)
    expect(crop.y).toBe(0)
  })

  it('tightens with zoom', () => {
    const wide = cropForBox({ x: 0, y: 0, width: 1920, height: 1080 }, { x: 960, y: 540 }, { width: 1080, height: 1350 })
    const tight = cropForBox({ x: 0, y: 0, width: 1920, height: 1080 }, { x: 960, y: 540 }, { width: 1080, height: 1350 }, 0.75)
    expect(tight.width).toBeLessThan(wide.width)
  })
})

describe('buildKitVideoArgs', () => {
  const base = {
    canvas: { width: 1080, height: 1350 },
    mediaBox: { x: 70, y: 560, width: 940, height: 560 },
    pagePath: '/tmp/page.png',
    outPath: '/tmp/out.mp4',
  }

  it('joins several clips, fills silence for a silent one and lays the page on top', () => {
    const args = buildKitVideoArgs({
      ...base,
      segments: [
        { path: '/a.mp4', startSeconds: 4, endSeconds: 10, crop: { x: 0, y: 0, width: 1920, height: 1080 }, hasAudio: true },
        { path: '/b.mp4', startSeconds: 0, endSeconds: 5, crop: { x: 100, y: 0, width: 1600, height: 954 }, hasAudio: false },
      ],
    })
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).toContain('concat=n=2:v=1:a=1')
    expect(args).toContain('anullsrc=r=44100:cl=stereo')
    expect(filter).toContain('overlay=70:560')
    expect(args[args.indexOf('-t', args.indexOf('-filter_complex')) + 1]).toBe('11.000')
    expect(args.at(-1)).toBe('/tmp/out.mp4')
  })

  it('adds the still and the subtitle track when given', () => {
    const args = buildKitVideoArgs({
      ...base,
      segments: [{ path: '/a.mp4', startSeconds: 0, endSeconds: 8, crop: { x: 0, y: 0, width: 1920, height: 1080 }, hasAudio: true }],
      still: { path: '/still.png', box: { x: 0, y: 0, width: 1080, height: 1100 } },
      subtitles: { listPath: '/subs.txt', y: 900 },
    })
    const filter = args[args.indexOf('-filter_complex') + 1]
    expect(filter).toContain('[subs]overlay=0:900')
    expect(args).toContain('/still.png')
  })

  it('refuses a page with no clip', () => {
    expect(() => buildKitVideoArgs({ ...base, segments: [] })).toThrow()
  })

  it('sums segment lengths', () => {
    expect(segmentsSeconds([{ path: '', startSeconds: 2, endSeconds: 7, crop: { x: 0, y: 0, width: 2, height: 2 }, hasAudio: true }])).toBe(5)
  })
})

describe('kit subtitles', () => {
  it('maps the kit look onto the reel drawer', () => {
    expect(kitSubtitleRecipe(videoPreset('evolving_reel').subtitles)).toMatchObject({ show: true, style: 'lines', box: 'none' })
  })

  it('keeps subtitles on the footage, inside the safe zone and clear of the page\'s words', () => {
    // Evolving AI reel: media 650..1410 → the band lies inside it.
    const reel = kitSubtitleAvoid({ x: 0, y: 650, width: 1080, height: 760 }, 1920, [])
    const band = clearSubtitleBand(reel.boxes, reel.bands)!
    expect(band.y).toBeGreaterThanOrEqual(650)
    expect(band.y + band.height).toBeLessThanOrEqual(1410)
    // A47 News reel: media 1100..1920 is entirely below the safe zone → no subtitles rather than under Instagram's UI.
    const a47 = kitSubtitleAvoid({ x: 0, y: 1100, width: 1080, height: 820 }, 1920, [])
    expect(clearSubtitleBand(a47.boxes, a47.bands)).toBeNull()
    // Full-bleed cover with words at the bottom: the band stays above them.
    const words = [{ x: 24, y: 892, width: 1032, height: 360 }]
    const cover = kitSubtitleAvoid({ x: 0, y: 0, width: 1080, height: 1350 }, 1350, words)
    const coverBand = clearSubtitleBand(cover.boxes, cover.bands)!
    expect(coverBand.y + coverBand.height).toBeLessThanOrEqual(892)
  })
})

describe('crop edges and lengths', () => {
  it('never starts a crop on an odd pixel left of the clean edge', () => {
    const crop = cropForBox({ x: 331, y: 61, width: 1589, height: 879 }, { x: 0, y: 0 }, { width: 1080, height: 608 })
    expect(crop.x).toBeGreaterThanOrEqual(331)
    expect(crop.x % 2).toBe(0)
    expect(crop.y).toBeGreaterThanOrEqual(61)
  })

  it('refuses a clip with no length', () => {
    expect(() => buildKitVideoArgs({ canvas: { width: 1080, height: 1350 }, mediaBox: { x: 0, y: 0, width: 1080, height: 608 }, pagePath: '/p.png', outPath: '/o.mp4', segments: [{ path: '/a.mp4', startSeconds: 5, endSeconds: 5, crop: { x: 0, y: 0, width: 2, height: 2 }, hasAudio: true }] })).toThrow()
  })

  it('refuses to drop a photo on a page with no picture box', async () => {
    const png = await sharp({ create: { width: 1080, height: 1350, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()
    await expect(composeKitStill({ canvas: { width: 1080, height: 1350 }, pagePng: png, mediaBox: null, photo: { image: png } })).rejects.toThrow()
  })
})

/**
 * End to end with real clips (the 12–13 Oct sample sources). Off unless VIDEO_KIT_E2E_DIR points at a
 * folder holding race1080.mp4, senra_agent.mp4, words_agent.json and kimi_full.jpg; outputs land there.
 */
const E2E = process.env.VIDEO_KIT_E2E_DIR
describe.skipIf(!E2E || !existsSync(path.join(E2E ?? '', 'race1080.mp4')))('compose with real clips', () => {
  const T10 = { accent: '#d7141a', ground: '#000000', ink: '#ffffff' }
  const colours = { accentHex: T10.accent, groundHex: T10.ground, inkHex: T10.ink }
  const logo = () => sharp({ create: { width: 200, height: 200, channels: 4, background: '#d7141a' } }).png().toBuffer()
  const out = (name: string) => { mkdirSync(path.join(E2E!, 'out'), { recursive: true }); return path.join(E2E!, 'out', name) }

  it('Evolving AI reel: Wang, cropped clear of the sponsor logo, subtitles from word timings', async () => {
    const kit = videoPreset('evolving_reel')
    const page = await renderKitPage({ page: kitPageFor(kit, 'reel'), format: 'reel', colours: T10, logo: await logo(), text: { headline: 'Meta\'s AI chief says Muse is not a chatbot', kicker: 'AI desk', brandName: 'Torchlight 10' } })
    const words = (JSON.parse(readFileSync(path.join(E2E!, 'words_agent.json'), 'utf8')) as Array<[number, string]>)
      .filter(([t]) => t >= 1254.9 && t <= 1271.1)
      .map(([t, text], i, all) => ({ text, start: t - 1254.9, end: (all[i + 1]?.[0] ?? t + 0.4) - 1254.9 }))
    const crop = cropForBox({ x: 0, y: 100, width: 1920, height: 980 }, { x: 960, y: 486 }, page.mediaBox!)
    const result = await composeKitVideo({
      canvas: { width: 1080, height: 1920 }, pagePng: page.png, mediaBox: page.mediaBox!,
      segments: [{ path: path.join(E2E!, 'senra_agent.mp4'), startSeconds: 34.9, endSeconds: 51.3, crop, hasAudio: true }],
      subtitles: { words, kit: kit.subtitles, colours },
      textBoxes: page.textBoxes,
      outPath: out('evolving_reel.mp4'), workDir: await mkdtemp(path.join(tmpdir(), 'kit-')),
    })
    expect(result.seconds).toBeCloseTo(16.4, 1)
  }, 180_000)

  it('cream editorial page: F1 finish, timing tower and name banner cropped away', async () => {
    const kit = videoPreset('cream_editorial')
    const page = await renderKitPage({ page: kitPageFor(kit, 'inside'), format: 'carousel', colours: T10, logo: await logo(), text: { headline: 'Two wins in a row', body: 'He crossed the line 7.3 seconds clear of Charles Leclerc, a week after winning in Bahrain.', stat: '11 OCT · SINGAPORE', brandName: 'Torchlight 10', page: { index: 3, total: 7 } } })
    const crop = cropForBox({ x: 360, y: 60, width: 1560, height: 878 }, { x: 1140, y: 500 }, page.mediaBox!)
    await composeKitVideo({
      canvas: { width: 1080, height: 1350 }, pagePng: page.png, mediaBox: page.mediaBox!,
      segments: [{ path: path.join(E2E!, 'race1080.mp4'), startSeconds: 404.3, endSeconds: 414, crop, hasAudio: true }],
      outPath: out('cream_page.mp4'), workDir: await mkdtemp(path.join(tmpdir(), 'kit-')),
    })
  }, 180_000)

  it('A47 News reel: still photo on top, two joined clips below', async () => {
    const kit = videoPreset('a47_reel')
    const page = await renderKitPage({ page: kitPageFor(kit, 'reel'), format: 'reel', colours: T10, logo: await logo(), text: { headline: 'Verstappen Wins in Singapore for the First Time' } })
    const race = path.join(E2E!, 'race1080.mp4')
    const crop = cropForBox({ x: 380, y: 40, width: 1540, height: 896 }, { x: 1150, y: 488 }, page.mediaBox!)
    await composeKitVideo({
      canvas: { width: 1080, height: 1920 }, pagePng: page.png, mediaBox: page.mediaBox!,
      segments: [
        { path: race, startSeconds: 408.6, endSeconds: 414, crop, hasAudio: true },
        { path: race, startSeconds: 441, endSeconds: 447, crop, hasAudio: true },
      ],
      still: { image: readFileSync(path.join(E2E!, 'max455.jpg')), box: page.stillBox!, focus: { x: 0.62, y: 0.45 } },
      outPath: out('a47_reel.mp4'), workDir: await mkdtemp(path.join(tmpdir(), 'kit-')),
    })
  }, 180_000)

  it('photo page', async () => {
    const kit = videoPreset('evolving_carousel')
    const page = await renderKitPage({ page: kitPageFor(kit, 'photo'), format: 'carousel', colours: T10, logo: await logo(), text: { headline: 'The title could be decided in Austin', body: 'Antonelli still leads the championship.', kicker: 'F1 desk', brandName: 'Torchlight 10', page: { index: 6, total: 6 } } })
    const jpg = await composeKitStill({ canvas: { width: 1080, height: 1350 }, pagePng: page.png, mediaBox: page.mediaBox, photo: { image: readFileSync(path.join(E2E!, 'kimi_full.jpg')), focus: { x: 0.5, y: 0.32 } } })
    expect((await sharp(jpg).metadata()).width).toBe(1080)
    await sharp(jpg).toFile(out('photo_page.jpg'))
  }, 60_000)
})

describe('ENG-1322 — fill the box only when it holds what matters; otherwise the whole picture on a blurred copy', () => {
  it('fills when the crop holds the content, re-centres on it when needed, blurs when no crop can', async () => {
    const { framingForBox } = await import('../compose-kit-page')
    const clean = { x: 0, y: 0, width: 1920, height: 1080 }
    // A face in the middle: a tall box's crop holds it.
    expect(framingForBox({ clean, focus: { x: 960, y: 500 }, content: { x: 800, y: 200, width: 320, height: 700 } }, { width: 1080, height: 1350 }).fit).toBe('fill')
    // The subject at the right, the content in the middle: centred on the content, it still fits.
    const recentred = framingForBox({ clean, focus: { x: 1800, y: 500 }, content: { x: 700, y: 200, width: 500, height: 700 } }, { width: 1080, height: 1350 })
    expect(recentred.fit).toBe('fill')
    expect(recentred.crop.x).toBeLessThanOrEqual(700)
    // A chat box at top-left and a person at the right (Videoclaw, 15 Oct): a tall box cannot hold both.
    const whole = framingForBox({ clean, focus: { x: 1300, y: 600 }, content: { x: 60, y: 120, width: 1800, height: 940 } }, { width: 1080, height: 1350 })
    expect(whole).toMatchObject({ fit: 'blur', crop: clean })
    // Older plans have no content: they fill, as before.
    expect(framingForBox({ clean, focus: { x: 960, y: 540 } }, { width: 1080, height: 1350 }).fit).toBe('fill')
  })

  it('a blurred fit lays the whole picture over a blurred, dimmed copy; patches are blurred in place first', async () => {
    const { segmentVideoFilter } = await import('../compose-kit-page')
    const steps = segmentVideoFilter({ crop: { x: 0, y: 0, width: 1920, height: 1080 }, fit: 'blur', patches: [{ x: 1600, y: 940, width: 280, height: 100 }] }, 0, { width: 940, height: 560 }).join(';')
    expect(steps).toMatch(/\[0:v\]split\[s0p0a\]\[s0p0b\]/)
    expect(steps).toMatch(/crop=280:100:1600:940,gblur=sigma=25/)
    expect(steps).toMatch(/overlay=1600:940\[s0p0\]/)
    expect(steps).toMatch(/scale=236:140:force_original_aspect_ratio=increase,crop=236:140,gblur/)
    expect(steps).toMatch(/force_original_aspect_ratio=decrease:force_divisible_by=2/)
    expect(steps).toMatch(/overlay=\(W-w\)\/2:\(H-h\)\/2\[s0o\];\[s0o\]setsar=1,.*\[v0\]$/)
    // A fill is the old crop-and-scale.
    expect(segmentVideoFilter({ crop: { x: 2, y: 4, width: 100, height: 60 } }, 1, { width: 940, height: 560 })).toEqual([expect.stringMatching(/^\[1:v\]crop=100:60:2:4,scale=940:560:flags=lanczos,setsar=1/)])
  })
})
