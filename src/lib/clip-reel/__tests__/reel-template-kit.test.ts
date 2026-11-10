// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import { probeMedia, ffmpegBinaryPath } from '../compose-seventy-thirty'
import { segmentVideoFilter } from '../compose-kit-page'
import { buildSequenceSoundArgs, clipsBetween, fitSectionsToClips, planReelSections, renderKitReelSequence, sectionWordsFor, splitAtPhotos, wordsBetween } from '../kit-reel-sequence'
import type { KitVideoClip } from '../kit-video-page'
import type { ReelTemplateRead } from '../reel-template-read-contract'
import { kitFromTemplateRead, sizeForBox } from '../reel-template-kit'
import { videoKitSchema, type VideoKit } from '../video-kit'
import { VIDEO_PRESET_IDS, videoPreset } from '../video-kit-presets'
import { ensureVideoKitFonts } from '../video-kit-fonts'

const text = (role: string, box: { x: number; y: number; w: number; h: number }, extra: Record<string, unknown> = {}) => ({
  role, box, align: 'center', case: 'as_written', weight: 'regular', font: 'sans', colour: '#ffffff', seen: '', measured: true, ...extra,
})

/** Andre's DeIP-ISyrrw reel as the reader returned it (trimmed to what the template uses). */
const read = {
  version: 1,
  durationSeconds: 80,
  shots: [{ start: 0, end: 4, screen: 's1' }, { start: 4, end: 70, screen: 's2' }, { start: 70, end: 77, screen: 's3' }, { start: 77, end: 80, screen: 's4' }],
  screens: [
    { id: 's1', kind: 'title', summary: '', background: { kind: 'footage', colour: null }, media: [{ role: 'video', box: { x: 0, y: 0, w: 1, h: 1 }, fit: 'fill', followsSubject: true, treatment: 'colour' }],
      text: [text('headline', { x: 0.171, y: 0.485, w: 0.662, h: 0.168 }, { case: 'upper', weight: 'black', font: 'condensed_sans', seen: 'GREAT FOUNDERS\nNEVER SELL OUT' }), text('sponsor', { x: 0.725, y: 0.126, w: 0.204, h: 0.044 })], shots: [0] },
    { id: 's2', kind: 'video', summary: '', background: { kind: 'footage', colour: null }, media: [{ role: 'video', box: { x: 0, y: 0, w: 1, h: 1 }, fit: 'fill', followsSubject: true, treatment: 'colour' }],
      text: [text('subtitle', { x: 0.26, y: 0.507, w: 0.48, h: 0.029 }, { seen: 'the board which I think' }), text('sponsor', { x: 0.725, y: 0.126, w: 0.204, h: 0.044 })], shots: [1] },
    { id: 's3', kind: 'photo', summary: '', background: { kind: 'solid', colour: '#ffffff' }, media: [{ role: 'photo', box: { x: 0.098, y: 0.205, w: 0.809, h: 0.531 }, fit: 'fill', followsSubject: false, treatment: 'black_and_white' }],
      text: [text('sponsor', { x: 0.732, y: 0.126, w: 0.181, h: 0.039 }, { colour: '#000000' })], shots: [2] },
    { id: 's4', kind: 'end_card', summary: '', background: { kind: 'solid', colour: '#ffffff' }, media: [],
      text: [text('end_title', { x: 0.179, y: 0.159, w: 0.642, h: 0.37 }, { colour: '#000000', weight: 'black', font: 'condensed_sans', case: 'upper', seen: 'DAVID\nSENRA' }), text('sponsor', { x: 0.229, y: 0.554, w: 0.54, h: 0.052 }, { colour: '#000000' })], shots: [3] },
  ],
  order: '',
  subtitles: { box: { x: 0.26, y: 0.507, w: 0.48, h: 0.029 }, lines: 1, case: 'as_written', colour: '#ffffff', highlight: null, onBox: false, font: 'sans' },
  pace: { averageShotSeconds: 4.7, titleSeconds: 4.03, endCardSeconds: 2.75, opening: [{ kind: 'title', seconds: 4.03 }], cutsOn: 'sentence' },
  wideFit: { fit: 'crop_follow_subject', note: '' },
  leftOut: ['Sponsor logos'],
} as ReelTemplateRead

describe('a template from one example', () => {
  const kit = kitFromTemplateRead(read)

  it('keeps the example\'s screens and timing, and builds what it never showed', () => {
    expect(Object.keys(kit.pages).sort()).toEqual(['reel', 'reel_end', 'reel_photo', 'reel_title'])
    expect(kit.sequence).toEqual({ titleSeconds: 4.03, nameCardSeconds: 0, endCardSeconds: 2.75, openerSubtitles: false, madeByUs: [] })
    const { sequence } = kitFromTemplateRead({ ...read, screens: read.screens.filter((s) => s.kind !== 'photo' && s.kind !== 'end_card') })
    expect(sequence?.madeByUs).toEqual(['reel_photo', 'reel_end'])
  })
  it('copies positions and type, never identity: a sponsor tag becomes the logo spot, the show name the brand\'s name', () => {
    const title = kit.pages.reel_title!
    expect(title.texts[0]).toMatchObject({ content: 'headline', box: { x: 0.171, y: 0.485, width: 0.662, height: 0.168 }, family: 'condensed_sans', weight: 900, case: 'upper', colour: '#ffffff', shadow: true })
    expect(title.logo?.box).toEqual({ x: 0.725, y: 0.126, width: 0.204, height: 0.044 })
    expect(kit.pages.reel_end!.texts[0]).toMatchObject({ content: 'brand_name', colour: 'ink' })
    expect(kit.pages.reel_end!.background.colours).toEqual(['ground'])
    expect(JSON.stringify(kit)).not.toMatch(/ramp|SENRA|FOUNDERS/i)
  })
  it('a photo page keeps its box and black and white; subtitles keep their spot, off the title', () => {
    expect(kit.pages.reel_photo!.media).toMatchObject({ box: { x: 0.098, y: 0.205 }, treatment: 'black_and_white' })
    expect(kit.subtitles).toMatchObject({ position: { x: 0.26, y: 0.507, width: 0.48, height: 0.029 }, box: 'none', wordsPerCue: 5 })
    expect(kit.pages.reel!.texts).toEqual([])
  })
  it('never invents a title the example did not have', () => {
    const plain = kitFromTemplateRead({ ...read, screens: read.screens.filter((s) => s.kind !== 'title'), pace: { ...read.pace, titleSeconds: 0, opening: [] } })
    expect(plain.pages.reel_title).toBeUndefined()
    expect(plain.sequence?.titleSeconds).toBe(0)
  })
  it('sizes words to fill the measured box', () => {
    expect(sizeForBox({ x: 0, y: 0, width: 0.662, height: 0.168 }, 'GREAT FOUNDERS\nNEVER SELL OUT', 'condensed_sans')).toEqual({ sizePx: 154, lines: 2 })
    expect(sizeForBox({ x: 0, y: 0, width: 0.5, height: 0.03 }, 'one short line', 'sans').lines).toBe(1)
  })
})

describe('ENG-1879 — a split screen keeps its clip where the example played it', () => {
  // Prod, 4 Nov: Khaleej Times (instagram.com/p/DfR6YfplT6v), round 2d30b266, as the reader returned it.
  const splitScreen = {
    ...read,
    shots: [{ start: 0, end: 56.6, screen: 's1' }],
    screens: [{
      id: 's1', kind: 'video', summary: 'A persistent split-screen template with a static photo and headline in the top 44% and the main video clip in the bottom 56%.',
      background: { kind: 'solid', colour: '#383435' },
      media: [
        { role: 'photo', box: { x: 0, y: 0, w: 1, h: 0.444 }, fit: 'fill', followsSubject: false, treatment: 'darkened' },
        { role: 'video', box: { x: 0, y: 0.443, w: 1, h: 0.557 }, fit: 'fill', followsSubject: true, treatment: 'colour' },
      ],
      text: [
        text('logo', { x: 0.04, y: 0.075, w: 0.141, h: 0.046 }, { seen: 'KT' }),
        text('headline', { x: 0.065, y: 0.308, w: 0.829, h: 0.105 }, { font: 'serif', weight: 'bold', align: 'left', seen: "British adventurer Karl Bushby arrives back at mother's home after 28-year overseas journey" }),
      ],
      shots: [0],
    }],
  } as ReelTemplateRead

  it('plays the clip in the bottom 56% (the video, not the photo listed first), with the headline above it', () => {
    const reel = kitFromTemplateRead(splitScreen).pages.reel!
    expect(reel.media?.box).toEqual({ x: 0, y: 0.443, width: 1, height: 0.557 })
    const headline = reel.texts.find((t) => t.content === 'headline')!
    // The headline sits wholly above the clip: never on it, nor on the clip's own name banner.
    expect(headline.box.y + headline.box.height).toBeLessThanOrEqual(reel.media!.box.y)
    // No band of the frame is left empty: header above, clip to the bottom edge.
    expect(reel.media!.box.y + reel.media!.box.height).toBeCloseTo(1)
  })

  it('ENG-2018 — the photo above the clip becomes the story photo spot, never a plain block', () => {
    const reel = kitFromTemplateRead(splitScreen).pages.reel!
    expect(reel.still).toEqual({ box: { x: 0, y: 0, width: 1, height: 0.444 }, radiusPx: 0 })
  })

  it('ENG-2018 — a photo laid over the footage is not a photo spot', () => {
    const overlay = { ...splitScreen.screens[0], media: [splitScreen.screens[0].media[1], { ...splitScreen.screens[0].media[0], box: { x: 0.1, y: 0.5, w: 0.4, h: 0.3 } }] }
    expect(kitFromTemplateRead({ ...splitScreen, screens: [overlay] }).pages.reel!.still).toBeUndefined()
  })

  it('a photo page still takes its photo when the reader also listed a video box', () => {
    const photoScreen = { ...splitScreen.screens[0], id: 's2', kind: 'photo' as const, media: [...splitScreen.screens[0].media].reverse() }
    const kit = kitFromTemplateRead({ ...splitScreen, shots: [...splitScreen.shots, { start: 56.6, end: 60, screen: 's2' }], screens: [...splitScreen.screens, { ...photoScreen, shots: [1] }] })
    expect(kit.pages.reel_photo?.media?.box).toEqual({ x: 0, y: 0, width: 1, height: 0.444 })
  })
})

describe('older styles are untouched', () => {
  it('every ready-made look parses with no template parts added', () => {
    for (const id of VIDEO_PRESET_IDS) {
      const kit = videoKitSchema.parse(videoPreset(id))
      expect(kit.sequence).toBeUndefined()
      expect(kit.subtitles.position).toBeUndefined()
      expect(Object.keys(kit.pages).filter((k) => k.startsWith('reel_') && k !== 'reel_wide')).toEqual([])
      expect(planReelSections(kit, 20, { hasSpeaker: true })).toEqual([{ page: 'reel', from: 0, to: 20 }])
    }
  })
  it('a carousel kit refuses template screens', () => {
    const carousel = videoPreset('cream_editorial')
    expect(videoKitSchema.safeParse({ ...carousel, pages: { ...carousel.pages, reel_end: carousel.pages.inside } }).success).toBe(false)
  })
  it('black and white is a filter step only when asked', () => {
    const s = { crop: { x: 0, y: 0, width: 100, height: 100 } }
    expect(segmentVideoFilter(s, 0, { width: 50, height: 50 }).join(';')).not.toContain('hue=s=0')
    expect(segmentVideoFilter({ ...s, mono: true }, 0, { width: 50, height: 50 }).join(';')).toContain('hue=s=0')
  })
})

describe('the sequence', () => {
  const kit = kitFromTemplateRead({
    ...read,
    screens: [...read.screens, { ...read.screens[0], id: 's5', kind: 'name_card', text: [text('name_label', { x: 0.1, y: 0.4, w: 0.8, h: 0.1 })], shots: [1] }],
    pace: { ...read.pace, opening: [{ kind: 'title', seconds: 4.03 }, { kind: 'name_card', seconds: 3 }] },
  } as ReelTemplateRead)

  it('title, name card (only when the speaker is known), main, end card', () => {
    expect(planReelSections(kit, 60, { hasSpeaker: true }).map((s) => [s.page, s.from, s.to])).toEqual([
      ['reel_title', 0, 4.03], ['reel_name_card', 4.03, 7.03], ['reel', 7.03, 60], ['reel_end', 60, 62.75],
    ])
    expect(planReelSections(kit, 60, { hasSpeaker: false }).map((s) => s.page)).toEqual(['reel_title', 'reel', 'reel_end'])
  })
  it('openers never eat a short clip: the name card goes first, then the title', () => {
    expect(planReelSections(kit, 12, { hasSpeaker: true }).map((s) => s.page)).toEqual(['reel_title', 'reel', 'reel_end'])
    expect(planReelSections(kit, 5, { hasSpeaker: true }).map((s) => s.page)).toEqual(['reel', 'reel_end'])
  })
  it('photos after the footage get the photo page', () => {
    const sections = planReelSections(kit, 16, { hasSpeaker: false })
    expect(splitAtPhotos(sections, [{ from: 10, to: 13 }, { from: 13, to: 16 }], true).map((s) => [s.page, s.from, s.to])).toEqual([
      ['reel_title', 0, 4.03], ['reel', 4.03, 10], ['reel_photo', 10, 16], ['reel_end', 16, 18.75],
    ])
    expect(splitAtPhotos(sections, [{ from: 10, to: 16 }], false)).toEqual(sections)
  })
  it('a section edge near a clip edge snaps onto it, and slivers fold into a neighbour (review)', () => {
    // A 3 s title over clips of 3.05 s and 9 s: the main page would start with a 0.05 s slice.
    expect(fitSectionsToClips([{ page: 'reel_title', from: 0, to: 3 }, { page: 'reel', from: 3, to: 12.05 }, { page: 'reel_end', from: 12.05, to: 14.8 }], [0, 3.05, 12.05]))
      .toEqual([{ page: 'reel_title', from: 0, to: 3.05 }, { page: 'reel', from: 3.05, to: 12.05 }, { page: 'reel_end', from: 12.05, to: 14.8 }])
    // 3.1 s of video then a photo, with a 3 s title: the 0.1 s main sliver joins the title.
    expect(fitSectionsToClips([{ page: 'reel_title', from: 0, to: 3 }, { page: 'reel', from: 3, to: 3.1 }, { page: 'reel_photo', from: 3.1, to: 6.1 }], [0, 3.1, 6.1]).map((s) => [s.page, s.from, s.to]))
      .toEqual([['reel_title', 0, 3.1], ['reel_photo', 3.1, 6.1]])
  })
  it('each clip of a section gets its own words, timed from its own start (review)', () => {
    const clip = (start: number, end: number) => ({ path: 'x', startSeconds: start, endSeconds: end, clean: { x: 0, y: 0, width: 10, height: 10 }, focus: { x: 5, y: 5 }, hasAudio: true }) as KitVideoClip
    const forClip = sectionWordsFor([{ text: 'a', start: 0.5, end: 1 }, { text: 'b', start: 2.5, end: 3 }], [clip(10, 12), clip(0, 3)])
    expect(forClip(clip(10, 12), 0)).toEqual([{ text: 'a', start: 0.5, end: 1 }])
    expect(forClip(clip(0, 3), 1)).toEqual([{ text: 'b', start: 0.5, end: 1 }])
  })
  it('the sound is made once for the whole reel: no dip at the joins, silence under the end card (review)', () => {
    const args = buildSequenceSoundArgs([
      { path: 'a.mp4', startSeconds: 2, endSeconds: 8, clean: { x: 0, y: 0, width: 1, height: 1 }, focus: { x: 0, y: 0 }, hasAudio: true },
      { path: 'p.mp4', startSeconds: 0, endSeconds: 3, clean: { x: 0, y: 0, width: 1, height: 1 }, focus: { x: 0, y: 0 }, hasAudio: false },
    ], 9, 11.75, 'out.wav').join(' ')
    expect(args.match(/afade/g)).toHaveLength(1)
    expect(args).toContain('afade=t=out:st=8.750:d=0.25,apad=whole_dur=11.750,atrim=duration=11.750')
    expect(args).toContain('anullsrc')
  })
  it('slices clips and words on the joined timeline', () => {
    const clip = (path: string, start: number, end: number) => ({ path, startSeconds: start, endSeconds: end, clean: { x: 0, y: 0, width: 10, height: 10 }, focus: { x: 5, y: 5 }, hasAudio: true }) as KitVideoClip
    expect(clipsBetween([clip('a', 10, 15), clip('b', 0, 5)], 3, 7).map((c) => [c.path, c.startSeconds, c.endSeconds])).toEqual([['a', 13, 15], ['b', 0, 2]])
    expect(wordsBetween([{ text: 'one', start: 2.5, end: 3.2 }, { text: 'two', start: 3.4, end: 4 }, { text: 'three', start: 8, end: 9 }], 3, 7)).toEqual([
      { text: 'one', start: 0, end: 0.2 }, { text: 'two', start: 0.4, end: 1 },
    ])
  })
})

const ffmpeg = ffmpegBinaryPath()
describe.skipIf(!ffmpeg)('drawing a template reel', () => {
  it('title over the footage, the main page, a photo page and the end card, joined into one reel', async () => {
    ensureVideoKitFonts()
    const dir = await mkdtemp(join(tmpdir(), 'reel-template-render-'))
    try {
      const clipPath = join(dir, 'clip.mp4')
      await promisify(execFile)(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'testsrc=s=360x640:d=10:r=30', '-f', 'lavfi', '-i', 'sine=d=10', '-pix_fmt', 'yuv420p', '-shortest', clipPath])
      const photo = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#3366cc' } }).jpeg().toBuffer()
      const kit: VideoKit = kitFromTemplateRead(read)
      const outPath = join(dir, 'out.mp4')
      const result = await renderKitReelSequence({
        kit, format: 'reel', colours: { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' },
        text: { headline: 'Floods close the north road', brandName: 'Torchlight' }, logo: null, still: null,
        clips: [{ path: clipPath, startSeconds: 0, endSeconds: 10, clean: { x: 0, y: 0, width: 360, height: 640 }, focus: { x: 180, y: 260 }, hasAudio: true }],
        clipShape: { width: 360, height: 640 },
        words: [{ text: 'hello', start: 5, end: 5.5 }, { text: 'there', start: 5.6, end: 6 }],
        subtitleColours: { groundHex: '#f4efe6', accentHex: '#c8462b', inkHex: '#1f1d1a' },
        photos: [{ image: photo, seconds: 2 }],
        outPath, workDir: dir, timeoutMs: () => 120_000,
      })
      expect(result.sections.map((s) => s.page)).toEqual(['reel_title', 'reel', 'reel_photo', 'reel_end'])
      const probe = await probeMedia(outPath)
      expect(probe).toMatchObject({ width: 1080, height: 1920, hasAudio: true })
      expect(probe.durationSeconds!).toBeGreaterThan(14.5)
      expect(probe.durationSeconds!).toBeLessThan(15.1)

      // A title on a plain card (no footage box) is held still while the sound carries on (review).
      const plain: VideoKit = { ...kit, sequence: { ...kit.sequence!, titleSeconds: 3 }, pages: { ...kit.pages, reel_title: { ...kit.pages.reel_title!, media: undefined, background: { kind: 'solid', colours: ['ground'] } } } }
      const plainOut = join(dir, 'plain.mp4')
      const again = await renderKitReelSequence({
        kit: plain, format: 'reel', colours: { accent: '#c8462b', ground: '#f4efe6', ink: '#1f1d1a' },
        text: { headline: 'Floods close the north road', brandName: 'Torchlight' }, logo: null, still: null,
        clips: [{ path: clipPath, startSeconds: 0, endSeconds: 10, clean: { x: 0, y: 0, width: 360, height: 640 }, focus: { x: 180, y: 260 }, hasAudio: true }],
        clipShape: { width: 360, height: 640 }, words: null,
        subtitleColours: { groundHex: '#f4efe6', accentHex: '#c8462b', inkHex: '#1f1d1a' },
        outPath: plainOut, workDir: join(dir, 'plain'), timeoutMs: () => 120_000,
      })
      expect(again.sections.map((s) => s.page)).toEqual(['reel_title', 'reel', 'reel_end'])
      expect((await probeMedia(plainOut)).durationSeconds!).toBeGreaterThan(12.5)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 120_000)
})
