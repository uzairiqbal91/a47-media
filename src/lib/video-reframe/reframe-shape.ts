/**
 * ENG-1249 — Reframe shapes, sizes and the crop-and-follow path. PURE: the browser imports it too.
 *
 * AI fill renders one of Luma's six ratios; any other shape is rendered at the closest one, then
 * trimmed to the exact shape. Crop and follow cuts the largest box of the shape out of the source.
 */

export type ReframeMode = 'ai_fill' | 'crop_follow'
export type ReframeResolution = '720p' | '1080p'

export const LUMA_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const
export type LumaRatio = (typeof LUMA_RATIOS)[number]

/** The presets on the block; anything else is "Custom". */
export const REFRAME_PRESETS = ['9:16', '1:1', '4:5', '16:9'] as const

/** Luma takes at most 10 seconds of source. A hair over is a rounding of a 10 s clip. */
export const REFRAME_MAX_SOURCE_SECONDS = 10
export const REFRAME_SECONDS_SLACK = 0.05

/**
 * Luma renders at most 241 frames, at the source's own frame rate (paid test, 20 Oct 2026: a 10 s
 * clip came back 10 s at 24 fps, 8 s at 30, 4 s at 60). A clip with more frames is re-timed to 24 fps.
 */
export const LUMA_MAX_FRAMES = 241
export const LUMA_FRAME_RATE = 24
/** The copy re-timed for Luma is shrunk to this long side (Luma renders 1080p at most). */
export const LUMA_SOURCE_MAX_SIDE = 1920

/**
 * The heaviest source we decode: 4K at 60 fps, cinema 4K (4096×2160) included, either way up.
 * 8K, 4K120 and 1080p240 slow-mo are refused.
 */
export const REFRAME_MAX_SOURCE_LONG_SIDE = 4096
export const REFRAME_MAX_SOURCE_SHORT_SIDE = 2160
export const REFRAME_MAX_SOURCE_FRAME_RATE = 60

export function sourceTooHeavy(width: number, height: number, frameRate: number): boolean {
  return (
    Math.max(width, height) > REFRAME_MAX_SOURCE_LONG_SIDE ||
    Math.min(width, height) > REFRAME_MAX_SOURCE_SHORT_SIDE ||
    frameRate > REFRAME_MAX_SOURCE_FRAME_RATE
  )
}

/** One wording for the block and the server refusal. */
export function tooLongMessage(seconds: number): string {
  return `This clip is ${Math.round(seconds * 10) / 10} seconds. Reframe takes up to ${REFRAME_MAX_SOURCE_SECONDS}. Use a shorter clip.`
}

export function tooHeavyMessage(width: number, height: number, frameRate: number): string {
  return `This clip is ${width}×${height} at ${Math.round(frameRate * 100) / 100} fps. Reframe takes up to 4K at 60 fps. Use a smaller clip.`
}

/** ffmpeg args that re-time a source to 24 fps for Luma: long side at most 1920 (never up), two threads. */
export function lumaRetimeArgs(input: string, output: string, encode: readonly string[]): string[] {
  const max = LUMA_SOURCE_MAX_SIDE
  const scale = `scale=w='if(gt(iw,ih),min(${max},iw),-2)':h='if(gt(iw,ih),-2,min(${max},ih))'`
  return ['-threads', '2', '-i', input, '-vf', `fps=${LUMA_FRAME_RATE},${scale}`, '-frames:v', String(LUMA_MAX_FRAMES), '-threads', '2', ...encode, output]
}

/** The frame rate to send Luma: the source's own when it fits in 241 frames, 24 otherwise. */
export function lumaFrameRate(durationSec: number, sourceFrameRate: number): number {
  return durationSec * sourceFrameRate > LUMA_MAX_FRAMES ? LUMA_FRAME_RATE : sourceFrameRate
}

/** Crop and follow is free, so it is capped per person per day (UTC). */
export const CROP_FOLLOW_DAILY_LIMIT = 100

export const REFRAME_PROMPT_MAX_CHARS = 6000

export function isReframeMode(value: unknown): value is ReframeMode {
  return value === 'ai_fill' || value === 'crop_follow'
}

export function isReframeResolution(value: unknown): value is ReframeResolution {
  return value === '720p' || value === '1080p'
}

/** "9:16" → { w: 9, h: 16 }, or null. Each side 1–999, as the table allows. */
export function parseRatio(value: unknown): { w: number; h: number } | null {
  if (typeof value !== 'string') return null
  const match = /^([1-9][0-9]{0,2}):([1-9][0-9]{0,2})$/.exec(value.trim())
  if (!match) return null
  const w = Number(match[1])
  const h = Number(match[2])
  // Shapes past 4:1 either way are slivers, not video.
  if (w / h > 4 || h / w > 4) return null
  return { w, h }
}

function ratioValue(ratio: string): number {
  const parsed = parseRatio(ratio)
  return parsed ? parsed.w / parsed.h : 1
}

/** Luma's ratio closest to the shape, on a log scale (so 2:1 and 1:2 are equally far from 1:1). */
export function closestLumaRatio(ratio: string): LumaRatio {
  const target = Math.log(ratioValue(ratio))
  let best: LumaRatio = '1:1'
  let bestDistance = Infinity
  for (const candidate of LUMA_RATIOS) {
    const distance = Math.abs(Math.log(ratioValue(candidate)) - target)
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

export function isVerticalLumaRatio(ratio: LumaRatio): boolean {
  return ratio === '9:16' || ratio === '3:4'
}

/** fal has no 1080p for vertical reframes (it answers 422). */
export function resolutionAllowed(ratio: string, resolution: ReframeResolution): boolean {
  return resolution === '720p' || !isVerticalLumaRatio(closestLumaRatio(ratio))
}

/** The shape is already the source's own (within 1%): nothing to reframe. */
export function sameShape(width: number, height: number, ratio: string): boolean {
  return Math.abs(width / height / ratioValue(ratio) - 1) < 0.01
}

function even(n: number): number {
  return Math.max(2, Math.floor(n / 2) * 2)
}

/**
 * The shape to switch to when the one picked is the clip's own (the server refuses that): a wide or
 * square clip goes tall, a tall clip goes wide. Null when the picked shape already differs.
 */
export function shapeAwayFromSource(width: number, height: number, picked: string): '9:16' | '16:9' | null {
  if (!(width > 0 && height > 0) || !sameShape(width, height, picked)) return null
  return height > width ? '16:9' : '9:16'
}

/** The largest box of `ratio` that fits inside width × height, with even sides (H.264 needs them). */
export function fitInside(width: number, height: number, ratio: string): { width: number; height: number } {
  const r = ratioValue(ratio)
  if (width / height > r) return { width: even(height * r), height: even(height) }
  return { width: even(width), height: even(width / r) }
}

/** The frame Luma renders: the short side is 720 or 1080. */
export function lumaFrameSize(ratio: LumaRatio, resolution: ReframeResolution): { width: number; height: number } {
  const short = resolution === '1080p' ? 1080 : 720
  const r = ratioValue(ratio)
  return r >= 1 ? { width: even(short * r), height: short } : { width: short, height: even(short / r) }
}

/** What the finished clip will measure. */
export function reframeOutputSize(
  mode: ReframeMode,
  ratio: string,
  source: { width: number; height: number },
  resolution: ReframeResolution = '720p',
): { width: number; height: number } {
  if (mode === 'crop_follow') return fitInside(source.width, source.height, ratio)
  const frame = lumaFrameSize(closestLumaRatio(ratio), resolution)
  return fitInside(frame.width, frame.height, ratio)
}

/** Crop and follow can only make a clip narrower or shorter, never wider. */
export function cropDirection(source: { width: number; height: number }, ratio: string): 'narrower' | 'shorter' {
  return source.width / source.height > ratioValue(ratio) ? 'narrower' : 'shorter'
}

/** In plain words, what AI fill adds: "adds picture above and below" / "left and right". */
export function fillDirection(source: { width: number; height: number }, ratio: string): string {
  return cropDirection(source, ratio) === 'narrower' ? 'above and below' : 'left and right'
}

// ── Crop and follow path ─────────────────────────────────────────────────────────────────

/** Where the subject's centre is (fractions of the frame) at time t. */
export interface SubjectPoint {
  t: number
  x: number
  y: number
}

/**
 * The subject's path, smoothed so the crop glides instead of jittering: each point is the mean
 * of itself and its neighbours, and gaps (no subject seen) take the nearest seen point. With
 * nothing seen anywhere, the centre.
 */
export function smoothPath(points: ReadonlyArray<{ t: number; x: number | null; y: number | null }>): SubjectPoint[] {
  const sorted = [...points].sort((a, b) => a.t - b.t)
  const seen = sorted.filter((p): p is { t: number; x: number; y: number } => p.x !== null && p.y !== null)
  if (seen.length === 0) return sorted.length ? sorted.map(p => ({ t: p.t, x: 0.5, y: 0.5 })) : [{ t: 0, x: 0.5, y: 0.5 }]
  const filled = sorted.map(p => {
    if (p.x !== null && p.y !== null) return { t: p.t, x: p.x, y: p.y }
    const nearest = seen.reduce((a, b) => (Math.abs(b.t - p.t) < Math.abs(a.t - p.t) ? b : a))
    return { t: p.t, x: nearest.x, y: nearest.y }
  })
  return filled.map((p, i) => {
    const window = filled.slice(Math.max(0, i - 1), i + 2)
    const mean = (key: 'x' | 'y') => window.reduce((sum, q) => sum + q[key], 0) / window.length
    return { t: p.t, x: mean('x'), y: mean('y') }
  })
}

/** The crop box's top-left (pixels) that centres `point`, kept inside the frame. */
export function cropOrigin(
  source: { width: number; height: number },
  crop: { width: number; height: number },
  point: { x: number; y: number },
): { x: number; y: number } {
  const clamp = (v: number, max: number) => Math.round(Math.min(Math.max(v, 0), Math.max(0, max)))
  return {
    x: clamp(point.x * source.width - crop.width / 2, source.width - crop.width),
    y: clamp(point.y * source.height - crop.height / 2, source.height - crop.height),
  }
}

/** ffmpeg expression for a value that moves linearly between keyframes over time `t`. */
export function piecewiseExpression(keys: ReadonlyArray<{ t: number; v: number }>): string {
  if (keys.length === 0) return '0'
  if (keys.length === 1) return String(keys[0].v)
  let expression = String(keys[keys.length - 1].v)
  for (let i = keys.length - 2; i >= 0; i--) {
    const a = keys[i]
    const b = keys[i + 1]
    const span = Math.max(b.t - a.t, 0.001)
    const segment = a.v === b.v ? String(a.v) : `${a.v}+(${b.v - a.v})*(t-${a.t.toFixed(3)})/${span.toFixed(3)}`
    expression = `if(lt(t,${b.t.toFixed(3)}),${segment},${expression})`
  }
  return expression
}

/**
 * The ffmpeg crop filter for crop and follow. A fixed `position` (the person dragged the box) is a
 * still crop there; otherwise the box follows the smoothed subject path.
 */
export function cropFollowFilter(
  source: { width: number; height: number },
  ratio: string,
  path: SubjectPoint[],
  position?: { x: number; y: number } | null,
): string {
  const crop = fitInside(source.width, source.height, ratio)
  if (position) {
    const origin = cropOrigin(source, crop, position)
    return `crop=${crop.width}:${crop.height}:${origin.x}:${origin.y}`
  }
  const keys = path.map(point => ({ t: point.t, ...cropOrigin(source, crop, point) }))
  const x = piecewiseExpression(keys.map(k => ({ t: k.t, v: k.x })))
  const y = piecewiseExpression(keys.map(k => ({ t: k.t, v: k.y })))
  // Commas inside the expressions are escaped for the filter graph.
  return `crop=${crop.width}:${crop.height}:${x.replace(/,/g, '\\,')}:${y.replace(/,/g, '\\,')}`
}
