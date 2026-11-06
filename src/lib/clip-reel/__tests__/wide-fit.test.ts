// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

import { trackTimes } from '../clip-subject-track'
import { segmentVideoFilter } from '../compose-kit-page'
import { ffmpegBinaryPath, probeMedia } from '../compose-seventy-thirty'
import { boxedPage, fitWideFootage, headlineCardPage, renderKitReelSequence } from '../kit-reel-sequence'
import { followKeys, ownWordsFraming, type KitVideoClip } from '../kit-video-page'
import { videoKitSchema, type VideoKit } from '../video-kit'
import { ensureVideoKitFonts } from '../video-kit-fonts'
import { videoPreset } from '../video-kit-presets'

const wideClip = (extra: Partial<KitVideoClip> = {}): KitVideoClip => ({
  path: 'wide.mp4', startSeconds: 2, endSeconds: 8, clean: { x: 0, y: 0, width: 1920, height: 1080 }, focus: { x: 960, y: 400 }, hasAudio: true, ...extra,
})

const template = (wideFit: VideoKit['wideFit']): VideoKit => {
  const base = videoPreset('evolving_reel')
  return videoKitSchema.parse({
    ...base,
    wideFit,
    pages: {
      reel: { background: { kind: 'solid', colours: ['#000000'] }, media: { box: { x: 0, y: 0, width: 1, height: 1 } }, logo: { box: { x: 0.72, y: 0.06, width: 0.2, height: 0.04 } }, texts: [] },
      reel_title: { background: { kind: 'solid', colours: ['#000000'] }, media: { box: { x: 0, y: 0, width: 1, height: 1 } }, texts: [
        { content: 'headline', box: { x: 0.17, y: 0.48, width: 0.66, height: 0.17 }, family: 'condensed_sans', weight: 900, sizePx: 140, colour: '#ffffff', case: 'upper' },
      ] },
    },
  })
}

describe('a crop that follows the subject', () => {
  it('turns the tracked path into keys timed from the clip\'s start, inside the clean area', () => {
    const keys = followKeys(wideClip({ track: [{ t: 2, x: 0.2, y: 0.4 }, { t: 5, x: 0.5, y: 0.4 }, { t: 8, x: 0.9, y: 0.4 }, { t: 30, x: 0.1, y: 0.1 }] }), { width: 608, height: 1080 }, { width: 1920, height: 1080 })
    expect(keys).toEqual([{ t: 0, x: 80, y: 0 }, { t: 3, x: 656, y: 0 }, { t: 6, x: 1312, y: 0 }])
  })
  it('does not move for a still subject or too few points', () => {
    expect(followKeys(wideClip({ track: [{ t: 2, x: 0.5, y: 0.5 }, { t: 6, x: 0.5, y: 0.5 }] }), { width: 608, height: 1080 }, { width: 1920, height: 1080 })).toBeNull()
    expect(followKeys(wideClip({ track: [{ t: 3, x: 0.2, y: 0.5 }] }), { width: 608, height: 1080 }, { width: 1920, height: 1080 })).toBeNull()
  })
  it('the filter glides between keys, commas escaped; a still crop is unchanged', () => {
    const crop = { x: 80, y: 0, width: 608, height: 1080 }
    const still = segmentVideoFilter({ crop }, 0, { width: 1080, height: 1920 }).join(';')
    expect(still).toContain('crop=608:1080:80:0,')
    const moving = segmentVideoFilter({ crop, follow: [{ t: 0, x: 80, y: 0 }, { t: 3, x: 656, y: 0 }] }, 0, { width: 1080, height: 1920 }).join(';')
    expect(moving).toContain('crop=608:1080:if(lt(t\\,3.000)\\,80+(576)*(t-0.000)/3.000\\,656):0,')
  })
  it('looks at about one frame a second, at most sixteen', () => {
    expect(trackTimes(2, 6)).toEqual([2, 3, 4, 5, 5.9])
    expect(trackTimes(0, 60)).toHaveLength(16)
  })
})

describe('landscape footage under a template', () => {
  const track = async () => [{ t: 2, x: 0.2, y: 0.4 }, { t: 8, x: 0.8, y: 0.4 }]
  const wide = { width: 1920, height: 1080 }

  it('upright footage, or a template without a choice, keeps today\'s page and clips', async () => {
    const kit = template('crop_follow')
    const upright = await fitWideFootage(kit, [wideClip()], { width: 1080, height: 1920 }, track)
    expect(upright.clips[0].track).toBeUndefined()
    const none = await fitWideFootage(template(undefined), [wideClip()], wide, track)
    expect(none.clips).toEqual([wideClip()])
  })
  it('crop and follow tracks the subject, but a clip with its own words is boxed instead', async () => {
    const fitted = await fitWideFootage(template('crop_follow'), [wideClip(), wideClip({ ownSubtitles: true })], wide, track)
    expect(fitted.clips[0]).toMatchObject({ track: [{ t: 2 }, { t: 8 }], frame: wide })
    expect(fitted.clips[1]).toMatchObject({ content: wideClip().clean })
    expect(fitted.clips[1].track).toBeUndefined()
  })
  it('a thin sponsor mark along the top edge does not stop the crop; a real banner still boxes (ENG-1853 prod)', async () => {
    // Prod reel c15cd5e3: a 1280x720 podcast whose only "own words" were the "PRESENTED BY ramp" bug at 4–11%.
    const shape = { width: 1280, height: 720 }
    // Its read also marked "everything that matters" as nearly the whole picture, which boxes any tall crop.
    const content = { x: 0, y: 22, width: 1254, height: 698 }
    const clip = wideClip({ clean: { x: 0, y: 0, width: 1280, height: 720 }, focus: { x: 640, y: 300 }, content, textBands: [{ top: 0.04 * 720, bottom: 0.11 * 720 }] })
    const fitted = await fitWideFootage(template('crop_follow'), [clip], shape, track)
    expect(fitted.clips[0]).toMatchObject({ track: [{ t: 2 }, { t: 8 }], frame: shape })
    expect(fitted.clips[0].content).toBeUndefined()
    // The 70/30 page's media box (1080x1344): the read clip is boxed on a blur; the fitted one fills it.
    const box = { x: 0, y: 576, width: 1080, height: 1344 }
    const page = template('crop_follow').pages.reel!
    expect(ownWordsFraming(clip, page, 'reel', box, box).fit).toBe('blur')
    expect(ownWordsFraming(fitted.clips[0], page, 'reel', box, box).fit ?? 'fill').toBe('fill')
    // A failed look still crops (on the focus), never boxes.
    expect((await fitWideFootage(template('crop_follow'), [clip], shape, async () => null)).clips[0].content).toBeUndefined()
    const banner = wideClip({ clean: { x: 0, y: 0, width: 1280, height: 720 }, textBands: [{ top: 0.78 * 720, bottom: 0.9 * 720 }] })
    const boxed = await fitWideFootage(template('crop_follow'), [banner], shape, track)
    expect(boxed.clips[0].track).toBeUndefined()
    expect(boxed.clips[0].content).toEqual(banner.clean)
    const tallTop = wideClip({ clean: { x: 0, y: 0, width: 1280, height: 720 }, textBands: [{ top: 0, bottom: 0.2 * 720 }] })
    expect((await fitWideFootage(template('crop_follow'), [tallTop], shape, track)).clips[0].track).toBeUndefined()
  })
  it('looks at each source once over all the time the reel uses from it (review)', async () => {
    const seen: Array<[number, number]> = []
    const once = async (clip: KitVideoClip) => { seen.push([clip.startSeconds, clip.endSeconds]); return [{ t: 0, x: 0.2, y: 0.5 }, { t: 20, x: 0.8, y: 0.5 }] }
    const fitted = await fitWideFootage(template('crop_follow'), [wideClip({ startSeconds: 2, endSeconds: 5 }), wideClip({ startSeconds: 12, endSeconds: 16 })], wide, once)
    expect(seen).toEqual([[2, 16]])
    expect(fitted.clips.every((c) => c.track?.length === 2)).toBe(true)
  })
  it('a clip from a different-sized source is not followed (review)', async () => {
    const fitted = await fitWideFootage(template('crop_follow'), [wideClip({ path: 'small.mp4', clean: { x: 0, y: 0, width: 2560, height: 1440 } })], wide, track)
    expect(fitted.clips[0].track).toBeUndefined()
  })
  it('a clip with its own words is shown whole under a box of another shape too (review)', async () => {
    expect((await fitWideFootage(template('boxed_page'), [wideClip({ ownSubtitles: true })], wide, track)).clips[0].content).toEqual(wideClip().clean)
    expect((await fitWideFootage(template('headline_card'), [wideClip({ textBands: [{ top: 0, bottom: 100 }] })], wide, track)).clips[0].content).toEqual(wideClip().clean)
  })
  it('a short slice of a sparsely looked-at clip still glides from its own start (review)', () => {
    const keys = followKeys(wideClip({ startSeconds: 4, endSeconds: 6, track: [{ t: 0, x: 0.2, y: 0.4 }, { t: 10, x: 0.8, y: 0.4 }] }), { width: 608, height: 1080 }, { width: 1920, height: 1080 })
    expect(keys?.map((k) => k.t)).toEqual([0, 2])
    expect(keys![1].x).toBeGreaterThan(keys![0].x)
  })
  it('a failed look keeps the still crop', async () => {
    const fitted = await fitWideFootage(template('crop_follow'), [wideClip()], wide, async () => null)
    expect(fitted.clips[0].track).toBeUndefined()
  })
  it('boxed on a blur, boxed on the page, or under a headline card', async () => {
    expect((await fitWideFootage(template('boxed_blur'), [wideClip()], wide, track)).clips[0].content).toEqual(wideClip().clean)
    expect((await fitWideFootage(template('boxed_page'), [wideClip()], wide, track)).page).toEqual(boxedPage(template(undefined).pages.reel!))
    const card = headlineCardPage(template('headline_card'))
    expect(card.media?.box).toEqual({ x: 0, y: 0.36, width: 1, height: 0.316 })
    expect(card.texts[0]).toMatchObject({ content: 'headline', family: 'condensed_sans', colour: 'ink', box: { y: 0.17 } })
    expect(card.logo).toBeDefined()
  })
})

const ffmpeg = ffmpegBinaryPath()
describe.skipIf(!ffmpeg)('drawing landscape footage', () => {
  it('a following crop and a headline card both render a full tall reel', async () => {
    ensureVideoKitFonts()
    const dir = await mkdtemp(join(tmpdir(), 'wide-fit-'))
    try {
      const clipPath = join(dir, 'wide.mp4')
      await promisify(execFile)(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'testsrc=s=640x360:d=6:r=30', '-f', 'lavfi', '-i', 'sine=d=6', '-pix_fmt', 'yuv420p', '-shortest', clipPath])
      for (const fit of ['crop_follow', 'headline_card'] as const) {
        const outPath = join(dir, `${fit}.mp4`)
        await renderKitReelSequence({
          kit: template(fit), format: 'reel', colours: { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' },
          text: { headline: 'Floods close the north road' }, logo: null, still: null,
          clips: [{ path: clipPath, startSeconds: 0, endSeconds: 6, clean: { x: 0, y: 0, width: 640, height: 360 }, focus: { x: 320, y: 180 }, hasAudio: true }],
          clipShape: { width: 640, height: 360 }, words: null,
          subtitleColours: { groundHex: '#f4efe6', accentHex: '#c8462b', inkHex: '#1f1d1a' },
          trackSubject: async () => [{ t: 0, x: 0.2, y: 0.5 }, { t: 3, x: 0.5, y: 0.5 }, { t: 6, x: 0.8, y: 0.5 }],
          outPath, workDir: join(dir, fit), timeoutMs: () => 120_000,
        })
        expect(await probeMedia(outPath)).toMatchObject({ width: 1080, height: 1920, hasAudio: true })
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 120_000)
})
