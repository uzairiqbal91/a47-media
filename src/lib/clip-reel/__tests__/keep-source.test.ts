// @vitest-environment node
/**
 * ENG-1230 — a clip too large for the video bucket (50 MB) is kept as a smaller copy: cut to its
 * window plus a margin, re-encoded to fit, and every stored time moved onto the copy's timeline.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { extractClipFrame, ffmpegBinaryPath, probeMedia } from '../compose-seventy-thirty'
import { KEPT_CUT_MARGIN_SECONDS, SHRINK_MIN_MS, planKeptCopy, shrinkLimitMs, rebaseOntoCut, shrinkForKeeping, shrinkNeedsMs, smallerCopyFrame, smallerCopySize } from '../keep-source'

const MB = 1024 * 1024

describe('planKeptCopy', () => {
  it('the Nafees clip (285 s, 60 MB): its window plus 30 s either side, at a bitrate that fits and never above the source', () => {
    const plan = planKeptCopy({ bytes: 62_893_481, durationSeconds: 285.47 }, { startSeconds: 200, endSeconds: 230 })!
    expect(plan.fromSeconds).toBe(200 - KEPT_CUT_MARGIN_SECONDS)
    expect(plan.seconds).toBe(90)
    // The source carried ~1,762 kb/s: a copy never asks for more.
    expect(plan.videoKbps).toBeLessThanOrEqual(1762)
    // Video + 128 kb/s audio over 90 s stays well under 45 MB.
    expect(((plan.videoKbps + 128) * 1000 * plan.seconds) / 8).toBeLessThan(45 * MB)
  })

  it('the margin stays inside the clip at both ends', () => {
    expect(planKeptCopy({ bytes: 60 * MB, durationSeconds: 100 }, { startSeconds: 10, endSeconds: 80 })).toMatchObject({ fromSeconds: 0, seconds: 100 })
  })

  it('no window (a cropped or joined file): the whole file, at a bitrate sized to fit', () => {
    const plan = planKeptCopy({ bytes: 120 * MB, durationSeconds: 300 }, null)!
    expect(plan).toMatchObject({ fromSeconds: 0, seconds: 300 })
    expect(((plan.videoKbps + 128) * 1000 * plan.seconds) / 8).toBeLessThan(45 * MB)
  })

  it('a span so long that no watchable picture would fit is not planned', () => {
    expect(planKeptCopy({ bytes: 500 * MB, durationSeconds: 3_000 }, null)).toBeNull()
  })
})

describe('shrinkLimitMs (ENG-1600)', () => {
  it('twice the estimate, never under 2 minutes, never over the room', () => {
    expect(shrinkLimitMs(119_069, 167_000)).toBe(167_000)
    expect(shrinkLimitMs(119_069, 400_000)).toBe(238_138)
    expect(shrinkLimitMs(27_000, 400_000)).toBe(120_000)
    expect(shrinkLimitMs(27_000, 60_000)).toBe(60_000)
  })
})

describe('shrinkNeedsMs', () => {
  it('ENG-1463 — a full-HD copy is costed at a server\'s pace (staging, 20 Oct: 85.7 s at 1920×1080 still running after 168 s), scaled by the frame', () => {
    expect(shrinkNeedsMs({ seconds: 85.73 }, 1920 * 1080)).toBe(214_325)
    expect(shrinkNeedsMs({ seconds: 90 }, 960 * 720)).toBe(75_000)
    expect(shrinkNeedsMs({ seconds: 2 }, 1920 * 1080)).toBe(SHRINK_MIN_MS)
  })

  it('a caller that does not know the frame keeps the old estimate (0.3 s a second, at least 20 s)', () => {
    expect(shrinkNeedsMs({ seconds: 90 })).toBe(27_000)
    expect(shrinkNeedsMs({ seconds: 90 }, null)).toBe(27_000)
    expect(shrinkNeedsMs({ seconds: 10 })).toBe(SHRINK_MIN_MS)
  })
})

describe('smallerCopyFrame', () => {
  it('ENG-1600 — the staging clip (85.4 s, 1920×1080) is copied at 720 px, costed under ffmpeg\'s 120 s; a small frame is not scaled', () => {
    const frame = smallerCopyFrame(1920, 1080)
    expect(frame).toEqual({ pixels: Math.round(1280 * 720 * 1.25), shortSide: 720 })
    // At full size it would be ~213 s: never started. At 720 px, ~119 s: it fits.
    expect(shrinkNeedsMs({ seconds: 85.43 }, 1920 * 1080)).toBeGreaterThan(120_000)
    expect(shrinkNeedsMs({ seconds: 85.43 }, frame.pixels)).toBeLessThan(120_000)
    expect(smallerCopyFrame(1080, 1920)).toMatchObject({ shortSide: 720 })
    expect(smallerCopyFrame(640, 360)).toEqual({ pixels: Math.round(640 * 360 * 1.25) })
  })

  it('ENG-1600 review — the size ffmpeg gives that copy, for a frame that could not be read', () => {
    expect(smallerCopySize(1920, 1080)).toEqual({ width: 1280, height: 720 })
    expect(smallerCopySize(1080, 1920)).toEqual({ width: 720, height: 1280 })
    expect(smallerCopySize(960, 720)).toEqual({ width: 960, height: 720 })
  })
})

describe('rebaseOntoCut', () => {
  it('ENG-1317 — moves the sentences and scene changes onto the copy, dropping what it left out', () => {
    const breaks = { from: 20, to: 100, sentences: [{ start: 25, end: 29 }, { start: 40, end: 48 }, { start: 95, end: 99 }], cuts: [22, 49.5, 98] }
    const { analysis } = rebaseOntoCut({ startSeconds: 40, endSeconds: 60 }, { breaks } as Record<string, unknown>, { fromSeconds: 10, seconds: 80, originalSeconds: 200 })
    expect((analysis as { breaks: unknown }).breaks).toEqual({ from: 10, to: 80, sentences: [{ start: 15, end: 19 }, { start: 30, end: 38 }], cuts: [12, 39.5] })
    const gone = rebaseOntoCut({ startSeconds: 0, endSeconds: 5 }, { breaks: { ...breaks, from: 150, to: 190 } } as Record<string, unknown>, { fromSeconds: 0, seconds: 100, originalSeconds: 200 })
    expect((gone.analysis as { breaks?: unknown }).breaks).toBeUndefined()
  })

  const cut = { fromSeconds: 170, seconds: 90, originalSeconds: 285 }

  it('moves the window, the watch\'s moments, sentence ends, clutter and a trim plan onto the copy, and records the cut', () => {
    const { window, analysis } = rebaseOntoCut(
      { startSeconds: 200, endSeconds: 230, reason: 'r' },
      {
        story_point: 's',
        main_action_seconds: 215,
        payoff_seconds: 228,
        outro_starts_seconds: 280,
        sentence_end_seconds: [120, 205.5, 229.5],
        clutter: [
          { kind: 'captions', top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null },
          { kind: 'graphic', top: 0, bottom: 0.1, from_seconds: 160, to_seconds: 180 },
          { kind: 'watermark', top: 0, bottom: 0.1, from_seconds: 10, to_seconds: 20 },
        ],
        clean_plan: { kind: 'trim', startSeconds: 202, note: 'n' },
      },
      cut,
    )
    expect(window).toEqual({ startSeconds: 30, endSeconds: 60, reason: 'r' })
    expect(analysis).toMatchObject({
      story_point: 's',
      main_action_seconds: 45,
      payoff_seconds: 58,
      // Outside the copy: no longer a moment of it.
      outro_starts_seconds: null,
      sentence_end_seconds: [35.5, 59.5],
      clutter: [
        { kind: 'captions', from_seconds: null, to_seconds: null },
        { kind: 'graphic', from_seconds: 0, to_seconds: 10 },
      ],
      clean_plan: { kind: 'trim', startSeconds: 32 },
      kept_cut: { from_seconds: 170, seconds: 90, original_seconds: 285 },
    })
    expect((analysis as { clutter: unknown[] }).clutter).toHaveLength(2)
  })

  it('a cover time and a reviewer\'s trim on the copy point at the same moment of the original', () => {
    const { window, analysis } = rebaseOntoCut({ startSeconds: 200, endSeconds: 230 }, { main_action_seconds: 215 }, cut)
    // The cover sits as far into the reel as before (15 s), and its frame is read from the kept file
    // at window start + 15 s — the original's 215 s.
    const intoReel = (analysis as { main_action_seconds: number }).main_action_seconds - window.startSeconds
    expect(intoReel).toBe(215 - 200)
    expect(window.startSeconds + intoReel + cut.fromSeconds).toBe(215)
    // A reviewer can still widen the trim by the margin on either side, inside the copy.
    expect(window.startSeconds).toBe(KEPT_CUT_MARGIN_SECONDS)
    expect(cut.seconds - window.endSeconds).toBe(KEPT_CUT_MARGIN_SECONDS)
  })

  it('no analysis: only the window moves', () => {
    expect(rebaseOntoCut({ startSeconds: 200, endSeconds: 230 }, null, cut)).toEqual({ window: { startSeconds: 30, endSeconds: 60 }, analysis: null })
  })
})

const execFileAsync = promisify(execFile)
const binary = ffmpegBinaryPath()
const describeIfFfmpeg = binary ? describe : describe.skip

describeIfFfmpeg('shrinkForKeeping — real ffmpeg', () => {
  let dir = ''
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'keep-source-'))
    // 20 s: red until 5 s, blue after — so the copy's first frame shows where its 0 really is.
    await execFileAsync(binary!, [
      '-hide_banner', '-nostdin', '-y',
      '-f', 'lavfi', '-i', 'color=c=red:s=160x120:r=25:d=20',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20',
      '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill:enable='gte(t,5)'",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', join(dir, 'src.mp4'),
    ], { timeout: 60_000 })
  }, 90_000)
  afterAll(async () => { if (dir) await rm(dir, { recursive: true, force: true }) })

  it('the copy starts exactly at the cut and runs its length, with its sound', async () => {
    const out = join(dir, 'kept.mp4')
    await shrinkForKeeping(join(dir, 'src.mp4'), out, { fromSeconds: 5, seconds: 8, videoKbps: 300 }, 60_000)
    const probed = await probeMedia(out)
    expect(probed.durationSeconds).toBeGreaterThan(7.8)
    expect(probed.durationSeconds).toBeLessThan(8.2)
    expect(probed.hasAudio).toBe(true)
    const frame = await extractClipFrame(out, join(dir, 'first.png'), 0.05)
    const { data } = await sharp(frame!).raw().toBuffer({ resolveWithObject: true })
    // Blue, not red: the copy's 0 is the original's 5 s.
    expect(data[2]).toBeGreaterThan(150)
    expect(data[0]).toBeLessThan(80)
  }, 60_000)

  it('ENG-1468 — a copy with a shorter side of 720 px keeps the frame\'s shape and the whole timeline', async () => {
    const wide = join(dir, 'wide.mp4')
    const tall = join(dir, 'tall.mp4')
    for (const [path, size] of [[wide, '1920x1080'], [tall, '1080x1920']] as const) {
      await execFileAsync(binary!, ['-hide_banner', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=c=green:s=${size}:r=25:d=3`, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', path], { timeout: 60_000 })
    }
    await shrinkForKeeping(wide, join(dir, 'wide-720.mp4'), { fromSeconds: 0, seconds: 3, videoKbps: 800, shortSide: 720 }, 60_000)
    await shrinkForKeeping(tall, join(dir, 'tall-720.mp4'), { fromSeconds: 0, seconds: 3, videoKbps: 800, shortSide: 720 }, 60_000)
    const w = await probeMedia(join(dir, 'wide-720.mp4'))
    const t = await probeMedia(join(dir, 'tall-720.mp4'))
    expect([w.width, w.height]).toEqual([1280, 720])
    expect([t.width, t.height]).toEqual([720, 1280])
    expect(w.durationSeconds).toBeGreaterThan(2.8)
    expect(w.hasAudio).toBe(true)
  }, 90_000)
})

describe('ENG-1294 — a clip\'s own subtitles move onto the cut copy too', () => {
  it('shifts their times, keeps whole-video ones, and drops ones the cut left out', () => {
    const { analysis } = rebaseOntoCut({ startSeconds: 40, endSeconds: 60 }, {
      subtitles: [
        { top: 0.8, bottom: 0.9, from_seconds: 35, to_seconds: 70 },
        { top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null },
        { top: 0.8, bottom: 0.9, from_seconds: 0, to_seconds: 5 },
      ],
    }, { fromSeconds: 30, seconds: 40, originalSeconds: 120 })
    expect((analysis as { subtitles: unknown[] }).subtitles).toEqual([
      { top: 0.8, bottom: 0.9, from_seconds: 5, to_seconds: 40 },
      { top: 0.8, bottom: 0.9, from_seconds: null, to_seconds: null },
    ])
  })
})

describe("ENG-1338 — a clip's own headline cards move onto the cut copy too", () => {
  it('shifts their times and drops ones the cut left out', () => {
    const { analysis } = rebaseOntoCut({ startSeconds: 40, endSeconds: 60 }, {
      ownText: [{ top: 0.33, bottom: 0.6, from_seconds: 32, to_seconds: 34 }, { top: 0.43, bottom: 0.47, from_seconds: null, to_seconds: null }, { top: 0.1, bottom: 0.2, from_seconds: 0, to_seconds: 5 }],
    }, { fromSeconds: 30, seconds: 40, originalSeconds: 120 })
    expect((analysis as { ownText: unknown[] }).ownText).toEqual([
      { top: 0.33, bottom: 0.6, from_seconds: 2, to_seconds: 4 },
      { top: 0.43, bottom: 0.47, from_seconds: null, to_seconds: null },
    ])
  })
})

describe('ENG-1322 — blurred marks move onto a cut copy\'s clock', () => {
  it('shifts each patch, and drops one the copy no longer holds', () => {
    const analysis = { clean_plan: { kind: 'blur', note: 'n', patches: [{ left: 0.6, top: 0.8, right: 0.9, bottom: 0.9, from_seconds: 40, to_seconds: 50 }, { left: 0, top: 0, right: 0.2, bottom: 0.1, from_seconds: 5, to_seconds: 8 }, { left: 0, top: 0, right: 0.2, bottom: 0.1, from_seconds: null, to_seconds: null }] } }
    const { analysis: moved } = rebaseOntoCut({ startSeconds: 35, endSeconds: 60 }, analysis, { fromSeconds: 30, seconds: 40 } as never)
    expect((moved as typeof analysis).clean_plan.patches).toEqual([
      { left: 0.6, top: 0.8, right: 0.9, bottom: 0.9, from_seconds: 10, to_seconds: 20 },
      { left: 0, top: 0, right: 0.2, bottom: 0.1, from_seconds: null, to_seconds: null },
    ])
  })
})
