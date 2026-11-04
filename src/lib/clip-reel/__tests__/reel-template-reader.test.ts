// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

import type { OpenRouterCompletion } from '@/lib/ai/openrouter'
import { ffmpegBinaryPath } from '../compose-seventy-thirty'
import { reelTemplateReadSchema, type ReelScreen } from '../reel-template-read-contract'
import {
  boxFrom2d,
  clampBox,
  mergeMeasured,
  normaliseRead,
  paceOf,
  readReelTemplate,
  shotsFromCuts,
  subtitlesOnBox,
  type Gray,
} from '../reel-template-reader'

const completion = (content: unknown): OpenRouterCompletion => ({ content: JSON.stringify(content), finishReason: 'stop', model: 'test', usage: null } as OpenRouterCompletion)

describe('shots', () => {
  it('drops cuts at the edges, merges slivers into the shot before, and ignores repeats', () => {
    expect(shotsFromCuts(10, [0.1, 3, 3, 3.1, 7, 9.9])).toEqual([
      { start: 0, end: 3.1 },
      { start: 3.1, end: 7 },
      { start: 7, end: 10 },
    ])
  })
  it('a reel with no cuts is one shot', () => {
    expect(shotsFromCuts(8.5, [])).toEqual([{ start: 0, end: 8.5 }])
  })
})

describe('boxes', () => {
  it('clamps into the frame and drops a box with nothing left', () => {
    expect(clampBox({ x: -0.1, y: 0.9, w: 0.5, h: 0.3 })).toEqual({ x: 0, y: 0.9, w: 0.5, h: 0.1 })
    expect(clampBox({ x: 1.2, y: 0.2, w: 0.3, h: 0.3 })).toBeNull()
  })
  it('turns box_2d [ymin, xmin, ymax, xmax] on 0–1000 into a fraction box, even when flipped', () => {
    expect(boxFrom2d([126, 725, 170, 929])).toEqual({ x: 0.725, y: 0.126, w: 0.204, h: 0.044 })
    expect(boxFrom2d([170, 929, 126, 725])).toEqual({ x: 0.725, y: 0.126, w: 0.204, h: 0.044 })
  })
})

const rawRead = {
  screens: [
    { id: 'a', kind: 'title', summary: 'Big title over the speaker', background: { kind: 'footage', colour: null },
      media: [{ role: 'video', box: { x: 0, y: 0, w: 1, h: 1 }, fit: 'fill', followsSubject: true, treatment: 'colour' }],
      text: [{ role: 'headline', box: { x: 0.16, y: 0.44, w: 0.68, h: 0.15 }, align: 'center', case: 'upper', weight: 'black', font: 'condensed_sans', colour: '#FFFFFF', seen: 'GREAT FOUNDERS' },
        { role: 'sponsor', box: { x: 0.65, y: 0.1, w: 0.27, h: 0.05 }, colour: 'white', seen: 'PRESENTED BY ramp' }],
    },
    { id: 'b', kind: 'video', background: { kind: 'footage' }, media: [], text: [{ role: 'subtitle', box: { x: 0.12, y: 0.48, w: 0.76, h: 0.04 } }] },
    { id: 'c', kind: 'carousel' },
    { id: 'd', kind: 'end_card', background: { kind: 'solid', colour: '#ffffff' }, text: [{ role: 'mystery', box: { x: 0.2, y: 0.2, w: 0.6, h: 0.2 } }] },
  ],
  // The title fades out at 2.5 s inside the first camera shot (0–9 s); 'x' is not a screen.
  segments: [{ screen: 'a', start: 0, end: 2.5 }, { screen: 'b', start: 2.5, end: 20.2 }, { screen: 'x', start: 5, end: 6 }, { screen: 'd', start: 20.2, end: 23 }],
  order: 'Title, then the speaker, then the end card.',
  subtitles: { box: { x: 0.12, y: 0.48, w: 0.76, h: 0.04 }, lines: 1, case: 'as_written', colour: '#ffffff', highlight: null, font: 'sans' },
  cutsOn: 'sentence',
  wideFit: { fit: 'crop_follow_subject', note: 'cropped to the speaker' },
  leftOut: ['The Ramp and Deel sponsor logos'],
}

const cameraShots = [{ start: 0, end: 9 }, { start: 9, end: 15 }, { start: 15, end: 20 }, { start: 20, end: 23 }]

describe('the first read, normalised', () => {
  const read = normaliseRead(rawRead, cameraShots, 23)

  it('cuts where the title fades out as well as at camera cuts, and snaps a change near a cut onto it', () => {
    expect(read.pieces).toEqual([{ start: 0, end: 2.5 }, { start: 2.5, end: 9 }, { start: 9, end: 15 }, { start: 15, end: 20 }, { start: 20, end: 23 }])
  })
  it('keeps screens that show somewhere, renumbers them, and gives every piece exactly one screen', () => {
    expect(read.screens.map((s) => [s.id, s.kind, s.shots])).toEqual([
      ['s1', 'title', [0]],
      ['s2', 'video', [1, 2, 3]],
      ['s3', 'end_card', [4]],
    ])
  })
  it('a piece no segment covers takes the screen before it; with no segments at all, everything is the first screen', () => {
    const gappy = normaliseRead({ ...rawRead, segments: [{ screen: 'a', start: 0, end: 2.5 }, { screen: 'd', start: 20, end: 23 }] }, cameraShots, 23)
    expect(gappy.screens.map((s) => [s.kind, s.shots])).toEqual([['title', [0, 1, 2, 3]], ['end_card', [4]]])
    const none = normaliseRead({ ...rawRead, segments: undefined }, cameraShots, 23)
    expect(none.screens.map((s) => [s.kind, s.shots])).toEqual([['title', [0, 1, 2, 3]]])
  })
  it('turns unknown words into safe defaults and bad colours into null', () => {
    const [title, , end] = read.screens
    expect(title.text[1]).toMatchObject({ role: 'sponsor', colour: null, align: 'center', measured: false })
    expect(title.text[0].colour).toBe('#ffffff')
    expect(end.text[0].role).toBe('other')
  })
  it('odd nice-to-have fields are dropped, not fatal; number ids and clock times are read', () => {
    const odd = normaliseRead({
      screens: [{ id: 1, kind: 'video' }, { id: 2, kind: 'end_card' }],
      segments: [{ screen: 1, start: '0:00', end: '0:20' }, { screen: 2, start: '0:20', end: 23 }],
      subtitles: { lines: '2 lines' }, wideFit: 'crop_centre', leftOut: [{ what: 'logo' }, 'Sponsor logo'], order: null, cutsOn: null,
    }, cameraShots, 23)
    expect(odd.screens.map((s) => [s.kind, s.shots])).toEqual([['video', [0, 1, 2]], ['end_card', [3]]])
    expect(odd.subtitles).toBeNull()
    expect(odd.wideFit.fit).toBe('unknown')
    expect(odd.leftOut).toEqual(['Sponsor logo'])
    expect(odd.coverage).toBe(1)
  })
  it('says how much of the reel the timed screens cover, counting overlaps once', () => {
    expect(normaliseRead(rawRead, cameraShots, 23).coverage).toBe(1)
    expect(normaliseRead({ ...rawRead, segments: [] }, cameraShots, 23).coverage).toBe(0)
    expect(normaliseRead({ ...rawRead, segments: [{ screen: 'a', start: 0, end: 10 }, { screen: 'b', start: 5, end: 11.5 }] }, cameraShots, 23).coverage).toBe(0.5)
  })
  it('never trusts the model on whether subtitles sit on a box', () => {
    expect(read.subtitles?.onBox).toBe(false)
    expect(read.wideFit.fit).toBe('crop_follow_subject')
    expect(read.leftOut).toEqual(['The Ramp and Deel sponsor logos'])
  })
})

describe('measured boxes', () => {
  const screens = normaliseRead(rawRead, cameraShots, 23).screens

  it('replace the first read by screen and role, in order, and mark the text measured', () => {
    const merged = mergeMeasured(screens, { frames: { s1: [{ role: 'video', box_2d: [0, 0, 1000, 1000] }, { role: 'headline', box_2d: [485, 171, 653, 833] }] } })
    expect(merged[0].text[0]).toMatchObject({ role: 'headline', measured: true, box: { x: 0.171, y: 0.485, w: 0.662, h: 0.168 } })
    expect(merged[0].text[1].measured).toBe(false)
    expect(merged[1]).toEqual(screens[1])
  })
  it('a broken answer leaves the first read alone', () => {
    expect(mergeMeasured(screens, { frames: 'nope' })).toEqual(screens)
  })
})

describe('pace', () => {
  it('the average shot comes from camera cuts; the title and end card times from the pieces', () => {
    const { screens, pieces } = normaliseRead(rawRead, cameraShots, 23)
    expect(paceOf(cameraShots, pieces, screens as ReelScreen[], 'sentence')).toEqual({
      averageShotSeconds: 5.75, titleSeconds: 2.5, endCardSeconds: 3, opening: [{ kind: 'title', seconds: 2.5 }], cutsOn: 'sentence',
    })
  })
  it('an opening can start with a hook before the title, then a name card (DcYZ)', () => {
    const pieces = [{ start: 0, end: 1.6 }, { start: 1.6, end: 3.7 }, { start: 3.7, end: 5.7 }, { start: 5.7, end: 10 }, { start: 10, end: 12 }]
    const screen = (id: string, kind: ReelScreen['kind'], shots: number[]) => ({ id, kind, shots } as ReelScreen)
    const screens = [screen('s1', 'video', [0, 3]), screen('s2', 'title', [1]), screen('s3', 'name_card', [2]), screen('s4', 'end_card', [4])]
    expect(paceOf(pieces, pieces, screens, '').opening).toEqual([{ kind: 'video', seconds: 1.6 }, { kind: 'title', seconds: 2.1 }, { kind: 'name_card', seconds: 2 }])
    expect(paceOf(pieces, pieces, [screen('s1', 'video', [0, 1, 2, 3, 4])], '').opening).toEqual([])
  })
})

describe('subtitles on a box (pixels, not the model)', () => {
  const W = 90
  const H = 160
  const frame = (around: (x: number, y: number) => number): Gray => {
    const data = Buffer.alloc(W * H)
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) data[y * W + x] = around(x, y)
    return { data, width: W, height: H }
  }
  const box = { x: 0.15, y: 0.48, w: 0.7, h: 0.04 }
  const noisy = (seed: number) => (x: number, y: number) => (x * 37 + y * 91 + seed * 13) % 255
  const onDark = (x: number, y: number) => (y >= 70 && y <= 90 ? 30 : (x * 37 + y * 91) % 255)

  it('bare words over changing footage are not on a box', () => {
    expect(subtitlesOnBox([frame(noisy(1)), frame(noisy(2))], box)).toBe(false)
  })
  it('the same flat tone above and below the words on every frame is a box', () => {
    expect(subtitlesOnBox([frame(onDark), frame(onDark)], box)).toBe(true)
  })
  it('one frame is never enough: a plain wall would pass', () => {
    expect(subtitlesOnBox([frame(onDark)], box)).toBe(false)
  })
})

const ffmpeg = ffmpegBinaryPath()
describe.skipIf(!ffmpeg)('reading a real video file', () => {
  it('cuts shots, reads screens, measures them and checks the solid page colour', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reel-reader-test-'))
    try {
      const video = join(dir, 'reel.mp4')
      // Three flat shots: red 2 s, blue 3 s, white 2 s (the end card).
      await promisify(execFile)(ffmpeg!, [
        '-y', '-f', 'lavfi', '-i', 'color=c=red:s=180x320:d=2:r=10', '-f', 'lavfi', '-i', 'color=c=blue:s=180x320:d=3:r=10', '-f', 'lavfi', '-i', 'color=c=white:s=180x320:d=2:r=10',
        '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0', '-pix_fmt', 'yuv420p', video,
      ])
      const seenShots: string[] = []
      const calls: string[] = []
      const result = await readReelTemplate(video, {
        callVideo: (async (_s: string, _v: unknown, prompt: string) => {
          seenShots.push(prompt.split('\n')[0])
          return completion({
            screens: [
              { id: 's1', kind: 'title', media: [{ role: 'video', box: { x: 0, y: 0, w: 1, h: 1 } }], text: [{ role: 'headline', box: { x: 0.1, y: 0.4, w: 0.8, h: 0.1 } }] },
              { id: 's2', kind: 'video', media: [{ role: 'video', box: { x: 0, y: 0, w: 1, h: 1 } }], text: [] },
              { id: 's3', kind: 'end_card', background: { kind: 'solid', colour: '#000000' }, text: [{ role: 'end_title', box: { x: 0.2, y: 0.2, w: 0.6, h: 0.2 } }] },
            ],
            segments: [{ screen: 's1', start: 0, end: 2 }, { screen: 's2', start: 2, end: 5 }, { screen: 's3', start: 5, end: 7 }],
            order: 'Title, video, end card.',
            subtitles: null,
            wideFit: { fit: 'crop_centre' },
          })
        }) as never,
        callVision: (async (_s: string, images: Array<{ label?: string }>) => {
          calls.push(images.map((i) => i.label).join(' '))
          return completion({ frames: { s1: [{ role: 'headline', box_2d: [450, 100, 550, 900] }] } })
        }) as never,
      })
      if (!result.ok) throw new Error(result.error)
      const read = reelTemplateReadSchema.parse(result.read)
      expect(read.shots.map((s) => s.screen)).toEqual(['s1', 's2', 's3'])
      expect(seenShots[0]).toContain('0-2, 2-5, 5-7')
      expect(calls[0]).toBe('Frame s1 (title): Frame s2 (video): Frame s3 (end_card):')
      expect(read.screens[0].text[0]).toMatchObject({ measured: true, box: { x: 0.1, y: 0.45, w: 0.8, h: 0.1 } })
      expect(read.screens[2].background.colour).toBe('#ffffff')
      expect(read.pace).toMatchObject({ titleSeconds: 2, endCardSeconds: 2, opening: [{ kind: 'title', seconds: 2 }] })
      const tiny = join(dir, 'tiny.mp4')
      await promisify(execFile)(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=180x320:d=0.5:r=10', '-pix_fmt', 'yuv420p', tiny])
      expect(await readReelTemplate(tiny, {})).toEqual({ ok: false, error: 'is too short to learn a design from' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('a model that cannot be reached is "try again", not a broken example', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reel-reader-test-'))
    try {
      const video = join(dir, 'reel.mp4')
      await promisify(execFile)(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=180x320:d=2:r=10', '-pix_fmt', 'yuv420p', video])
      const result = await readReelTemplate(video, { callVideo: (async () => { throw new Error('503') }) as never })
      expect(result).toEqual({ ok: false, error: 'could not be read just now', busy: true })
      const garbled = await readReelTemplate(video, { callVideo: (async () => completion('not json at all')) as never })
      expect(garbled).toEqual({ ok: false, error: 'could not be read' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('a cut-short answer is never used, an untimed one is refused, and a failed call reports an unknown cost', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'reel-reader-test-'))
    try {
      const video = join(dir, 'reel.mp4')
      await promisify(execFile)(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=180x320:d=3:r=10', '-pix_fmt', 'yuv420p', video])
      const good = { screens: [{ id: 's1', kind: 'video' }], segments: [{ screen: 's1', start: 0, end: 3 }] }
      const recorded: OpenRouterCompletion[] = []
      const cut = await readReelTemplate(video, { callVideo: (async () => ({ ...completion(good), finishReason: 'length' })) as never }, (c) => { recorded.push(c) })
      expect(cut).toEqual({ ok: false, error: 'could not be read just now', busy: true })
      expect(recorded).toHaveLength(1)
      const untimed = await readReelTemplate(video, { callVideo: (async () => completion({ ...good, segments: [] })) as never })
      expect(untimed).toEqual({ ok: false, error: 'could not be read' })
      const unknown: string[] = []
      await readReelTemplate(video, { callVideo: (async () => { throw new Error('timeout') }) as never }, undefined, (op) => { unknown.push(op) })
      expect(unknown).toEqual(['reel_template_read'])
      const halfMeasured = await readReelTemplate(video, {
        callVideo: (async () => completion({ screens: [{ id: 's1', kind: 'video', text: [{ role: 'headline', box: { x: 0.1, y: 0.1, w: 0.5, h: 0.1 } }] }], segments: good.segments })) as never,
        callVision: (async () => ({ ...completion({ frames: { s1: [{ role: 'headline', box_2d: [500, 0, 600, 1000] }] } }), finishReason: 'length' })) as never,
      })
      if (!halfMeasured.ok) throw new Error(halfMeasured.error)
      expect(halfMeasured.read.screens[0].text[0]).toMatchObject({ measured: false, box: { x: 0.1, y: 0.1 } })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
