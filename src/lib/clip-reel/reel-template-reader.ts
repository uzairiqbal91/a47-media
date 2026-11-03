/**
 * ENG-1851 — read ONE example reel into a multi-screen template read (`ReelTemplateRead`).
 *
 * Four steps, measured on Andre's Aurum reels in the ENG-1850 probe:
 *  1. Shots are cut here with ffmpeg's scene score. Free, and the pace comes from them: the video
 *     model samples about one frame a second and cannot time fast cuts.
 *  2. One video-model call names the KINDS of screen (title, video, two-up, photo, end card) and
 *     WHEN each is on screen, in seconds. Times, not shot numbers: a title can fade into a name card
 *     over one unbroken camera shot (Db9E, ENG-1851), and shot numbers alone filed it under the
 *     speaker. The reel is then cut at camera cuts AND screen changes. It got the screens and their
 *     order right, but placed things 5–10% off, so its boxes are only a fallback.
 *  3. One vision call measures each screen on a sharp still (box_2d on a 0–1000 grid). Tight.
 *  4. Pixel checks settle what the models guessed wrong: whether subtitles sit on a box (the model
 *     said "pill" twice; they did not) and a solid page's colour.
 *
 * Never throws for a bad example: the result names the reason in plain words. Every completion is
 * handed to `onCompletion` for the cost ledger; a call that failed after it may have been billed is
 * reported to `onUnknownCost`, never treated as free. An answer the model did not finish
 * (`finish_reason` other than `stop`) is never used.
 *
 * Time: usually about a minute; at worst about 15 (the video call is tried twice). Run it in a durable step,
 * never in a request a person is waiting on.
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { z } from 'zod'

import {
  GEMINI_VIDEO_MODEL,
  OPENROUTER_PROVIDER_GOOGLE_VERTEX,
  callOpenRouterVideoDetailed,
  callOpenRouterVisionDetailed,
  parseAIResponse,
  type OpenRouterCompletion,
} from '@/lib/ai/openrouter'
import { acquireSocialVideo, classifyReelSourceUrl } from '@/lib/ingest/social-post-media'

import { ffmpegBinaryPath } from './compose-seventy-thirty'
import type { CostSink } from './fetch-instagram-clip'
import {
  REEL_SCREEN_KINDS,
  REEL_TEXT_ROLES,
  REEL_WIDE_FITS,
  reelTemplateReadSchema,
  type ReelBox,
  type ReelScreen,
  type ReelTemplateRead,
} from './reel-template-read-contract'

const execFileAsync = promisify(execFile)

/** Both model calls, in the cost ledger. */
export const REEL_TEMPLATE_READ_OPERATION = 'reel_template_read' as const
/** Longer examples are read for their first three minutes: a template repeats long before that. */
export const READ_MAX_SECONDS = 180
const SOURCE_MAX_BYTES = 60 * 1024 * 1024
const SCENE_THRESHOLD = 0.3
const MIN_SHOT_SECONDS = 0.25
/** Shorter than this is not a reel to learn a design from. */
const MIN_REEL_SECONDS = 1
/** The model's timed screens must cover this share of the reel, or the read is not trusted. */
const MIN_SEGMENT_COVERAGE = 0.7

type OnCompletion = (completion: OpenRouterCompletion) => Promise<void> | void
/** A model call failed after it may have been billed: the cost is unknown, not zero. */
type OnUnknownCost = (operation: typeof REEL_TEMPLATE_READ_OPERATION) => Promise<void> | void

export type ReelTemplateReaderDeps = {
  callVideo?: typeof callOpenRouterVideoDetailed
  callVision?: typeof callOpenRouterVisionDetailed
  ffmpeg?: string | null
  acquire?: typeof acquireSocialVideo
}

export type ReelTemplateReadResult = { ok: true; read: ReelTemplateRead } | { ok: false; error: string; busy?: boolean }

export type Shot = { start: number; end: number }

// ── 1. Shots ────────────────────────────────────────────────────────────────

/** Cuts (seconds) into shots: cuts at the very edges and slivers shorter than a quarter second are dropped. */
export function shotsFromCuts(duration: number, cuts: number[]): Shot[] {
  const inner = [...new Set(cuts)].filter((c) => c > MIN_SHOT_SECONDS && c < duration - MIN_SHOT_SECONDS).sort((a, b) => a - b)
  const bounds = [0, ...inner, duration]
  const shots: Shot[] = []
  for (let i = 0; i < bounds.length - 1; i += 1) {
    const start = bounds[i]
    const end = bounds[i + 1]
    if (end - start < MIN_SHOT_SECONDS && shots.length) shots[shots.length - 1].end = end
    else shots.push({ start, end })
  }
  return shots.map((s) => ({ start: round2(s.start), end: round2(s.end) }))
}

async function cutShots(ffmpeg: string, videoPath: string): Promise<{ duration: number; shots: Shot[] }> {
  const { stderr } = await execFileAsync(
    ffmpeg,
    ['-hide_banner', '-nostdin', '-t', String(READ_MAX_SECONDS), '-i', videoPath, '-vf', `scale=320:-2,select='gt(scene,${SCENE_THRESHOLD})',showinfo`, '-an', '-f', 'null', '-'],
    { timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
  )
  const total = durationOf(stderr)
  if (!total) throw new Error('no duration')
  const duration = Math.min(total, READ_MAX_SECONDS)
  const cuts = [...stderr.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1]))
  return { duration, shots: shotsFromCuts(duration, cuts) }
}

function durationOf(stderr: string): number | null {
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr)
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null
}

// ── 2. Kinds of screen (whole video) ────────────────────────────────────────

const READ_SYSTEM = `You reverse-engineer the REUSABLE DESIGN of a vertical (9:16) social reel so it can be rebuilt as a template for other footage.
Separate the publisher's design layer (title cards, subtitle look, logos, sponsor tags, name labels, page colours, how footage is framed) from the content (what is said, who is shown).
Boxes are fractions of the 9:16 frame: {"x","y","w","h"}, 0,0 top-left. Answer with JSON only.`

function readPrompt(shots: Shot[], duration: number): string {
  const list = shots.map((s) => `${s.start}-${s.end}`).join(', ')
  return `The reel is ${round2(duration)} seconds long. Camera cuts fall between these shots (seconds): ${list}
A screen can also change WITHOUT a camera cut: a title or a name card appearing or fading out over the same footage is a change of screen.

Return JSON:
{
  "screens": [ // one per DISTINCT KIND of screen the design uses (usually 2-6), not one per shot
    { "id": "s1", "kind": ${REEL_SCREEN_KINDS.map((k) => `"${k}"`).join(' | ')},
      // title = a title or headline over the opening; name_card = a person's name (and role) introduced over the footage; video = main footage screen;
      // two_up = two clips at once; photo = a still picture shown as such; end_card = closing brand card
      "summary": "plain English, one line",
      "background": { "kind": "footage" | "solid" | "blurred_footage" | "gradient", "colour": "#rrggbb or null" },
      "media": [ { "role": "video" | "photo", "box": {...}, "fit": "fill" | "inside", "followsSubject": true|false, "treatment": "colour" | "black_and_white" | "darkened" } ],
      "text": [ { "role": ${REEL_TEXT_ROLES.map((r) => `"${r}"`).join(' | ')}, "box": {...}, "align": "left"|"center"|"right", "case": "upper"|"as_written",
                  "weight": "light"|"regular"|"bold"|"black", "font": "condensed_sans"|"sans"|"serif"|"script"|"mono", "colour": "#rrggbb", "seen": "the words you saw" } ],
    }
  ],
  "segments": [ { "screen": "s1", "start": 0, "end": 2.5 }, ... ], // the whole reel in order, no gaps: which screen is showing when
  "order": "plain English: how the screens follow each other",
  "subtitles": null | { "box": {...}, "lines": n, "case": "upper"|"as_written", "colour": "#rrggbb", "highlight": "#rrggbb or null", "font": "..." },
  "cutsOn": "what the cuts follow (sentence, speaker change, beat...)",
  "wideFit": { "fit": ${REEL_WIDE_FITS.map((f) => `"${f}"`).join(' | ')}, "note": "how footage shot landscape was fitted into 9:16" },
  "leftOut": [ "plain English: things a template must NOT copy: other brands' or sponsors' logos, stickers, emoji, one-off graphics" ]
}`
}

const boxIn = z.object({ x: z.coerce.number(), y: z.coerce.number(), w: z.coerce.number(), h: z.coerce.number() })
const textIn = z.object({
  role: z.string(), box: boxIn, align: z.string().optional(), case: z.string().optional(), weight: z.string().optional(),
  font: z.string().optional(), colour: z.string().nullable().optional(), seen: z.string().optional(),
}).passthrough()
const mediaIn = z.object({ role: z.string(), box: boxIn, fit: z.string().optional(), followsSubject: z.boolean().optional(), treatment: z.string().optional() }).passthrough()
const screenIn = z.object({
  id: z.coerce.string(), kind: z.string(), summary: z.string().optional(),
  background: z.object({ kind: z.string(), colour: z.string().nullable().optional() }).optional(),
  media: z.array(z.unknown()).optional(), text: z.array(z.unknown()).optional(),
}).passthrough()
/** Seconds, or "m:ss" when the model writes the time as a clock. */
const secondsIn = z.preprocess((v) => {
  if (typeof v !== 'string') return v
  const m = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(v.trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : v
}, z.coerce.number().finite())
const segmentIn = z.object({ screen: z.coerce.string(), start: secondsIn, end: secondsIn })
// Only `screens` is required; every nice-to-have field that comes back odd is dropped, not fatal.
const readIn = z.object({
  screens: z.array(z.unknown()),
  segments: z.array(z.unknown()).optional().catch(undefined),
  order: z.string().optional().catch(undefined),
  subtitles: z.object({
    box: boxIn,
    lines: z.coerce.number().finite().optional().catch(undefined),
    case: z.string().optional().catch(undefined),
    colour: z.string().nullable().optional().catch(undefined),
    highlight: z.string().nullable().optional().catch(undefined),
    font: z.string().optional().catch(undefined),
  }).nullable().optional().catch(undefined),
  cutsOn: z.string().optional().catch(undefined),
  wideFit: z.object({ fit: z.string(), note: z.string().optional().catch(undefined) }).optional().catch(undefined),
  leftOut: z.array(z.unknown()).optional().catch(undefined),
}).passthrough()

const oneOf = <T extends string>(values: readonly T[], value: unknown, fallback: T): T => (values.includes(value as T) ? (value as T) : fallback)
const hexOrNull = (v: unknown): string | null => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim().toLowerCase() : null)
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '')
const round2 = (n: number) => Math.round(n * 100) / 100
const round3 = (n: number) => Math.round(n * 1000) / 1000

/** A model box, clamped into the frame. Null when nothing is left of it. */
export function clampBox(b: { x: number; y: number; w: number; h: number }): ReelBox | null {
  const x = Math.min(1, Math.max(0, b.x))
  const y = Math.min(1, Math.max(0, b.y))
  const w = Math.min(1 - x, Math.max(0, b.w))
  const h = Math.min(1 - y, Math.max(0, b.h))
  return w > 0.002 && h > 0.002 ? { x: round3(x), y: round3(y), w: round3(w), h: round3(h) } : null
}

/** A screen change this close to a camera cut is that cut: the model sees about one frame a second. */
const SNAP_SECONDS = 0.6

/**
 * The first read, normalised. The reel is cut into pieces at every camera cut and at every screen
 * change the model timed; each piece takes the screen showing at its middle. Screens that own no
 * piece are dropped. A piece no segment covers takes the screen of the piece before it.
 */
export function normaliseRead(raw: unknown, shots: Shot[], duration: number) {
  const parsed = readIn.parse(raw)
  const byModelId = new Map<string, ReelScreen>()
  const drafts: ReelScreen[] = []
  for (const item of parsed.screens) {
    const s = screenIn.safeParse(item)
    if (!s.success || byModelId.has(s.data.id)) continue
    const media = (s.data.media ?? []).flatMap((m) => {
      const p = mediaIn.safeParse(m)
      const box = p.success ? clampBox(p.data.box) : null
      if (!p.success || !box) return []
      return [{
        role: oneOf(['video', 'photo'] as const, p.data.role, 'video'),
        box,
        fit: oneOf(['fill', 'inside'] as const, p.data.fit, 'fill'),
        followsSubject: p.data.followsSubject ?? false,
        treatment: oneOf(['colour', 'black_and_white', 'darkened'] as const, p.data.treatment, 'colour'),
      }]
    }).slice(0, 4)
    const text = (s.data.text ?? []).flatMap((t) => {
      const p = textIn.safeParse(t)
      const box = p.success ? clampBox(p.data.box) : null
      if (!p.success || !box) return []
      return [{
        role: oneOf(REEL_TEXT_ROLES, p.data.role, 'other'),
        box,
        align: oneOf(['left', 'center', 'right'] as const, p.data.align, 'center'),
        case: oneOf(['upper', 'as_written'] as const, p.data.case, 'as_written'),
        weight: oneOf(['light', 'regular', 'bold', 'black'] as const, p.data.weight, 'regular'),
        font: oneOf(['condensed_sans', 'sans', 'serif', 'script', 'mono'] as const, p.data.font, 'sans'),
        colour: hexOrNull(p.data.colour),
        seen: clip(p.data.seen, 200),
        measured: false,
      }]
    }).slice(0, 12)
    const draft: ReelScreen = {
      id: s.data.id,
      kind: oneOf(REEL_SCREEN_KINDS, s.data.kind, 'other'),
      summary: clip(s.data.summary, 240),
      background: {
        kind: oneOf(['footage', 'solid', 'blurred_footage', 'gradient'] as const, s.data.background?.kind, 'footage'),
        colour: hexOrNull(s.data.background?.colour),
      },
      media,
      text,
      shots: [],
    }
    byModelId.set(s.data.id, draft)
    drafts.push(draft)
  }

  const segments = (parsed.segments ?? []).flatMap((item) => {
    const p = segmentIn.safeParse(item)
    if (!p.success || !byModelId.has(p.data.screen)) return []
    const start = Math.max(0, Math.min(p.data.start, p.data.end))
    const end = Math.min(duration, Math.max(p.data.start, p.data.end))
    return end - start > 0 ? [{ screen: p.data.screen, start, end }] : []
  })
  const covered = segments.map((seg) => [seg.start, seg.end] as const).sort((a, b) => a[0] - b[0])
    .reduce<{ total: number; reach: number }>((acc, [a, b]) => ({ total: acc.total + Math.max(0, b - Math.max(a, acc.reach)), reach: Math.max(acc.reach, b) }), { total: 0, reach: 0 }).total
  const coverage = duration > 0 ? round2(covered / duration) : 0
  const cameraCuts = shots.slice(1).map((s) => s.start)
  const snap = (t: number) => {
    const near = cameraCuts.reduce<number | null>((best, c) => (Math.abs(c - t) <= SNAP_SECONDS && (best === null || Math.abs(c - t) < Math.abs(best - t)) ? c : best), null)
    return near ?? t
  }
  const changes = segments.flatMap((seg) => [seg.start, seg.end]).map(snap)
  const pieces = shotsFromCuts(duration, [...cameraCuts, ...changes])

  let previous: string | null = null
  pieces.forEach((piece, i) => {
    const mid = (piece.start + piece.end) / 2
    const hit = segments.find((seg) => mid >= seg.start && mid < seg.end) ?? segments.find((seg) => mid >= seg.start && mid <= seg.end)
    const id = hit?.screen ?? previous ?? drafts[0]?.id ?? null
    if (!id) return
    byModelId.get(id)!.shots.push(i)
    previous = id
  })
  const screens = drafts.filter((d) => d.shots.length).slice(0, 8).map((d, i) => ({ ...d, id: `s${i + 1}` }))

  const sub = parsed.subtitles ? clampBox(parsed.subtitles.box) : null
  return {
    pieces,
    screens,
    order: clip(parsed.order, 600),
    subtitles: parsed.subtitles && sub
      ? {
          box: sub,
          lines: Math.min(4, Math.max(1, Math.trunc(parsed.subtitles.lines ?? 1))),
          case: oneOf(['upper', 'as_written'] as const, parsed.subtitles.case, 'as_written'),
          colour: hexOrNull(parsed.subtitles.colour),
          highlight: hexOrNull(parsed.subtitles.highlight),
          onBox: false,
          font: oneOf(['condensed_sans', 'sans', 'serif', 'script', 'mono'] as const, parsed.subtitles.font, 'sans'),
        }
      : null,
    cutsOn: clip(parsed.cutsOn, 200),
    wideFit: { fit: oneOf(REEL_WIDE_FITS, parsed.wideFit?.fit, 'unknown'), note: clip(parsed.wideFit?.note, 300) },
    leftOut: (parsed.leftOut ?? []).map((s) => clip(s, 200)).filter(Boolean).slice(0, 10),
    /** Share of the reel the model's timed screens cover. */
    coverage,
  }
}

// ── 3. Measuring (one sharp still per screen) ───────────────────────────────

const MEASURE_SYSTEM = `You measure layout. For each named 9:16 frame you get the design elements already identified on it.
Return each element's tight bounding box as box_2d [ymin, xmin, ymax, xmax] on a 0-1000 grid of THAT frame.
Tight means the ink of the text (all its lines) or the edges of the picture or video area, not the space around it.
JSON only: {"frames": {"<screenId>": [{"role": "...", "box_2d": [ymin, xmin, ymax, xmax]}]}}`

const measuredIn = z.object({
  frames: z.record(z.string(), z.array(z.object({ role: z.string(), box_2d: z.array(z.coerce.number()).length(4) }).passthrough())),
})

/** box_2d [ymin, xmin, ymax, xmax] on 0–1000 → a fraction box. */
export function boxFrom2d(b: number[]): ReelBox | null {
  const [y0, x0, y1, x1] = b.map((v) => v / 1000)
  return clampBox({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) })
}

/** Measured boxes replace the first read's, matched by screen and by role in order. */
export function mergeMeasured(screens: ReelScreen[], raw: unknown): ReelScreen[] {
  const parsed = measuredIn.safeParse(raw)
  if (!parsed.success) return screens
  return screens.map((screen) => {
    const pool = [...(parsed.data.frames[screen.id] ?? [])]
    const take = (role: string) => {
      const i = pool.findIndex((p) => p.role === role)
      if (i < 0) return null
      const [hit] = pool.splice(i, 1)
      return boxFrom2d(hit.box_2d)
    }
    return {
      ...screen,
      media: screen.media.map((m) => ({ ...m, box: take(m.role) ?? m.box })),
      text: screen.text.map((t) => {
        const box = take(t.role)
        return box ? { ...t, box, measured: true } : t
      }),
    }
  })
}

function measurePrompt(screens: ReelScreen[]): string {
  return `Elements per frame:\n${screens
    .map((s) => `${s.id}: ${[...s.media.map((m) => m.role), ...s.text.map((t) => `${t.role}${t.seen ? ` ("${t.seen}")` : ''}`)].join('; ')}`)
    .join('\n')}`
}

// ── 4. Pixel checks ─────────────────────────────────────────────────────────

export type Gray = { data: Buffer; width: number; height: number }

async function grayOf(jpeg: Buffer): Promise<Gray> {
  const { data, info } = await sharp(jpeg).greyscale().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

function bandStats(g: Gray, x0: number, x1: number, y0: number, y1: number): { mean: number; std: number } | null {
  const xa = Math.max(0, Math.floor(x0 * g.width))
  const xb = Math.min(g.width, Math.ceil(x1 * g.width))
  const ya = Math.max(0, Math.floor(y0 * g.height))
  const yb = Math.min(g.height, Math.ceil(y1 * g.height))
  let n = 0
  let sum = 0
  let sq = 0
  for (let y = ya; y < yb; y += 1) {
    for (let x = xa; x < xb; x += 1) {
      const v = g.data[y * g.width + x]
      n += 1
      sum += v
      sq += v * v
    }
  }
  if (n < 20) return null
  const mean = sum / n
  return { mean, std: Math.sqrt(Math.max(0, sq / n - mean * mean)) }
}

/**
 * Do the subtitles sit on a box? Look at thin bands just above and below the words, inside their
 * width. A box is one flat tone there on every frame, and the same tone each time; bare words over
 * footage are not. Needs two frames: one flat frame can be a plain wall.
 */
export function subtitlesOnBox(frames: Gray[], box: ReelBox): boolean {
  if (frames.length < 2) return false
  const pad = Math.max(0.004, box.h * 0.35)
  const x0 = box.x + box.w * 0.1
  const x1 = box.x + box.w * 0.9
  const tones: number[] = []
  for (const g of frames) {
    const above = bandStats(g, x0, x1, box.y - pad, box.y - pad * 0.25)
    const below = bandStats(g, x0, x1, box.y + box.h + pad * 0.25, box.y + box.h + pad)
    if (!above || !below) return false
    if (above.std > 12 || below.std > 12 || Math.abs(above.mean - below.mean) > 14) return false
    tones.push((above.mean + below.mean) / 2)
  }
  return Math.max(...tones) - Math.min(...tones) <= 14
}

/** A solid page's colour: the median of the frame's outer edge. */
async function edgeColour(jpeg: Buffer): Promise<string> {
  const { data, info } = await sharp(jpeg).resize(90, 160, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const r: number[] = []
  const g: number[] = []
  const b: number[] = []
  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      if (x > 3 && x < info.width - 4 && y > 3 && y < info.height - 4) continue
      const i = (y * info.width + x) * 3
      r.push(data[i])
      g.push(data[i + 1])
      b.push(data[i + 2])
    }
  }
  const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1]
  return `#${[med(r), med(g), med(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

// ── Pace ────────────────────────────────────────────────────────────────────

/** An opening ends at its last title or name card that starts within this many seconds. */
const OPENING_WITHIN_SECONDS = 15

/** The average shot comes from camera cuts only; the title, end card and opening from the pieces. */
export function paceOf(cameraShots: Shot[], pieces: Shot[], screens: ReelScreen[], cutsOn: string): ReelTemplateRead['pace'] {
  const kindOf = (i: number) => screens.find((s) => s.shots.includes(i))?.kind
  const run = (from: number, step: 1 | -1, kind: string) => {
    let seconds = 0
    for (let i = from; i >= 0 && i < pieces.length && kindOf(i) === kind; i += step) seconds += pieces[i].end - pieces[i].start
    return round2(seconds)
  }
  const total = cameraShots.reduce((sum, s) => sum + (s.end - s.start), 0)
  const seconds = (p: Shot) => p.end - p.start
  const lastIntro = pieces.reduce((last, p, i) => (p.start < OPENING_WITHIN_SECONDS && (kindOf(i) === 'title' || kindOf(i) === 'name_card') ? i : last), -1)
  return {
    averageShotSeconds: round2(total / cameraShots.length),
    titleSeconds: round2(pieces.reduce((sum, p, i) => sum + (kindOf(i) === 'title' ? seconds(p) : 0), 0)),
    endCardSeconds: run(pieces.length - 1, -1, 'end_card'),
    opening: pieces.slice(0, lastIntro + 1).map((p, i) => ({ kind: kindOf(i) ?? 'other', seconds: round2(seconds(p)) })).slice(0, 8),
    cutsOn,
  }
}

// ── The read ────────────────────────────────────────────────────────────────

/** One frame as a JPEG, or null when the seek lands past the video's last frame. */
async function stillAt(ffmpeg: string, videoPath: string, seconds: number, out: string): Promise<Buffer | null> {
  try {
    await execFileAsync(ffmpeg, ['-y', '-ss', seconds.toFixed(2), '-i', videoPath, '-frames:v', '1', '-vf', 'scale=720:1280', '-q:v', '3', out], { timeout: 20_000 })
    return await readFile(out)
  } catch {
    return null
  }
}

const middlePiece = (screen: ReelScreen) => screen.shots[Math.floor(screen.shots.length / 2)]
const midOf = (p: Shot) => (p.start + p.end) / 2
const finished = (c: OpenRouterCompletion) => c.finishReason === 'stop'

/** Read a downloaded reel. */
export async function readReelTemplate(
  videoPath: string,
  deps: ReelTemplateReaderDeps = {},
  onCompletion?: OnCompletion,
  onUnknownCost?: OnUnknownCost,
): Promise<ReelTemplateReadResult> {
  const ffmpeg = deps.ffmpeg === undefined ? ffmpegBinaryPath() : deps.ffmpeg
  if (!ffmpeg) return { ok: false, error: 'could not be opened (video tools are unavailable)' }
  const workDir = await mkdtemp(join(tmpdir(), 'reel-template-read-'))
  const record = async (c: OpenRouterCompletion) => {
    await Promise.resolve().then(() => onCompletion?.(c)).catch(() => undefined)
  }
  const unknownCost = async () => {
    await Promise.resolve().then(() => onUnknownCost?.(REEL_TEMPLATE_READ_OPERATION)).catch(() => undefined)
  }
  try {
    const cut = await cutShots(ffmpeg, videoPath).catch(() => null)
    if (!cut || !cut.shots.length) return { ok: false, error: 'could not be opened' }
    const { duration, shots } = cut
    if (duration < MIN_REEL_SECONDS) return { ok: false, error: 'is too short to learn a design from' }

    const small = join(workDir, 'small.mp4')
    await execFileAsync(ffmpeg, ['-y', '-t', String(READ_MAX_SECONDS), '-i', videoPath, '-vf', 'scale=360:-2', '-c:v', 'libx264', '-crf', '30', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '48k', small], { timeout: 180_000 })
    const video = (await readFile(small)).toString('base64')

    let completion: OpenRouterCompletion
    try {
      completion = await (deps.callVideo ?? callOpenRouterVideoDetailed)(READ_SYSTEM, { base64: video }, readPrompt(shots, duration), {
        model: GEMINI_VIDEO_MODEL,
        provider: { only: [OPENROUTER_PROVIDER_GOOGLE_VERTEX], allow_fallbacks: false },
        // The video model thinks inside max_tokens: keep the thinking short so the answer fits.
        reasoning: { effort: 'low' },
        temperature: 0.1,
        maxTokens: 16_000,
        timeout: 240_000,
        // Attempts, not retries: one call, then one more.
        maxRetries: 2,
        tag: REEL_TEMPLATE_READ_OPERATION,
      })
    } catch {
      await unknownCost()
      return { ok: false, error: 'could not be read just now', busy: true }
    }
    await record(completion)
    // A cut-short answer repairs into valid JSON that is missing its end: never use it.
    if (!finished(completion)) return { ok: false, error: 'could not be read just now', busy: true }
    let first: ReturnType<typeof normaliseRead>
    try {
      first = normaliseRead(parseAIResponse(completion.content), shots, duration)
    } catch {
      return { ok: false, error: 'could not be read' }
    }
    if (!first.screens.length) return { ok: false, error: 'has no screens we could read' }
    // Without timed screens every piece would fall to the first screen: a confident wrong read.
    if (first.coverage < MIN_SEGMENT_COVERAGE) return { ok: false, error: 'could not be read' }

    const { pieces } = first
    const stills = new Map<string, Buffer>()
    for (const screen of first.screens) {
      const still = await stillAt(ffmpeg, videoPath, midOf(pieces[middlePiece(screen)]), join(workDir, `${screen.id}.jpg`))
      if (still) stills.set(screen.id, still)
    }

    let screens = first.screens
    const toMeasure = screens.filter((s) => stills.has(s.id))
    if (toMeasure.length) {
      try {
        const measured = await (deps.callVision ?? callOpenRouterVisionDetailed)(
          MEASURE_SYSTEM,
          toMeasure.map((s) => ({ base64: stills.get(s.id)!.toString('base64'), mimeType: 'image/jpeg', label: `Frame ${s.id} (${s.kind}):` })),
          measurePrompt(toMeasure),
          { model: GEMINI_VIDEO_MODEL, temperature: 0, maxTokens: 12_000, timeout: 180_000, maxRetries: 1, responseFormat: { type: 'json_object' }, tag: REEL_TEMPLATE_READ_OPERATION },
        )
        await record(measured)
        // A cut-short measurement keeps the first read's boxes (marked unmeasured).
        if (finished(measured)) screens = mergeMeasured(screens, parseAIResponse(measured.content))
      } catch {
        await unknownCost()
      }
    }

    for (const screen of screens) {
      const still = stills.get(screen.id)
      if (still && screen.background.kind === 'solid') screen.background.colour = await edgeColour(still).catch(() => screen.background.colour)
    }

    let subtitles = first.subtitles
    if (subtitles) {
      // The subtitle spot as measured on the screens that show subtitles, else the first read's.
      // The pixel check looks at up to four pieces of the screens that show them, spread across the reel.
      const measured = screens.flatMap((s) => s.text.filter((t) => t.role === 'subtitle' && t.measured).map((t) => ({ screen: s, box: t.box })))
      const box = measured[0]?.box ?? subtitles.box
      const showing = measured.length ? [...new Set(measured.map((m) => m.screen))] : screens.filter((s) => s.text.some((t) => t.role === 'subtitle'))
      const candidates = showing.flatMap((s) => s.shots).sort((a, b) => a - b)
      const picks = [...new Set([0, 1, 2, 3].map((k) => candidates[Math.floor((k + 0.5) * candidates.length / 4)]))].filter((i) => i !== undefined)
      const frames: Gray[] = []
      for (const i of picks) {
        const still = await stillAt(ffmpeg, videoPath, midOf(pieces[i]), join(workDir, `sub-${i}.jpg`))
        if (still) frames.push(await grayOf(still))
      }
      subtitles = { ...subtitles, box, onBox: subtitlesOnBox(frames, box) }
    }

    const read: ReelTemplateRead = {
      version: 1,
      durationSeconds: round2(duration),
      shots: pieces.map((s, i) => ({ ...s, screen: screens.find((sc) => sc.shots.includes(i))?.id ?? null })),
      screens,
      order: first.order,
      subtitles,
      pace: paceOf(shots, pieces, screens, first.cutsOn),
      wideFit: first.wideFit,
      leftOut: first.leftOut,
    }
    const checked = reelTemplateReadSchema.safeParse(read)
    return checked.success ? { ok: true, read: checked.data } : { ok: false, error: 'could not be read' }
  } catch {
    return { ok: false, error: 'could not be opened' }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** Read an example reel from its link (Instagram, TikTok or X). */
export async function readReelTemplateFromLink(
  url: string,
  sink: CostSink & { workspaceId: string },
  deps: ReelTemplateReaderDeps = {},
  onCompletion?: OnCompletion,
  onUnknownCost?: OnUnknownCost,
): Promise<ReelTemplateReadResult> {
  const target = classifyReelSourceUrl(url)
  if (!target.ok || target.platform === 'youtube') return { ok: false, error: 'is not an Instagram, TikTok or X video post' }
  const workDir = await mkdtemp(join(tmpdir(), 'reel-template-src-'))
  try {
    const acquired = await (deps.acquire ?? acquireSocialVideo)(target, { destDir: workDir, maxBytes: SOURCE_MAX_BYTES, sink }).catch(() => null)
    if (!acquired?.ok) return { ok: false, error: 'could not be downloaded (private or removed)' }
    return await readReelTemplate(acquired.path, deps, onCompletion, onUnknownCost)
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
