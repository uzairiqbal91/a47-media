/**
 * ENG-2445 (carousel pictures, phase 3) — a real photo the desk turned down only for what can be mended is mended with
 * Gemini, not thrown away: an outlet's headline, logo or watermark printed on it is removed ("clean"), and a photo too
 * small for its slide is enlarged to 2K ("upscale"). A clean is made at 2K too, so it enlarges as it cleans.
 *
 * Gemini redraws the whole picture (the 27 Nov test), so every edit is checked against the original before it is used:
 * the same photograph, every face unchanged, nothing real added or taken away. An edit that fails, or that cannot be
 * checked, is thrown away and the slide goes on as if it had never been tried. Neither recipe gets a label (Andre,
 * 27 Nov: "Upscale + face check, no label"); the slide's credit still names the outlet the photo came from.
 *
 * A stock agency's watermark (Getty, Shutterstock, …) is never removed: that photo is licensed, not ours to clean.
 */
import { createHash } from 'node:crypto'
import { z } from 'zod'
import sharp from 'sharp'
import { callGeminiImageGen } from '@/lib/ai/gemini-image'
import { GEMINI_EDIT_RATIOS, nearestAspectRatio } from '@/lib/ai/image-edit-fallback'
import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { PhotoDeskCheck } from '@/lib/content/carousel-photo-desk'
import type { PhotoExtender } from '@/lib/content/carousel-photo-window'
import { GATE_CODES_ON_SCORE, SOURCE_PHOTO_WATERMARKED, withArticlePageFloor, type CarouselImageMatchResult } from '@/lib/content/carousel-image-matcher'
import { ARTICLE_PAGE_NAMES_PERSON } from '@/lib/content/carousel-subject-requirement'
export { watermarkCleanable } from '@/lib/content/carousel-image-matcher'

export type PhotoFixRecipe = 'clean' | 'upscale'

/** The id a mended photo is pooled under: its original's, with this after it. */
export const FIXED_PHOTO_ID_SUFFIX = '-fixed'

/**
 * The clean names the printed text the matcher read on the photo (`overlayText`): the 27 Nov test of a general "remove
 * all text" prompt also erased the album title on the cassette Sen holds — real text, part of the scene.
 */
export function cleanPrompt(overlayText: string | undefined): string {
  const named = overlayText?.trim() ? `: "${overlayText.trim().slice(0, 300).replace(/"/g, "'")}", with any banner, bar or box behind it` : ' (a headline, caption bar, logo, web address or watermark)'
  return `Remove only the text and graphics that were added on top of this photograph afterwards${named}. `
    + 'Fill those areas with what would naturally be behind them. Keep every piece of text that is physically part of the scene '
    + '(signs, labels, packaging, album and cassette covers, clothing, screens) exactly as it is. Keep everything else exactly the '
    + 'same: same framing, same people, same faces, same expressions, same colours. Output the photograph only.'
}

export const UPSCALE_PROMPT = 'Upscale this photo to high resolution. Output the exact same photograph: same framing, same composition, '
  + 'same people, same faces, same expressions, same colours. Do not add, remove, move or redraw anything. '
  + 'Only restore fine detail and remove compression artefacts.'

/** ENG-2445 — the image model the mends use: Nano Banana Flash at 2K answered in 16–29 s (Pro took 57–144 s to clean). */
export const PHOTO_FIX_MODEL = 'nano-banana-flash' as const

/** ENG-2445 — the code a placed mended photo carries on its slide's record (no label on the slide: Andre, 27 Nov). */
export const PHOTO_FIX_REASON_CODES: Record<PhotoFixRecipe, string> = { clean: 'photo_cleaned_by_ai', upscale: 'photo_upscaled_by_ai' }

/**
 * ENG-2445 — the match as if every cleanable mark were gone: each pair refused only for one (`ifCleaned` on its gate)
 * takes the subject gate's verdict without it, its photo reads unmarked, the watermark code leaves its score, and a passed
 * verdict's codes the desk reads (a portrait standing in, a page portrait) join it, as `gateAndAssign` copies them.
 * What the fix round deals on to see what a clean would win; never placed from. PURE.
 */
export function withPhotosCleaned(match: CarouselImageMatchResult): { match: CarouselImageMatchResult; cleanable: Set<string> } {
  const cleanable = new Set(match.gateResults.filter((gate) => gate.ifCleaned).map((gate) => gate.candidateId))
  if (cleanable.size === 0) return { match, cleanable }
  const editorial = new Map(match.analyses.map((analysis) => [analysis.candidateId, analysis.editorialPhoto]))
  const cleanedGate = new Map(match.gateResults.filter((gate) => gate.ifCleaned).map((gate) => [`${gate.slidePosition}:${gate.candidateId}`, gate.ifCleaned!]))
  return {
    cleanable,
    match: {
      ...match,
      gateResults: match.gateResults.map((gate) => (gate.ifCleaned ? { ...gate, passed: gate.ifCleaned.passed, reasonCodes: [...gate.ifCleaned.reasonCodes] } : gate)),
      analyses: match.analyses.map((analysis) => (cleanable.has(analysis.candidateId) ? { ...analysis, watermarked: false } : analysis)),
      scores: match.scores.map((score) => {
        if (!cleanable.has(score.candidateId)) return score
        const cleaned = cleanedGate.get(`${score.slidePosition}:${score.candidateId}`)
        const carried = cleaned?.passed ? GATE_CODES_ON_SCORE.filter((code) => cleaned.reasonCodes.includes(code)) : []
        const kept = score.reasonCodes.filter((code) => code !== SOURCE_PHOTO_WATERMARKED)
        const next = { ...score, reasonCodes: [...kept, ...carried.filter((code) => !kept.includes(code))] }
        // ENG-2478 — the story's own article photo its page names: raised to the bar, as `gateAndAssign` raises it.
        if (carried.includes(ARTICLE_PAGE_NAMES_PERSON)) withArticlePageFloor(next, editorial.get(score.candidateId) !== false || score.ownMaterial === true)
        return next
      }),
    },
  }
}

/** The checks a mend can answer: the photo's size and its softness once enlarged (and, by a clean, its watermark). */
const MENDABLE_CHECKS: ReadonlySet<PhotoDeskCheck> = new Set(['size', 'sharpness'])

export interface FixablePhoto {
  slide: number
  candidateId: string
  recipe: PhotoFixRecipe
  score: number
  /** A clean: the printed text the matcher read on the photo, named in the prompt. */
  overlayText?: string
  /** Review of #2881 — the original failed the desk for softness: its mend is still held to the sharpness bar. */
  soft?: boolean
}

/**
 * ENG-2445 — which photos to mend for the slides still without one: per slide, the best-scored photo whose desk verdict
 * fails only on size or softness, or one that passes every check once its cleanable watermark is gone (`cleanable`: the
 * verdicts were taken as if it were). One photo a slide, never one photo twice, at most `max`. PURE.
 */
export function pickFixablePhotos(params: {
  verdicts: ReadonlyArray<{ slidePosition: number; candidateId: string; pass: boolean; failed: readonly PhotoDeskCheck[] }>
  /** The slides still without a photo, in the order they are served. */
  bare: readonly number[]
  /** The photos whose only gate refusal is a cleanable watermark. */
  cleanable: ReadonlySet<string>
  scoreOf: (slide: number, candidateId: string) => number
  /** False for a photo that may not be mended (the operator's own, one already mended). */
  mendable: (candidateId: string) => boolean
  /** The printed text the matcher read on a photo (named in a clean's prompt). */
  overlayTextOf?: (candidateId: string) => string | undefined
  max: number
}): FixablePhoto[] {
  const picks: FixablePhoto[] = []
  const used = new Set<string>()
  for (const slide of params.bare) {
    if (picks.length >= params.max) break
    const options = params.verdicts
      .filter((verdict) => verdict.slidePosition === slide && !used.has(verdict.candidateId) && params.mendable(verdict.candidateId))
      .filter((verdict) => verdict.failed.every((check) => MENDABLE_CHECKS.has(check))
        && (verdict.failed.length > 0 || params.cleanable.has(verdict.candidateId)))
      .map((verdict) => ({
        slide,
        candidateId: verdict.candidateId,
        recipe: (params.cleanable.has(verdict.candidateId) ? 'clean' : 'upscale') as PhotoFixRecipe,
        score: params.scoreOf(slide, verdict.candidateId),
        ...(verdict.failed.includes('sharpness') ? { soft: true } : {}),
        ...(params.cleanable.has(verdict.candidateId) && params.overlayTextOf?.(verdict.candidateId) ? { overlayText: params.overlayTextOf(verdict.candidateId) } : {}),
      }))
      .sort((a, b) => b.score - a.score)
    const best = options[0]
    if (!best) continue
    picks.push(best)
    used.add(best.candidateId)
  }
  return picks
}

const EDIT_CHECK_SYSTEM = `You check an AI edit of a news photo. Photo A is the original. Photo B is the edited copy: it should
only have text, logos or watermarks printed on top removed, and be enlarged. Answer with JSON only:
{"same_photo":true|false,"faces":"unchanged"|"changed"|"none","scene_changed":true|false,"rationale":"one short sentence"}
- same_photo: true when B is the same photograph as A (the same shot and moment, the same framing give or take a small crop).
- faces: "none" when A shows no face clearly. "unchanged" only when every clearly visible face in B is the same person with
  the same features, age and expression as in A. "changed" when any face in B looks different, older or younger, has other
  features or another expression, or is missing. When you are not sure, answer "changed".
- scene_changed: true when B adds or removes a real person, object or part of the scene, changes what someone is doing,
  or removes or changes text that is physically in the scene (a sign, a label, a cover, a screen). Text, logos, banners
  and watermarks printed on top of the photo afterwards do not count.`

const editCheckSchema = z.object({
  same_photo: z.boolean(),
  faces: z.enum(['unchanged', 'changed', 'none']),
  scene_changed: z.boolean(),
  rationale: z.string().optional(),
})

export type EditCheck = z.infer<typeof editCheckSchema>

/** True when the edit may be used: the same photograph, no face changed, nothing real added or taken away. PURE. */
export function editCheckPasses(check: EditCheck): boolean {
  return check.same_photo && check.faces !== 'changed' && !check.scene_changed
}

async function checkJpeg(bytes: Buffer): Promise<string> {
  const jpeg = await sharp(bytes).rotate().resize(1024, 1024, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
  return jpeg.toString('base64')
}

/** One small vision call: does the edit keep the photograph, and every face in it? Null when it gave no usable answer. */
export async function checkPhotoEdit(params: { original: Buffer; edited: Buffer; timeoutMs: number; attribution?: CostAttribution }): Promise<EditCheck | null> {
  const [a, b] = await Promise.all([checkJpeg(params.original), checkJpeg(params.edited)])
  const completion = await callOpenRouterVisionWithFinishReason(
    EDIT_CHECK_SYSTEM,
    [{ base64: a, mimeType: 'image/jpeg', label: 'Photo A (original):' }, { base64: b, mimeType: 'image/jpeg', label: 'Photo B (edited):' }],
    'Is Photo B the same photograph as Photo A, with every face unchanged and nothing real added or removed?',
    { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 1024, timeout: params.timeoutMs, responseFormat: { type: 'json_object' }, tag: 'carousel.photo-fix.check', attribution: params.attribution },
  )
  const reply = editCheckSchema.safeParse(parseAIResponse(completion.content))
  return reply.success ? reply.data : null
}

export type PhotoFixOutcome =
  | { status: 'fixed'; bytes: Buffer; width: number; height: number; ms: number; check: EditCheck }
  | { status: 'refused'; reason: 'edit_changed_photo'; ms: number; check: EditCheck }
  | { status: 'failed'; reason: string; ms: number }

/** A pixel this close (summed RGB difference) to a bar's colour is the bar. */
const BAR_COLOUR_DISTANCE = 40
/** A row or column is bar when this share of its pixels is the bar's colour (a page number printed on a bar is tolerated). */
const BAR_SHARE = 0.96

/**
 * ENG-2445 — how deep the plain bars an outlet put round a photo run on each side, in pixels: a side is bar while its
 * whole column (or row) is the corner's colour, give or take a little printing on it. PURE.
 */
export function plainBarDepths(raw: Buffer, width: number, height: number): { left: number; right: number; top: number; bottom: number } {
  const at = (x: number, y: number) => (y * width + x) * 3
  const near = (offset: number, colour: number[]) => Math.abs(raw[offset] - colour[0]) + Math.abs(raw[offset + 1] - colour[1]) + Math.abs(raw[offset + 2] - colour[2]) <= BAR_COLOUR_DISTANCE
  const colourAt = (x: number, y: number) => { const o = at(x, y); return [raw[o], raw[o + 1], raw[o + 2]] }
  const columnIsBar = (x: number, colour: number[]) => {
    let hits = 0
    for (let y = 0; y < height; y++) if (near(at(x, y), colour)) hits++
    return hits >= height * BAR_SHARE
  }
  const rowIsBar = (y: number, colour: number[]) => {
    let hits = 0
    for (let x = 0; x < width; x++) if (near(at(x, y), colour)) hits++
    return hits >= width * BAR_SHARE
  }
  const columnShare = (x: number, colour: number[]) => {
    let hits = 0
    for (let y = 0; y < height; y++) if (near(at(x, y), colour)) hits++
    return hits / height
  }
  const rowShare = (y: number, colour: number[]) => {
    let hits = 0
    for (let x = 0; x < width; x++) if (near(at(x, y), colour)) hits++
    return hits / width
  }
  // Review — a bar ends at a sharp edge: the first line past it is mostly the photo, not the bar's colour (a plain
  // studio wall fades into the sitter and is never cut).
  const depth = (count: number, isBar: (index: number) => boolean, shareAt: (index: number) => number) => {
    let n = 0
    while (n < count && isBar(n)) n++
    return n < count && shareAt(n) < 0.5 ? n : 0
  }
  const leftColour = colourAt(0, Math.floor(height / 2))
  const rightColour = colourAt(width - 1, Math.floor(height / 2))
  const topColour = colourAt(Math.floor(width / 2), 0)
  const bottomColour = colourAt(Math.floor(width / 2), height - 1)
  return {
    left: depth(width, (x) => columnIsBar(x, leftColour), (x) => columnShare(x, leftColour)),
    right: depth(width, (x) => columnIsBar(width - 1 - x, rightColour), (x) => columnShare(width - 1 - x, rightColour)),
    top: depth(height, (y) => rowIsBar(y, topColour), (y) => rowShare(y, topColour)),
    bottom: depth(height, (y) => rowIsBar(height - 1 - y, bottomColour), (y) => rowShare(height - 1 - y, bottomColour)),
  }
}

/**
 * The photo without the plain bars an outlet put round it (a pillarbox or letterbox: Sen's photo on red bars): the clean
 * read them as overlay and Gemini painted in a scene that was never there. Only bars on two opposite sides are cut (not
 * always even: Sen's photo sat off-centre), so a portrait on a plain studio wall keeps its headroom.
 */
async function withoutPlainBorders(jpeg: Buffer): Promise<{ data: Buffer; info: { width: number; height: number } }> {
  const whole = await sharp(jpeg).toBuffer({ resolveWithObject: true })
  const { data, info } = await sharp(jpeg).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const W = info.width
  const H = info.height
  const bars = plainBarDepths(data, W, H)
  const pillarbox = bars.left > W * 0.03 && bars.right > W * 0.03
  const letterbox = bars.top > H * 0.03 && bars.bottom > H * 0.03
  const cut = {
    left: pillarbox ? bars.left : 0,
    right: pillarbox ? bars.right : 0,
    top: letterbox ? bars.top : 0,
    bottom: letterbox ? bars.bottom : 0,
  }
  const w = W - cut.left - cut.right
  const h = H - cut.top - cut.bottom
  if ((!pillarbox && !letterbox) || w < W * 0.3 || h < H * 0.3) return whole
  return sharp(jpeg).extract({ left: cut.left, top: cut.top, width: w, height: h }).jpeg({ quality: 95 }).toBuffer({ resolveWithObject: true })
}

/** Gemini's picture cut back to the original's shape (it answers in the nearest ratio it has), as a JPEG. */
async function toOriginalShape(edited: Buffer, width: number, height: number): Promise<{ bytes: Buffer; width: number; height: number }> {
  const meta = await sharp(edited).metadata()
  const ew = meta.width ?? 0
  const eh = meta.height ?? 0
  if (!ew || !eh) throw new Error('edit_unreadable')
  const ratio = width / height
  const cropW = Math.min(ew, Math.round(eh * ratio))
  const cropH = Math.min(eh, Math.round(ew / ratio))
  const bytes = await sharp(edited)
    .extract({ left: Math.floor((ew - cropW) / 2), top: Math.floor((eh - cropH) / 2), width: cropW, height: cropH })
    .jpeg({ quality: 90 })
    .toBuffer()
  return { bytes, width: cropW, height: cropH }
}

export interface PhotoFixDeps {
  edit: typeof callGeminiImageGen
  check: typeof checkPhotoEdit
}

const realDeps: PhotoFixDeps = { edit: callGeminiImageGen, check: checkPhotoEdit }

/** The check's own time limit, inside the mend's. */
const EDIT_CHECK_MS = 25_000

/**
 * ENG-2445 — mend one photo: Gemini Nano Banana Flash at 2K with the recipe's prompt (a clean first loses its plain bars), the result cut back to the photo's
 * own shape, then {@link checkPhotoEdit}. Never throws: a failed or unchecked edit is `failed`, a changed one `refused`.
 */
export async function fixPhoto(params: {
  bytes: Buffer
  recipe: PhotoFixRecipe
  /** A clean: the printed text to remove, as the matcher read it. */
  overlayText?: string
  /** Epoch ms the mend must be done by. */
  deadlineAt: number
  attribution?: CostAttribution
  signal?: AbortSignal
  deps?: PhotoFixDeps
}): Promise<PhotoFixOutcome> {
  const deps = params.deps ?? realDeps
  const startedAt = Date.now()
  const elapsed = () => Date.now() - startedAt
  try {
    const upright = await sharp(params.bytes).rotate().jpeg({ quality: 95 }).toBuffer()
    // Review — only a clean loses bars: an enlargement keeps the photo's framing whole.
    const original = params.recipe === 'clean' ? await withoutPlainBorders(upright) : await sharp(upright).toBuffer({ resolveWithObject: true })
    const { width, height } = original.info
    const editMs = params.deadlineAt - Date.now() - EDIT_CHECK_MS
    if (editMs < 20_000) return { status: 'failed', reason: 'no_time_left', ms: elapsed() }
    const prompt = params.recipe === 'clean' ? cleanPrompt(params.overlayText) : UPSCALE_PROMPT
    const edited = await deps.edit(prompt, {
      model: PHOTO_FIX_MODEL,
      aspectRatio: nearestAspectRatio(width, height, GEMINI_EDIT_RATIOS),
      imageSize: '2K',
      referenceImageBase64s: [{ base64: original.data.toString('base64'), mimeType: 'image/jpeg' }],
      timeoutMs: editMs,
      maxRetries: 1,
      ...(params.signal ? { signal: params.signal } : {}),
      ...(params.attribution ? { attribution: params.attribution } : {}),
    })
    const shaped = await toOriginalShape(Buffer.from(edited.base64Data, 'base64'), width, height)
    const checkMs = Math.min(EDIT_CHECK_MS, params.deadlineAt - Date.now())
    if (checkMs < 3_000) return { status: 'failed', reason: 'no_time_to_check', ms: elapsed() }
    const check = await deps.check({ original: original.data, edited: shaped.bytes, timeoutMs: checkMs, ...(params.attribution ? { attribution: params.attribution } : {}) })
    if (!check) return { status: 'failed', reason: 'check_unreadable', ms: elapsed() }
    if (!editCheckPasses(check)) return { status: 'refused', reason: 'edit_changed_photo', ms: elapsed(), check }
    return { status: 'fixed', ...shaped, ms: elapsed(), check }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { status: 'failed', reason: message.slice(0, 160), ms: elapsed() }
  }
}

// ───────────────────────────── extend ─────────────────────────────

export const EXTEND_PROMPT = 'This image is a real photograph placed in a frame, with flat grey empty areas around it. Extend the '
  + 'photograph outward to fill every grey area, continuing its own background, light and surroundings, so the whole frame '
  + 'looks like one wider photograph. Keep the photograph exactly where it is and exactly as it is. Add no people, no faces, '
  + 'no hands, no text, no logos and no new objects. Output the photograph only.'

/** ENG-2445 — the most windows one render extends (each one Gemini image and one small check). */
export const EXTEND_MAX_PER_RENDER = 3
/** ENG-2445 — an extension is not started with less than this left before the render's deadline. */
export const EXTEND_MIN_LEFT_MS = 180_000
/** ENG-2445 — one extension's own limit (Flash at 2K answered in 14–19 s in tests). */
export const EXTEND_MAX_MS = 45_000
/**
 * ENG-2445 — Gemini must leave the photo where it was put: the mean difference (0–255 a channel) between the photo and
 * the same area of the answer, both read small. 27 Nov: Sen's photo recomposed (zoomed out) would have left seams.
 */
export const EXTEND_MAX_DRIFT = 22

const EXTEND_CHECK_SYSTEM = `You check an AI extension of a news photo. Photo A is the original. Photo B is the same photo with its
surroundings painted on past its edges to fill a wider or taller frame. Answer with JSON only:
{"adds_people":true|false,"adds_text_or_logo":true|false,"looks_natural":true|false,"rationale":"one short sentence"}
- adds_people: true when B shows any person, face, hand or body part that A does not show (a continuation of the same
  person's clothing or arm already in A does not count).
- adds_text_or_logo: true when B shows writing, a sign, a logo or a watermark that A does not show.
- looks_natural: true when B reads as one photograph: no visible seam, no repeated or warped objects, the same light.`

const extendCheckSchema = z.object({
  adds_people: z.boolean(),
  adds_text_or_logo: z.boolean(),
  looks_natural: z.boolean(),
  rationale: z.string().optional(),
})

export type ExtendCheck = z.infer<typeof extendCheckSchema>

/** One small vision call: does the extension add people, writing or a logo, and does it read as one photograph? */
export async function checkPhotoExtension(params: { original: Buffer; extended: Buffer; timeoutMs: number }): Promise<ExtendCheck | null> {
  const [a, b] = await Promise.all([checkJpeg(params.original), checkJpeg(params.extended)])
  const completion = await callOpenRouterVisionWithFinishReason(
    EXTEND_CHECK_SYSTEM,
    [{ base64: a, mimeType: 'image/jpeg', label: 'Photo A (original):' }, { base64: b, mimeType: 'image/jpeg', label: 'Photo B (extended):' }],
    'Does Photo B add people, writing or a logo to Photo A, and does it look like one natural photograph?',
    { model: GEMINI_FLASH_MODEL, temperature: 0, maxTokens: 1024, timeout: params.timeoutMs, responseFormat: { type: 'json_object' }, tag: 'carousel.photo-fix.extend-check' },
  )
  const reply = extendCheckSchema.safeParse(parseAIResponse(completion.content))
  return reply.success ? reply.data : null
}

/** How far (0–255, mean per channel) the answer's area at `rect` is from the photo put there, both read 48 × 48 in colour. */
async function photoDrift(answer: Buffer, photo: Buffer, rect: { left: number; top: number; width: number; height: number }): Promise<number> {
  const small = (input: sharp.Sharp) => input.resize(48, 48, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const [a, b] = await Promise.all([small(sharp(answer).extract(rect)), small(sharp(photo))])
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

/**
 * ENG-2445 — where Gemini put the photo in its answer: the scale (`s`, the photo's size there over its size sent; Flash
 * often zooms out) and top-left corner (answer px) where it matches best, and how well (mean difference a channel,
 * 0–255). Searched on small copies (the answer 160 px wide), scales 0.5 to 1.05. PURE but for sharp.
 */
export async function locatePhoto(answer: Buffer, photo: Buffer, expected: { left: number; top: number; width: number; height: number }): Promise<{ s: number; left: number; top: number; drift: number }> {
  const meta = await sharp(answer).metadata()
  const AW = meta.width ?? 1
  const AH = meta.height ?? 1
  const k = 160 / AW
  const sw = 160
  const sh = Math.max(1, Math.round(AH * k))
  const small = await sharp(answer).resize(sw, sh, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  const G = 12
  const probes = await sharp(photo).resize(G, G, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  // Review — only near where the photo was put: its centre within a quarter of the answer of the place sent (a zoom
  // keeps the centre roughly still), so a plain photo never matches a stretch of painted sky or wall instead.
  const cx = (expected.left + expected.width / 2) * k
  const cy = (expected.top + expected.height / 2) * k
  const reach = { x: sw / 4, y: sh / 4 }
  const driftAt = (s: number, x: number, y: number): number => {
    const tw = expected.width * s * k
    const th = expected.height * s * k
    let sum = 0
    for (let gy = 0; gy < G; gy++) {
      const py = Math.min(sh - 1, Math.max(0, Math.round(y + ((gy + 0.5) * th) / G)))
      for (let gx = 0; gx < G; gx++) {
        const px = Math.min(sw - 1, Math.max(0, Math.round(x + ((gx + 0.5) * tw) / G)))
        const a = (py * sw + px) * 3
        const b = (gy * G + gx) * 3
        sum += Math.abs(small[a] - probes[b]) + Math.abs(small[a + 1] - probes[b + 1]) + Math.abs(small[a + 2] - probes[b + 2])
      }
    }
    return sum / (G * G * 3)
  }
  let best = { s: 1, x: expected.left * k, y: expected.top * k, drift: Number.POSITIVE_INFINITY }
  const search = (scales: number[], xs: (s: number) => number[], ys: (s: number) => number[]) => {
    for (const s of scales) {
      const tw = expected.width * s * k
      const th = expected.height * s * k
      if (tw < 6 || th < 6 || tw > sw || th > sh) continue
      for (const y of ys(s)) for (const x of xs(s)) {
        if (x < 0 || y < 0 || x + tw > sw || y + th > sh) continue
        const drift = driftAt(s, x, y)
        if (drift < best.drift) best = { s, x, y, drift }
      }
    }
  }
  const range = (from: number, to: number, step: number) => Array.from({ length: Math.max(0, Math.floor((to - from) / step) + 1) }, (_, i) => from + i * step)
  // Coarse: every 0.05 of scale, every 2 px; then fine round the best: every 0.0125, every px.
  search(range(0.5, 1.05, 0.05),
    (s) => range(Math.round(cx - reach.x - (expected.width * s * k) / 2), Math.round(cx + reach.x - (expected.width * s * k) / 2), 2),
    (s) => range(Math.round(cy - reach.y - (expected.height * s * k) / 2), Math.round(cy + reach.y - (expected.height * s * k) / 2), 2))
  const coarse = { ...best }
  search(range(coarse.s - 0.05, coarse.s + 0.05, 0.0125), () => range(coarse.x - 2, coarse.x + 2, 1), () => range(coarse.y - 2, coarse.y + 2, 1))
  return { s: best.s, left: best.x / k, top: best.y / k, drift: best.drift }
}

/** ENG-2445 — how far in from the photo's edge it is blended into its extension (a share of its shorter side; 6–24 px). */
export const EXTEND_EDGE_BLEND = 0.03

/**
 * The photo with an alpha ramp on each edge that meets its extension (never on one at the window's own edge), so the
 * two meet without a line (27 Nov: the check saw a seam where a real wall met its painted continuation). Only that thin
 * band blends; the rest of the photo is its own pixels.
 */
async function withSoftEdges(photo: Buffer, rect: { left: number; top: number; width: number; height: number }, width: number, height: number): Promise<Buffer> {
  const band = Math.max(6, Math.min(24, Math.round(Math.min(rect.width, rect.height) * EXTEND_EDGE_BLEND)))
  const open = { left: rect.left > 0, top: rect.top > 0, right: rect.left + rect.width < width, bottom: rect.top + rect.height < height }
  const alpha = Buffer.alloc(rect.width * rect.height)
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      let a = 1
      if (open.left) a = Math.min(a, (x + 0.5) / band)
      if (open.right) a = Math.min(a, (rect.width - x - 0.5) / band)
      if (open.top) a = Math.min(a, (y + 0.5) / band)
      if (open.bottom) a = Math.min(a, (rect.height - y - 0.5) / band)
      alpha[y * rect.width + x] = Math.round(255 * Math.max(0, Math.min(1, a)))
    }
  }
  const rgb = await sharp(photo).resize(rect.width, rect.height, { fit: 'fill' }).removeAlpha().raw().toBuffer()
  return sharp(rgb, { raw: { width: rect.width, height: rect.height, channels: 3 } })
    .joinChannel(alpha, { raw: { width: rect.width, height: rect.height, channels: 1 } }).png().toBuffer()
}

export interface ExtendAttempt {
  width: number
  height: number
  outcome: 'extended' | 'refused' | 'failed' | 'skipped'
  reason?: string
  ms?: number
}

export interface ExtenderDeps {
  edit: typeof callGeminiImageGen
  check: typeof checkPhotoExtension
}

/**
 * ENG-2445 — the render's extender (`withPhotoExtender`): Nano Banana Flash at 2K fills the grey around the photo; the
 * answer is used only if the photo stayed where it was put ({@link EXTEND_MAX_DRIFT}) and, with the photo's own pixels
 * laid back, one small check finds no person, writing or logo added and one natural photograph. At most
 * {@link EXTEND_MAX_PER_RENDER} windows, never with under {@link EXTEND_MIN_LEFT_MS} left; one photo at one size is
 * extended once (a repaint reuses it). Every attempt is kept in `attempts` for the render's record.
 */
export function createPhotoExtender(params: { deadlineAt?: number; max?: number; deps?: ExtenderDeps }): PhotoExtender & { attempts: ExtendAttempt[] } {
  const deps = params.deps ?? { edit: callGeminiImageGen, check: checkPhotoExtension }
  const max = params.max ?? EXTEND_MAX_PER_RENDER
  const attempts: ExtendAttempt[] = []
  const done = new Map<string, Promise<Buffer | null>>()
  let started = 0
  const extend = async ({ canvas, photo, width, height, rect }: Parameters<PhotoExtender>[0]): Promise<Buffer | null> => {
    const key = `${width}x${height}:${rect.left},${rect.top},${rect.width},${rect.height}:${createHash('sha1').update(photo).digest('hex')}`
    const earlier = done.get(key)
    if (earlier) return earlier
    const work = (async (): Promise<Buffer | null> => {
      const left = params.deadlineAt === undefined ? Number.POSITIVE_INFINITY : params.deadlineAt - Date.now()
      if (started >= max || left < EXTEND_MIN_LEFT_MS) {
        attempts.push({ width, height, outcome: 'skipped', reason: started >= max ? 'max_per_render' : 'no_time_left' })
        return null
      }
      started++
      const startedAt = Date.now()
      const note = (outcome: ExtendAttempt['outcome'], reason?: string) => attempts.push({ width, height, outcome, ...(reason ? { reason } : {}), ms: Date.now() - startedAt })
      try {
        // The canvas is sent in a shape Gemini answers in (the nearest of its ratios, the window centred in it, more grey
        // round it), so its answer is never stretched back to the window: a stretch reads as the photo moving.
        const ratio = nearestAspectRatio(width, height, GEMINI_EDIT_RATIOS)
        const [rw, rh] = ratio.split(':').map(Number)
        const outer = rw / rh >= width / height
          ? { width: Math.round(height * (rw / rh)), height }
          : { width, height: Math.round(width / (rw / rh)) }
        const offset = { left: Math.floor((outer.width - width) / 2), top: Math.floor((outer.height - height) / 2) }
        const sent = await sharp({ create: { ...outer, channels: 3, background: { r: 128, g: 128, b: 128 } } })
          .composite([{ input: canvas, ...offset }]).jpeg({ quality: 95 }).toBuffer()
        const answer = await deps.edit(EXTEND_PROMPT, {
          // Flash: Pro moved or recomposed the photo more often in the 27 Nov tests, and took longer.
          model: PHOTO_FIX_MODEL,
          aspectRatio: ratio,
          imageSize: '2K',
          referenceImageBase64s: [{ base64: sent.toString('base64'), mimeType: 'image/jpeg' }],
          timeoutMs: EXTEND_MAX_MS,
          // One attempt (`maxRetries` counts attempts): three extensions in a row must leave the render its own time.
          maxRetries: 1,
        })
        const whole = await sharp(Buffer.from(answer.base64Data, 'base64')).resize(outer.width, outer.height, { fit: 'fill' }).removeAlpha().png().toBuffer()
        // Where the photo really is in the answer (Flash often zooms out): the answer is scaled back so the photo is its
        // own size again, and the window cut round it. A photo the answer enlarged, or no surround left to cut, refuses.
        const found = await locatePhoto(whole, photo, { left: offset.left + rect.left, top: offset.top + rect.top, width: rect.width, height: rect.height })
        if (found.drift > EXTEND_MAX_DRIFT) { note('refused', `photo_not_found:${Math.round(found.drift)}`); return null }
        const f = 1 / found.s
        const scaled = { width: Math.round(outer.width * f), height: Math.round(outer.height * f) }
        const want = { left: Math.round(found.left * f) - rect.left, top: Math.round(found.top * f) - rect.top }
        // A few pixels over the answer's edge (the search reads it small) is moved back inside; the drift check below
        // still decides. Further over, there is no surround to cut the window from.
        const slack = { x: Math.round(width * 0.03), y: Math.round(height * 0.03) }
        const cut = {
          left: Math.min(Math.max(0, want.left), scaled.width - width),
          top: Math.min(Math.max(0, want.top), scaled.height - height),
          width,
          height,
        }
        if (scaled.width < width || scaled.height < height || Math.abs(cut.left - want.left) > slack.x || Math.abs(cut.top - want.top) > slack.y) {
          note('refused', `surround_short:${found.s.toFixed(2)}`)
          return null
        }
        const sized = await sharp(whole).resize(scaled.width, scaled.height, { fit: 'fill' }).extract(cut).png().toBuffer()
        const drift = await photoDrift(sized, photo, rect)
        if (drift > EXTEND_MAX_DRIFT) { note('refused', `photo_moved:${Math.round(drift)}`); return null }
        const laid = await sharp(sized).composite([{ input: await withSoftEdges(photo, rect, width, height), left: rect.left, top: rect.top }]).png().toBuffer()
        const check = await deps.check({ original: photo, extended: laid, timeoutMs: 20_000 })
        if (!check) { note('failed', 'check_unreadable'); return null }
        if (check.adds_people || check.adds_text_or_logo || !check.looks_natural) {
          note('refused', check.adds_people ? 'adds_people' : check.adds_text_or_logo ? 'adds_text_or_logo' : 'not_natural')
          return null
        }
        note('extended')
        return laid
      } catch (error) {
        note('failed', (error instanceof Error ? error.message : String(error)).slice(0, 120))
        return null
      }
    })()
    done.set(key, work)
    return work
  }
  return Object.assign(extend, { attempts })
}
