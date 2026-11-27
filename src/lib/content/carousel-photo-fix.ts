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
import { z } from 'zod'
import sharp from 'sharp'
import { callGeminiImageGen } from '@/lib/ai/gemini-image'
import { GEMINI_EDIT_RATIOS, nearestAspectRatio } from '@/lib/ai/image-edit-fallback'
import { callOpenRouterVisionWithFinishReason, GEMINI_FLASH_MODEL, parseAIResponse } from '@/lib/ai/openrouter'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { PhotoDeskCheck } from '@/lib/content/carousel-photo-desk'
import { GATE_CODES_ON_SCORE, SOURCE_PHOTO_WATERMARKED, type CarouselImageMatchResult } from '@/lib/content/carousel-image-matcher'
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
        return { ...score, reasonCodes: [...kept, ...carried.filter((code) => !kept.includes(code))] }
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
