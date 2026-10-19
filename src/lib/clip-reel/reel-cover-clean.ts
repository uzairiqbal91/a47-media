/**
 * ENG-1177 (A7) — the cover, cleaned. Asad picks a cover that shows the main person or action and
 * cleans logos, flags and text off it (team meeting, 7 Oct); Andre approved AI clean-up of frames
 * FROM THE CLIP only — never news or agency photos.
 *
 * The frame at the main action is taken from the clip itself (before the brand layer), the app's
 * image model (GPT Image 2.5 Flare, ENG-1138) removes what was added on top of the video and the
 * venue's advertising boards (never kits, crests or faces — Andre, 10 Oct), and then the result is
 * CHECKED, never trusted: lined up again (the model drifts by a few pixels), it must show the
 * same scene and the same faces, and something must actually have been removed — and only the areas
 * that held text or logos (never a face) are taken from it; every other pixel stays the original's.
 * Any doubt keeps the plain frame. A look at the cleaned frame must then find nothing left
 * (`cleanCheckedCover`), or the cover is not called clean. The brand layer is drawn on the cleaned
 * frame afterwards, exactly as on the video.
 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import sharp from 'sharp'

import { GPT_IMAGE_25_FLARE_OPENROUTER_MODEL, callOpenRouterImageGen } from '@/lib/ai/openrouter'

import type { KeepClearBand, OwnLogoCorner } from './brand-reel-layout'
import { describeMarks, type CoverLook, type CoverMark } from './cover-look'
import { ffmpegBinaryPath } from './compose-seventy-thirty'
import type { ClutterItem } from './reel-watch'

const execFileAsync = promisify(execFile)

export const COVER_CLEAN_LEDGER_OPERATION = 'reel_cover'
export const COVER_CLEAN_TAG = 'reel.cover_clean'
/**
 * What the clean-up is assumed to cost before it runs: up to two image edits (Flare medium measured
 * ~$0.02–0.06 each) and three looks (Gemini Flash, well under a cent each).
 */
export const COVER_CLEAN_ESTIMATE_USD = 0.13

/** A creator's corner logo is looked for in this much of the frame. */
const CORNER_WIDTH = 0.32
const CORNER_HEIGHT = 0.16
/** The watch's bands are approximate: the clean-up may reach this much (of the height) beyond them. */
const MASK_MARGIN = 0.06
/**
 * The image model redraws the whole frame and drifts by a few pixels (measured on T10, 9 Oct: 2.5 %
 * down, no scale). Its frame is lined up again, searching up to this share of each side.
 */
const MAX_SHIFT = 0.06
/**
 * Mean grey-level change (0–255) allowed once lined up: re-drawing alone measured ~9 on the subject.
 * Above these the model drew a different picture, or a different face, and the plain frame is kept.
 */
export const MAX_SCENE_CHANGE = 16
export const MAX_FACE_CHANGE = 14
/** Less than this share of the frame really changed: nothing was removed (re-drawing alone is not removal). */
export const MIN_REMOVED_SHARE = 0.002
/**
 * On a face's rows a logo corner may change, but only by a logo's size; more than this share of the
 * frame is a face being redrawn, and the plain frame is kept.
 */
export const MAX_FACE_ROW_CHANGE_SHARE = 0.012
/** A text band counts as cleared when this much of it was replaced; a logo corner when this much of its box. */
const BAND_CLEARED_SHARE = 0.25
const CORNER_CLEARED_SHARE = 0.02
const COMPARE_WIDTH = 90
/** Soft edge where the cleaned areas meet the original, in pixels. */
const FEATHER_SIGMA = 4
/**
 * What counts as "really removed": a SOLID area of change (a logo, a block of text), not the thin
 * outlines a re-drawn picture leaves. The change is averaged over a few pixels and must stay above
 * this grey level; the area is then grown so the graphic's soft edge goes too. Re-drawn content is
 * never pasted in (measured on T10, 9 Oct: a full-corner paste showed a shifted sleeve).
 */
const SOLID_BLUR = 4
const SOLID_MIN = 32
const GROW_BLUR = 8
const GROW_MIN = 4
/** Rows and columns darker than this are letterbox bars, not picture. */
const BAR_LEVEL = 14

/**
 * What the clean-up removes (Andre, 10 Oct, after reel 4cca57f0 kept its LED boards and the creator's
 * "to be continued……"): everything added ON TOP of the video, and the venue's advertising boards.
 * What people wear stays (crests, shirt sponsors), so people look unchanged; faces never change.
 */
/**
 * ENG-1322 (Andre, 15 Oct) — the poster's own logo or handle in its corner stays on the cover, as it
 * does on the video; everything else on top still goes (his 10 Oct cover rule). PURE.
 */
export function cleanPrompt(ownCorners: readonly OwnLogoCorner[] = [], options: { keepOwnWords?: boolean } = {}): string {
  // ENG-1442 — a pasted clip: its own words and graphics stay on the cover (Andre, 19 Oct).
  const base = options.keepOwnWords ? `${CLEAN_PROMPT.replace(CLEAN_ADDED_CLAUSE, PASTED_ADDED_CLAUSE)} ${KEEP_OWN_WORDS_CLAUSE}` : CLEAN_PROMPT
  if (!ownCorners.length) return base
  const where = ownCorners.map((c) => c.replace('_', '-')).join(' and ')
  return `${base} KEEP the logo or handle in the ${where} corner${ownCorners.length > 1 ? 's' : ''} exactly as it is: it is the poster's own.`
}

/** ENG-1442 — the clean-up's KEEP clause for a pasted clip's own words and graphics. */
export const KEEP_OWN_WORDS_CLAUSE = 'KEEP every caption, subtitle, title, text block and on-screen graphic exactly as it is: they are the clip\'s own. Remove only other outlets\' logos and watermarks, and venue advertising.'

/** What clause (1) of the clean-up removes, and (ENG-1442) its narrower form for a pasted clip. */
const CLEAN_ADDED_CLAUSE = '(1) Everything added ON TOP of the video: captions, subtitles, text, titles, watermarks, account handles, broadcaster or channel logos, score bugs and score bars, tickers, stickers and other on-screen graphics.'
const PASTED_ADDED_CLAUSE = '(1) Another outlet\'s, broadcaster\'s or channel\'s logo, watermark or account handle added on top of the video.'

export const CLEAN_PROMPT = [
  'Edit this video frame. Remove exactly two kinds of thing and nothing else.',
  CLEAN_ADDED_CLAUSE,
  '(2) Advertising in the venue: stadium, LED, perimeter and pitch-side advertising boards and hoardings, and',
  'sponsor banners on walls or fences. Make each board plain and blank, with the same colour and lighting, and no lettering or logo.',
  'Fill each removed area with the natural background behind it.',
  'KEEP exactly as they are: every person, their face, expression, body and pose; their kits and clothing, team',
  'crests, shirt sponsors, names and numbers; the scene, the colours, the lighting and the framing. Never change a face.',
  'Do not add anything. Do not crop or zoom.',
].join(' ')

/** A box on the frame, as fractions of the width (left, right) and the height (top, bottom). */
export interface CoverBox { left: number; top: number; right: number; bottom: number }

export interface CoverMask {
  /** Horizontal bands (fractions of the height) that held text, captions or graphics. */
  bands: Array<{ top: number; bottom: number }>
  corners: OwnLogoCorner[]
  /** Boxes a look at the frame found holding text, a logo, a score graphic or board advertising. */
  boxes?: CoverBox[]
  /** Boxes that must never change (faces), whatever else covers them. */
  keep?: CoverBox[]
  /**
   * ENG-1322 (Andre, 15 Oct) — the corners where the poster's own logo sits: never changed, and a
   * mark found there is theirs, not something left to clean.
   */
  ownCorners?: OwnLogoCorner[]
  /** ENG-1442 — a pasted clip: the edit is told to keep its own words and graphics. */
  keepOwnWords?: boolean
  /**
   * ENG-1442 — the boxes holding a pasted clip's own words and graphics: never changed. Apart from
   * `keep` (faces), whose being set says the look found the faces.
   */
  words?: CoverBox[]
}

/** The box of a creator-logo corner of the whole frame. PURE. */
export function cornerBox(corner: OwnLogoCorner): CoverBox {
  const left = corner.endsWith('left')
  const top = corner.startsWith('top')
  return { left: left ? 0 : 1 - CORNER_WIDTH, right: left ? CORNER_WIDTH : 1, top: top ? 0 : 1 - CORNER_HEIGHT, bottom: top ? CORNER_HEIGHT : 1 }
}

/** A mark sitting in one of the poster's own logo corners (its centre inside the corner). PURE. */
export function inOwnCorner(ownCorners: readonly OwnLogoCorner[] | undefined, mark: CoverBox): boolean {
  const x = (mark.left + mark.right) / 2
  const y = (mark.top + mark.bottom) / 2
  return (ownCorners ?? []).some((corner) => inBox(cornerBox(corner), x, y, 0))
}

/** At least this share of the frame must stay outside what may change, or nothing can be compared. */
export const MIN_UNTOUCHED_SHARE = 0.5
/** One found mark bigger than this share of the frame is not trusted as a mask (it is still "left"). */
export const MAX_MARK_AREA = 0.35
/** A look at a frame boxes the mark itself tightly: the clean-up may reach this far beyond it. */
const BOX_MARGIN = 0.02
/** A face's box is grown by this share of its own size on each side (hair, chin, the box's slack). */
const KEEP_GROW = 0.3

function inBox(box: CoverBox, x: number, y: number, margin: number): boolean {
  return x >= box.left - margin && x <= box.right + margin && y >= box.top - margin && y <= box.bottom + margin
}

/** Inside a box the look found a mark in. PURE. */
export function inMarkBox(mask: CoverMask, x: number, y: number): boolean {
  return (mask.boxes ?? []).some((box) => inBox(box, x, y, BOX_MARGIN))
}

/** On a face the look found (grown a little), or in the poster's own logo corner: never changed. PURE. */
export function inKeep(mask: CoverMask, x: number, y: number): boolean {
  if ((mask.ownCorners ?? []).some((corner) => inBox(cornerBox(corner), x, y, 0))) return true
  return [...(mask.keep ?? []), ...(mask.words ?? [])].some((box) => {
    const gx = (box.right - box.left) * KEEP_GROW + 0.01
    const gy = (box.bottom - box.top) * KEEP_GROW + 0.01
    return x >= box.left - gx && x <= box.right + gx && y >= box.top - gy && y <= box.bottom + gy
  })
}

/**
 * What may change on the frame at `sourceSeconds`: the clutter showing then and the clip's own text
 * bands. ENG-1322 (Andre, 15 Oct) — never the poster's own logo corners: they are kept (`ownCorners`),
 * passed to the clean-up separately. Null when the frame has nothing to clean (no model call). PURE.
 */
export function coverCleanMask(
  analysis: { clutter?: readonly ClutterItem[]; keepClear?: readonly KeepClearBand[]; ownLogoCorners?: readonly OwnLogoCorner[] } | null,
  sourceSeconds: number,
  options: { keepOwnWords?: boolean } = {},
): CoverMask | null {
  if (!analysis) return null
  const showing = (analysis.clutter ?? []).filter((item) =>
    (item.from_seconds == null || item.from_seconds <= sourceSeconds + 0.5) && (item.to_seconds == null || item.to_seconds >= sourceSeconds - 0.5))
    // ENG-1442 — a pasted clip's captions and graphics stay: only another outlet's logo or a watermark goes.
    .filter((item) => !options.keepOwnWords || item.kind === 'outlet_logo' || item.kind === 'watermark')
  const bands = [
    ...showing.map((item) => ({ top: item.top, bottom: item.bottom })),
    ...(options.keepOwnWords ? [] : (analysis.keepClear ?? []).filter((band) => band.kind === 'text').map((band) => ({ top: band.top, bottom: band.bottom }))),
  ].filter((band) => band.bottom > band.top)
  return bands.length > 0 ? { bands, corners: [] } : null
}

/**
 * ENG-1442 (Andre, 19 Oct) — a clip the operator PASTED into chat keeps its burned-in captions (and, per
 * his 14 Oct rule, its own graphics) on the reel cover too: the clean-up leaves its words and graphics
 * and still takes off another outlet's logo and venue advertising. The 15 Oct caption-erasing cover
 * rule stays for clips we find ourselves (the morning hunt, a chat search). PURE.
 */
export function keepsPastedCover(reel: { origin?: string | null }, analysis: { pasted?: unknown } | null | undefined): boolean {
  return reel.origin === 'chat' && analysis?.pasted === true
}

/** The picture inside any letterbox bars (fractions of the frame); the whole frame when there are none. */
export interface PictureBox { left: number; top: number; right: number; bottom: number }
export const WHOLE_FRAME: PictureBox = { left: 0, top: 0, right: 1, bottom: 1 }

/** In a creator-logo corner of the PICTURE (a letterboxed clip's logo sits above the bar). PURE. */
export function inCorner(mask: CoverMask, x: number, y: number, box: PictureBox = WHOLE_FRAME): boolean {
  const w = box.right - box.left
  const h = box.bottom - box.top
  return mask.corners.some((corner) => {
    const left = corner.endsWith('left')
    const top = corner.startsWith('top')
    return (left ? x <= box.left + CORNER_WIDTH * w : x >= box.right - CORNER_WIDTH * w)
      && (top ? y <= box.top + CORNER_HEIGHT * h : y >= box.bottom - CORNER_HEIGHT * h)
      && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
  })
}

function onFaceRow(faces: readonly KeepClearBand[], y: number): boolean {
  return faces.some((band) => band.kind === 'face' && y >= band.top && y <= band.bottom)
}

/**
 * A found mark's box may change this point. On the watch's face rows only when the look also found
 * the faces (then each face is kept by its own box); a look that found no face cannot say where they
 * are, so the face rows stay off limits as for a text band. PURE.
 */
export function markBoxApplies(mask: CoverMask, faces: readonly KeepClearBand[], x: number, y: number): boolean {
  return inMarkBox(mask, x, y) && ((mask.keep ?? []).length > 0 || !onFaceRow(faces, y))
}

/** Whether a point (fractions of width and height) lies in an area the clean-up may change. PURE. */
export function inMask(mask: CoverMask, x: number, y: number, box: PictureBox = WHOLE_FRAME, faces: readonly KeepClearBand[] = []): boolean {
  if (inKeep(mask, x, y)) return false
  if (mask.bands.some((band) => y >= band.top - MASK_MARGIN && y <= band.bottom + MASK_MARGIN)) return true
  return inCorner(mask, x, y, box) || markBoxApplies(mask, faces, x, y)
}

/**
 * Where the cleaned frame is used: only where something was really removed (`removed`), never on a
 * face the look found, inside a text band (never on a face's rows), a logo corner (a logo may sit
 * beside a face) or a box the look found a mark in (a board behind a player's head). PURE.
 */
export function editable(mask: CoverMask, faces: readonly KeepClearBand[], x: number, y: number, removed: boolean, box: PictureBox = WHOLE_FRAME): boolean {
  if (!removed || inKeep(mask, x, y)) return false
  if (inCorner(mask, x, y, box) || markBoxApplies(mask, faces, x, y)) return true
  return mask.bands.some((band) => y >= band.top - MASK_MARGIN && y <= band.bottom + MASK_MARGIN) && !onFaceRow(faces, y)
}

/** The picture's box inside black letterbox bars, from a grey image. Exported for tests. */
export function pictureBox(grey: Uint8Array | Buffer, width: number, height: number): PictureBox {
  const rowLit = (row: number) => { let t = 0; for (let c = 0; c < width; c += 1) t += grey[row * width + c]; return t / width > BAR_LEVEL }
  const colLit = (col: number) => { let t = 0; for (let r = 0; r < height; r += 1) t += grey[r * width + col]; return t / height > BAR_LEVEL }
  let top = 0
  while (top < height - 1 && !rowLit(top)) top += 1
  let bottom = height - 1
  while (bottom > top && !rowLit(bottom)) bottom -= 1
  let left = 0
  while (left < width - 1 && !colLit(left)) left += 1
  let right = width - 1
  while (right > left && !colLit(right)) right -= 1
  // Too little left over is a dark picture, not bars.
  if ((bottom - top + 1) / height < 0.3 || (right - left + 1) / width < 0.3) return WHOLE_FRAME
  return { left: left / width, top: top / height, right: (right + 1) / width, bottom: (bottom + 1) / height }
}

export interface CoverCheck {
  ok: boolean
  /** Plain words for the card when the cleaned frame was not used. */
  reason: string | null
  /** Mean change once lined up: outside the cleaned areas, inside them, and on faces. */
  outside: number
  inside: number
  face: number
  /** How far the model's frame had drifted (fractions of width and height). */
  shift: { x: number; y: number }
  /** The picture inside any letterbox bars. */
  box: PictureBox
}

/**
 * The model's frame against the original, both shrunk to a small grey grid and lined up (the model
 * drifts): the mean change outside the areas it may change (the same scene?), on faces (the same
 * faces?) and inside them (anything removed?). Exported for tests.
 */
export async function compareCleaned(original: Buffer, cleaned: Buffer, mask: CoverMask, faces: readonly KeepClearBand[]): Promise<CoverCheck> {
  const meta = await sharp(original).metadata()
  const width = COMPARE_WIDTH
  const height = Math.max(1, Math.round(COMPARE_WIDTH * ((meta.height ?? 1) / (meta.width ?? 1))))
  // (An alpha channel would make greyscale two channels; it is dropped first.)
  const grey = (img: Buffer) => sharp(img).removeAlpha().resize(width, height, { fit: 'fill' }).greyscale().raw().toBuffer()
  const [a, b] = await Promise.all([grey(original), grey(cleaned)])
  const box = pictureBox(a, width, height)
  const masked = new Uint8Array(width * height)
  const onFace = new Uint8Array(width * height)
  const faceRows = faces.filter((band) => band.kind === 'face')
  for (let row = 0; row < height; row += 1) {
    const y = (row + 0.5) / height
    const face = faceRows.some((band) => y >= band.top && y <= band.bottom)
    for (let col = 0; col < width; col += 1) {
      const x = (col + 0.5) / width
      masked[row * width + col] = inMask(mask, x, y, box, faces) ? 1 : 0
      // A face the look found is a face wherever it is (and `inMask` never covers it).
      onFace[row * width + col] = face || inKeep(mask, x, y) ? 1 : 0
    }
  }
  // Line up on what should be untouched.
  const maxX = Math.round(width * MAX_SHIFT)
  const maxY = Math.round(height * MAX_SHIFT)
  let best = { dx: 0, dy: 0, diff: Infinity }
  for (let dy = -maxY; dy <= maxY; dy += 1) {
    for (let dx = -maxX; dx <= maxX; dx += 1) {
      let total = 0
      let count = 0
      for (let row = Math.max(0, -dy); row < Math.min(height, height - dy); row += 2) {
        for (let col = Math.max(0, -dx); col < Math.min(width, width - dx); col += 2) {
          const i = row * width + col
          if (masked[i]) continue
          total += Math.abs(a[i] - b[(row + dy) * width + col + dx])
          count += 1
        }
      }
      const diff = count > 0 ? total / count : Infinity
      if (diff < best.diff) best = { dx, dy, diff }
    }
  }
  const sums = { outside: [0, 0], inside: [0, 0], face: [0, 0] }
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const r = row + best.dy
      const c = col + best.dx
      if (r < 0 || r >= height || c < 0 || c >= width) continue
      const i = row * width + col
      const diff = Math.abs(a[i] - b[r * width + c])
      // A face's rows inside a logo corner are counted as neither: the logo there is meant to change.
      if (masked[i] && onFace[i]) continue
      const bucket = masked[i] ? sums.inside : sums.outside
      bucket[0] += diff
      bucket[1] += 1
      if (onFace[i]) {
        sums.face[0] += diff
        sums.face[1] += 1
      }
    }
  }
  const mean = ([total, count]: number[]) => (count > 0 ? total / count : 0)
  const outside = mean(sums.outside)
  const inside = mean(sums.inside)
  const face = mean(sums.face)
  // Too little left to compare against: the "same scene" check would mean nothing.
  const untouched = sums.outside[1] / Math.max(1, width * height)
  const reason = face > MAX_FACE_CHANGE
    ? 'The clean-up changed a face, so the plain frame is used.'
    : untouched < MIN_UNTOUCHED_SHARE
      ? 'The clean-up would change too much of the frame, so the plain frame is used.'
    : outside > MAX_SCENE_CHANGE
      ? 'The clean-up changed more than the text and logos, so the plain frame is used.'
      // (Whether anything was removed is judged by the AREA that really changed, in the finish step:
      // a mean over the mask is diluted by text bands the model left alone.)
      : null
  return { ok: reason === null, reason, outside, inside, face, shift: { x: best.dx / width, y: best.dy / height }, box }
}

/**
 * The finished cover: the ORIGINAL frame, with only the areas that held text or logos (never a face)
 * taken from the lined-up cleaned frame, softly blended. Everything else is the original pixel for
 * pixel — "nothing else changed" holds by construction. Null when the check refuses the clean-up.
 */
export interface FinishedCover {
  png: Buffer | null
  check: CoverCheck
  /** What was really cleared, so the cover's brand layer may use that space (and only that). */
  cleared: CoverMask
}

export async function finishCleanedFrame(original: Buffer, modelFrame: Buffer, mask: CoverMask, faces: readonly KeepClearBand[]): Promise<FinishedCover> {
  const nothing: CoverMask = { bands: [], corners: [] }
  const check = await compareCleaned(original, modelFrame, mask, faces)
  if (!check.ok) return { png: null, check, cleared: nothing }
  const meta = await sharp(original).metadata()
  const W = meta.width ?? 0
  const H = meta.height ?? 0
  // The model's frame moved back into place.
  // As far as the search could reach (its grid rounds up), plus a margin.
  const pad = Math.ceil(Math.max(Math.abs(check.shift.x) * W, Math.abs(check.shift.y) * H, Math.max(W, H) * MAX_SHIFT)) + 4
  const aligned = await sharp(await sharp(modelFrame).removeAlpha().resize(W, H, { fit: 'fill' }).extend({ top: pad, bottom: pad, left: pad, right: pad, background: { r: 0, g: 0, b: 0 } }).png().toBuffer())
    .extract({ left: pad + Math.round(check.shift.x * W), top: pad + Math.round(check.shift.y * H), width: W, height: H })
    .removeAlpha()
    .png()
    .toBuffer()
  // Where the picture really changed: a solid area of change, grown to take the graphic's soft edge.
  // In colour: a red logo on a grey wall is nearly the same brightness.
  const [rgbA, rgbB] = await Promise.all([original, aligned].map((img) => sharp(img).removeAlpha().toColourspace('srgb').raw().toBuffer()))
  // The strip the line-up pulled in from beyond the model's frame is not picture: it never counts as
  // a change, and nothing is ever taken from it.
  const shiftX = Math.round(check.shift.x * W)
  const shiftY = Math.round(check.shift.y * H)
  const pulledIn = (row: number, col: number) => row + shiftY < 0 || row + shiftY >= H || col + shiftX < 0 || col + shiftX >= W
  const diff = Buffer.alloc(W * H)
  for (let i = 0; i < W * H; i += 1) {
    if (pulledIn(Math.floor(i / W), i % W)) continue
    const j = i * 3
    diff[i] = Math.max(Math.abs(rgbA[j] - rgbB[j]), Math.abs(rgbA[j + 1] - rgbB[j + 1]), Math.abs(rgbA[j + 2] - rgbB[j + 2]))
  }
  // (sharp turns a one-channel blur into three channels; each blur is read back as one.)
  const raw = { raw: { width: W, height: H, channels: 1 as const } }
  const averaged = await sharp(diff, raw).blur(SOLID_BLUR).extractChannel(0).raw().toBuffer()
  const solid = Buffer.alloc(W * H)
  for (let i = 0; i < W * H; i += 1) solid[i] = averaged[i] > SOLID_MIN ? 255 : 0
  const grownSoft = await sharp(solid, raw).blur(GROW_BLUR).extractChannel(0).raw().toBuffer()
  const alpha = Buffer.alloc(W * H)
  for (let row = 0; row < H; row += 1) {
    const y = (row + 0.5) / H
    for (let col = 0; col < W; col += 1) {
      if (pulledIn(row, col)) continue
      const i = row * W + col
      if (editable(mask, faces, (col + 0.5) / W, y, grownSoft[i] > GROW_MIN, check.box)) alpha[i] = 255
    }
  }
  // Softened where it meets the original.
  const softAlpha = await sharp(alpha, raw).blur(FEATHER_SIGMA).extractChannel(0).raw().toBuffer()
  // A text band never bleeds onto a face's rows (only a logo corner's or a found mark's real change
  // reaches them), the soft edge never reaches a face the look found, nor the pulled-in strip.
  for (let row = 0; row < H; row += 1) {
    const y = (row + 0.5) / H
    const face = onFaceRow(faces, y)
    for (let col = 0; col < W; col += 1) {
      const i = row * W + col
      const x = (col + 0.5) / W
      if (pulledIn(row, col) || inKeep(mask, x, y) || (face && !inCorner(mask, x, y, check.box) && !markBoxApplies(mask, faces, x, y))) softAlpha[i] = 0
    }
  }
  // How much really changed, where: nothing removed, or a face-sized change on a face's rows, keeps
  // the plain frame; what was cleared is reported so the brand layer uses only that space.
  let changed = 0
  let onFaceRows = 0
  const bandHits = mask.bands.map(() => [0, 0])
  const cornerHits = mask.corners.map(() => [0, 0])
  for (let row = 0; row < H; row += 1) {
    const y = (row + 0.5) / H
    const face = onFaceRow(faces, y)
    for (let col = 0; col < W; col += 1) {
      const x = (col + 0.5) / W
      const used = alpha[row * W + col] > 0
      if (used) changed += 1
      // A found mark's box on a face's rows (a board behind a head) is meant to change; the face
      // itself is protected by its own box.
      if (used && face && !markBoxApplies(mask, faces, x, y)) onFaceRows += 1
      mask.bands.forEach((band, b) => {
        if (y >= band.top && y <= band.bottom) { bandHits[b][1] += 1; if (used) bandHits[b][0] += 1 }
      })
      mask.corners.forEach((corner, c) => {
        if (inCorner({ bands: [], corners: [corner] }, x, y, check.box)) { cornerHits[c][1] += 1; if (used) cornerHits[c][0] += 1 }
      })
    }
  }
  const refuse = (reason: string): FinishedCover => ({ png: null, check: { ...check, ok: false, reason }, cleared: nothing })
  if (changed / (W * H) < MIN_REMOVED_SHARE) return refuse('The clean-up removed nothing, so the plain frame is used.')
  if (onFaceRows / (W * H) > MAX_FACE_ROW_CHANGE_SHARE) return refuse('The clean-up reached a face, so the plain frame is used.')
  const cleared: CoverMask = {
    bands: mask.bands.filter((_, b) => bandHits[b][1] > 0 && bandHits[b][0] / bandHits[b][1] >= BAND_CLEARED_SHARE),
    corners: mask.corners.filter((_, c) => cornerHits[c][1] > 0 && cornerHits[c][0] / cornerHits[c][1] >= CORNER_CLEARED_SHARE),
  }
  const patch = await sharp(aligned).joinChannel(softAlpha, { raw: { width: W, height: H, channels: 1 } }).png().toBuffer()
  const png = await sharp(original).removeAlpha().composite([{ input: patch }]).png().toBuffer()
  return { png, check, cleared }
}

const MODEL_RATIOS: Array<[string, number]> = [['9:16', 9 / 16], ['2:3', 2 / 3], ['3:4', 3 / 4], ['1:1', 1], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9]]

/** The image model's ratio closest to the frame's. PURE. */
export function closestModelRatio(width: number, height: number): { name: string; value: number } {
  const ratio = width / height
  const [name, value] = MODEL_RATIOS.reduce((best, entry) => (Math.abs(Math.log(entry[1] / ratio)) < Math.abs(Math.log(best[1] / ratio)) ? entry : best))
  return { name, value }
}

export interface CleanCoverResult {
  /** The cleaned frame at the original size, or null when the plain frame is kept. */
  png: Buffer | null
  note: string
  /** What the model call cost, when it reported it (null = unknown, but a call was made). */
  costUsd: number | null
  called: boolean
  check?: CoverCheck
  /** The model's frame, kept even when the check rejected it (for the record and for calibration). */
  candidate?: Buffer
  /** What was really cleared (empty unless `png`). */
  cleared?: CoverMask
}

/**
 * Clean one frame and check the result. The frame is padded (black) to the model's nearest ratio so
 * nothing is stretched, and cut back to its own size after. Never throws: any failure keeps the
 * plain frame, with the reason.
 */
export async function cleanCoverFrame(params: {
  frame: Buffer
  mask: CoverMask
  faces: readonly KeepClearBand[]
  timeoutMs: number
  workspaceId: string
  planItemId?: string | null
  imageGen?: typeof callOpenRouterImageGen
}): Promise<CleanCoverResult> {
  let costUsd: number | null = null
  let called = false
  try {
    const meta = await sharp(params.frame).metadata()
    const width = meta.width ?? 0
    const height = meta.height ?? 0
    if (!width || !height) return { png: null, note: 'The cover frame could not be read, so it was not cleaned.', costUsd, called }
    const ratio = closestModelRatio(width, height)
    const padWidth = Math.max(width, Math.round(height * ratio.value))
    const padHeight = Math.max(height, Math.round(width / ratio.value))
    const left = Math.floor((padWidth - width) / 2)
    const top = Math.floor((padHeight - height) / 2)
    const padded = await sharp(params.frame)
      .extend({ left, right: padWidth - width - left, top, bottom: padHeight - height - top, background: { r: 0, g: 0, b: 0 } })
      .png()
      .toBuffer()

    called = true
    const generated = await (params.imageGen ?? callOpenRouterImageGen)(cleanPrompt(params.mask.ownCorners, { keepOwnWords: params.mask.keepOwnWords }), {
      model: GPT_IMAGE_25_FLARE_OPENROUTER_MODEL,
      aspectRatio: ratio.name,
      quality: 'medium',
      resolution: '1K',
      referenceImageBase64s: [{ base64: padded.toString('base64'), mimeType: 'image/png' }],
      timeoutMs: params.timeoutMs,
      maxRetries: 1,
      tag: COVER_CLEAN_TAG,
      attribution: {
        workspaceId: params.workspaceId,
        planItemId: params.planItemId ?? null,
        onCost: (usd) => { costUsd = (costUsd ?? 0) + usd },
      },
    })
    const cleaned = await sharp(Buffer.from(generated.base64Data, 'base64'))
      .resize(padWidth, padHeight, { fit: 'fill' })
      .extract({ left, top, width, height })
      .png()
      .toBuffer()
    const finished = await finishCleanedFrame(params.frame, cleaned, params.mask, params.faces)
    if (!finished.png) return { png: null, note: finished.check.reason ?? 'The cleaned cover did not pass its check.', costUsd, called, check: finished.check, candidate: cleaned }
    return { png: finished.png, note: COVER_CLEANED_NOTE, costUsd, called, check: finished.check, candidate: cleaned, cleared: finished.cleared }
  } catch (error) {
    console.warn('[reel-cover-clean] clean-up failed; the plain frame is kept', { error: (error as Error).message })
    return { png: null, note: 'The cover could not be cleaned, so the plain frame is used.', costUsd, called }
  }
}

/** The clean note a reel's card and its cover flag rely on. */
export const COVER_CLEANED_NOTE = 'Cover cleaned of text and logos.'
/** ENG-1442 — a pasted clip's cover: its own captions and graphics stay. */
export const PASTED_COVER_CLEANED_NOTE = 'Cover cleaned of logos and advertising; the clip\'s own captions are kept.'
/** A look needs this much time; with less, the cleaned frame cannot be checked and is not used. */
export const COVER_LOOK_MIN_MS = 10_000
const COVER_LOOK_MAX_MS = 30_000

/** The watch's mask with the boxes a look found (and the faces it must keep). Null: nothing to clean. PURE. */
export function withLook(mask: CoverMask | null, look: CoverLook | null): CoverMask | null {
  // A mark in the poster's own logo corner is theirs: never something to clean (ENG-1322).
  const marks = (look?.marks ?? []).filter((mark) => !inOwnCorner(mask?.ownCorners, mark))
  const merged: CoverMask = {
    bands: [...(mask?.bands ?? [])],
    corners: [...(mask?.corners ?? [])],
    boxes: [
      ...(mask?.boxes ?? []),
      ...marks
        .filter((mark) => (mark.right - mark.left) * (mark.bottom - mark.top) <= MAX_MARK_AREA)
        .map(({ left, top, right, bottom }) => ({ left, top, right, bottom })),
    ],
    keep: [...(mask?.keep ?? []), ...(look?.faces ?? [])],
    ...(mask?.ownCorners?.length ? { ownCorners: mask.ownCorners } : {}),
    ...(mask?.keepOwnWords ? { keepOwnWords: true } : {}),
    ...(mask?.words?.length ? { words: mask.words } : {}),
  }
  return merged.bands.length > 0 || merged.corners.length > 0 || (merged.boxes ?? []).length > 0 ? merged : null
}

function joinCleared(a: CoverMask, b: CoverMask | undefined): CoverMask {
  const key = (band: { top: number; bottom: number }) => `${band.top}:${band.bottom}`
  const bands = [...a.bands, ...(b?.bands ?? []).filter((band) => !a.bands.some((x) => key(x) === key(band)))]
  return { bands, corners: [...new Set([...a.corners, ...(b?.corners ?? [])])] }
}

export interface CheckedCoverResult {
  /** The cleaned frame, used only when a look at it found nothing left to remove. */
  png: Buffer | null
  /** Plain words for the card; null when the frame had nothing to clean. */
  note: string | null
  /** The image model's cost, one entry per call made (null = that call's cost is unknown). */
  attemptCosts: Array<number | null>
  attempts: number
  cleared?: CoverMask
  /** What a look still found on the last cleaned frame. */
  remaining?: CoverMark[]
}

/**
 * ENG-1177 — the cover clean-up, checked by a second pair of eyes. A look at the plain frame finds
 * what must go (with the watch's bands and logo corners) and the faces that must stay; the image
 * model cleans; a look at the cleaned frame must find nothing left. Anything left: ONE more try on
 * the cleaned frame, aimed at what remained. Still something left, or the look could not be made:
 * the plain frame, with an honest note — the cover is never called clean when it is not.
 *
 * `look` makes (and pays for) one look; `editMsLeft` is the time the clean-up may still use.
 */
export async function cleanCheckedCover(params: {
  frame: Buffer
  watchMask: CoverMask | null
  /** ENG-1322 — the poster's own logo corners: kept on the cover, never cleaned or counted as left. */
  ownCorners?: readonly OwnLogoCorner[]
  /** ENG-1442 — a pasted clip: its added words and graphics are kept, never cleaned or counted as left. */
  keepOwnWords?: boolean
  faces: readonly KeepClearBand[]
  look: (png: Buffer, timeoutMs: number) => Promise<CoverLook | null>
  editMsLeft: () => number
  minEditMs: number
  maxEditMs: number
  workspaceId: string
  planItemId?: string | null
  imageGen?: typeof callOpenRouterImageGen
}): Promise<CheckedCoverResult> {
  const attemptCosts: Array<number | null> = []
  let attempts = 0
  const lookMs = () => Math.min(COVER_LOOK_MAX_MS, params.editMsLeft())
  const result = (fields: Partial<CheckedCoverResult> & { note: string | null }): CheckedCoverResult => ({
    png: null, attemptCosts, attempts, ...fields,
  })
  const remainedNote = (marks: readonly CoverMark[]) => `Cover not cleaned: ${describeMarks(marks)} remained, so the plain frame is used.`
  const uncheckedNote = 'Cover not cleaned: the cleaned cover could not be checked, so the plain frame is used.'

  const before = lookMs() >= COVER_LOOK_MIN_MS ? await params.look(params.frame, lookMs()) : null
  const ownCorners = [...new Set(params.ownCorners ?? [])]
  const kept = (mark: CoverMark) => inOwnCorner(ownCorners, mark) || (params.keepOwnWords === true && (mark.kind === 'overlay_text' || mark.kind === 'score_graphic'))
  const own = (look: CoverLook | null): CoverLook | null => look && { ...look, marks: look.marks.filter((mark) => !kept(mark)) }
  const words = (look: CoverLook | null): CoverBox[] => params.keepOwnWords
    ? (look?.marks ?? []).filter((mark) => mark.kind === 'overlay_text' || mark.kind === 'score_graphic').map(({ left, top, right, bottom }) => ({ left, top, right, bottom }))
    : []
  const withWords = (m: CoverMask | null, look: CoverLook | null): CoverMask | null => m && params.keepOwnWords
    ? { ...m, keepOwnWords: true, words: [...(m.words ?? []), ...words(look)] }
    : m
  const watched: CoverMask | null = ownCorners.length ? { bands: [], corners: [], ...params.watchMask, ownCorners } : params.watchMask
  let mask = withWords(withLook(watched, own(before)), before)
  if (!mask) {
    // Nothing to clean — unless nobody could tell (a failed look, or a reply naming marks unreadably).
    const seen = own(before)
    if (seen && seen.marks.length > 0) return result({ note: `Cover not cleaned: ${describeMarks(seen.marks)} covered too much of the frame to remove safely.` })
    return result({ note: before && before.unreadable === 0 ? null : 'The cover could not be checked for text or advertising, so it was not cleaned.' })
  }

  let current = params.frame
  let cleared: CoverMask = { bands: [], corners: [] }
  let remaining: CoverMark[] = []
  while (attempts < 2) {
    // Room for the edit AND the look that checks it.
    const editMs = Math.min(params.maxEditMs, params.editMsLeft() - COVER_LOOK_MIN_MS)
    if (editMs < params.minEditMs) {
      return attempts === 0
        ? result({ note: 'There was no time to clean the cover, so the plain frame is used.' })
        : result({ note: remainedNote(remaining), remaining })
    }
    attempts += 1
    const cleaned = await cleanCoverFrame({
      frame: current, mask, faces: params.faces, timeoutMs: editMs,
      workspaceId: params.workspaceId, planItemId: params.planItemId, imageGen: params.imageGen,
    })
    if (cleaned.called) attemptCosts.push(cleaned.costUsd)
    // Refused (a face changed, more than the marks changed, nothing removed) or failed: its reason —
    // on the second try, that the first left something.
    if (!cleaned.png) {
      return attempts > 1 ? result({ note: remainedNote(remaining), remaining }) : result({ note: cleaned.note })
    }
    current = cleaned.png
    cleared = joinCleared(cleared, cleaned.cleared)
    const looked = lookMs() >= COVER_LOOK_MIN_MS ? await params.look(current, lookMs()) : null
    const after = own(looked)
    if (!after) return result({ note: uncheckedNote })
    // Clean ONLY when the look named nothing at all: a mark it named unreadably is not "nothing".
    if (after.marks.length === 0) return after.unreadable === 0 ? result({ png: current, note: COVER_CLEANED_NOTE, cleared }) : result({ note: uncheckedNote })
    remaining = after.marks
    // The second try: the cleaned frame, aimed at what is left too (faces still kept).
    mask = withWords(withLook(mask, after), looked) ?? mask
  }
  return result({ note: remainedNote(remaining), remaining })
}

/** A short clip of one still with silent sound, so the reel renderer can draw the brand layer on it. */
export async function stillToClip(pngPath: string, outPath: string, seconds: number, timeoutMs = 30_000): Promise<void> {
  const binary = ffmpegBinaryPath()
  if (!binary) throw new Error('ffmpeg is not available')
  await execFileAsync(binary, [
    '-hide_banner', '-nostdin', '-y',
    '-loop', '1', '-framerate', '30', '-i', pngPath,
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
    '-t', seconds.toFixed(2), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-shortest', outPath,
  ], { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 })
}
