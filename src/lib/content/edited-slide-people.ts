import sharp from 'sharp'

import { detectReferenceFaces, type ReferenceFaceBox } from '@/lib/ai/mask-reference-faces'
import { checkGeneratedFigure, type GeneratedFigureCheck } from '@/lib/content/generated-figure-check'
import { probeCarouselSlideMedia } from '@/lib/content/extract-carousel-media-layer'
import { stampAiImageLabel, type AiImageLabelBox } from '@/lib/content/ai-image-label'
import { AI_IMAGE_LABEL_FAILED_CODE, AI_PERSON_LIKENESS_CODE, PERSON_CHECK_CODES } from '@/lib/content/no-photo-picture-subject'

/**
 * ENG-2231 — what a box edit (Fix slides' image edit, or the chat tool's) does about people.
 *
 * The edit tool is an image model: asked for "a verified archival photo of MS Dhoni" (production carousel 92d6da0d,
 * 19 Nov) it cannot fetch one, so it draws one. Andre's rules (21 Nov):
 *  - the edit runs, and an edited slide with NO real photo on it is checked for a figure a reader could take for one
 *    specific person; when it has one, it gets `edited_person_drawn`: flagged in review and held from the unattended
 *    publish (its own held reason, carousel slides and single Graphics alike);
 *  - on a slide that shows a REAL photo, an original face the edit was not aimed at and that is still exactly where it
 *    was is put back as it was (with a review note); a face the edit was aimed at, or moved, is not pasted back (it
 *    would sit on a redrawn head) and is flagged; a face the slide did not have is flagged as drawn;
 *  - a check that cannot run flags the slide too (`edited_person_unchecked`, held the same way): never a silent pass.
 */

/** The edit drew a person: one a reader could take for one specific person, or a face the slide did not have. Held. */
export const EDITED_PERSON_DRAWN_CODE = 'edited_person_drawn'
/** The edited slide's people could not be checked. Held. */
export const EDITED_PERSON_UNCHECKED_CODE = 'edited_person_unchecked'
/** A real photo's face was changed by the edit (the edit was aimed at it, or moved it), so it could not be put back. Held. */
export const EDITED_REAL_FACE_CHANGED_CODE = 'edited_real_face_changed'
/**
 * A real photo's face was put back as it was. Held too: whether the person under it is still the same person cannot be
 * told by a face box (an edit asked to replace him may redraw a new person in the same place), so a person looks.
 */
export const EDITED_FACE_RESTORED_CODE = 'edited_face_restored'
/**
 * ENG-2233 PR B (Andre, 22 Nov: a sketch of the real person is "allowed when asked") — the edit was asked for a
 * sketch or drawing and the person it drew reads as clearly drawn, not photo-like: a review note, never a hold. A
 * photo-like result (or one that cannot be read) stays `edited_person_drawn`, held.
 */
export const EDITED_PERSON_SKETCHED_CODE = 'edited_person_sketched'
/** The codes this check decides for the edited slide: re-decided on every edit, so an edit can also clear them. */
export const EDIT_PEOPLE_CODES: readonly string[] = [EDITED_PERSON_DRAWN_CODE, EDITED_PERSON_UNCHECKED_CODE, EDITED_REAL_FACE_CHANGED_CODE, EDITED_FACE_RESTORED_CODE, EDITED_PERSON_SKETCHED_CODE]

/**
 * ENG-2233 PR B — does an edit instruction ask for a sketch or drawing? Sketch phrasing only ("a sketch of", "as a
 * cartoon", "pencil drawing", "line art of"): bare verbs ("draw attention to", "figures drawn from", "illustrate the
 * point") never count, nor an ask for a photo or a realistic picture.
 */
export function editAsksForSketch(instruction: unknown): boolean {
  if (typeof instruction !== 'string') return false
  if (/\b(?:photo(?:graph)?s?|photoreal(?:istic)?|realistic)\b/i.test(instruction)) return false
  return /\bsketch(?:es|ed)?\b/i.test(instruction)
    || /\b(?:drawing|cartoon|caricature|illustration|line[\s-]*art)\s+of\b/i.test(instruction)
    || /\b(?:as|into)\s+(?:an?\s+)?(?:drawing|cartoon|caricature|illustration|line[\s-]*art)\b/i.test(instruction)
    || /\b(?:pencil|ink|charcoal|hand[\s-]*drawn)\s+(?:sketch|drawing|portrait|illustration)\b/i.test(instruction)
    || /\bhand[\s-]*drawn\b/i.test(instruction)
}
/**
 * ENG-2231 (Andre, 22 Nov: "faces stay exactly as they were, unless the request is about the face itself") — does an
 * edit instruction ask to change a person's face, expression or who they are? "make him smile", "make her look
 * older", "change his expression", "his hair darker", "replace him with Dhoni", "swap the person". A miss keeps
 * today's behaviour (the face is put back); a false hit only holds the slide (`edited_real_face_changed`).
 * Background, colour or text asks ("change the background", "make the headline bigger") never count.
 */
export function editAsksForFaceChange(instruction: unknown): boolean {
  if (typeof instruction !== 'string') return false
  const text = instruction.toLowerCase()
  // "them"/"they" only with a face verb ("make them smile"): "replace them with icons" is about things, not faces.
  const person = String.raw`(?:him|her|he|she|the\s+(?:man|woman|person|people|guy|girl|boy|player|speaker|subject|ceo|minister|official))`
  const who = String.raw`(?:${person}|them|they)`
  // Straight or curly apostrophe ("the man’s face", typed on iOS and macOS).
  const own = String.raw`(?:his|her|their|the\s+(?:man|woman|person|guy|girl|boy|player|speaker|subject)['’]?s?)`
  const facePart = String.raw`(?:face|faces|expression|smile|eyes|nose|mouth|lips|teeth|beard|moustache|mustache|hair|hairstyle|skin|complexion|features|age|look|looks|head|glasses)`
  return new RegExp(String.raw`\bmake\s+${who}\s+(?:smile|smiling|frown|laugh|look\s+(?:older|younger|happier|sad|angry|serious|thinner|heavier)|older|younger|happier|sadder|bald|thinner)\b`).test(text)
    || new RegExp(String.raw`\b(?:change|alter|edit|fix|swap|replace|redo|retouch|smooth|age|de-?age)\s+${own}\s+${facePart}\b`).test(text)
    || new RegExp(String.raw`\b${own}\s+${facePart}\s+(?:darker|lighter|longer|shorter|older|younger|bigger|smaller|different|happier|sadder)\b`).test(text)
    || new RegExp(String.raw`\b(?:replace|swap)\s+${person}\s+(?:with|for)\b`).test(text)
    || new RegExp(String.raw`\bswap\s+(?:out\s+)?the\s+(?:person|man|woman|face|people)\b`).test(text)
    || /\b(?:face[\s-]?swap|change\s+(?:the\s+)?face|different\s+face|new\s+face)\b/.test(text)
}

/**
 * ENG-2273 — codes that say what the slide's picture IS (an AI likeness of a real person; ENG-2385, a portrait), not a check measured on its
 * old pixels: an edit never clears them, on the slide or the deck. Without it the edited slide lost the caption's AI
 * line and its own hold reason (production `28acad74`, 23 Nov).
 */
export const EDIT_KEEPS_SLIDE_CODES: readonly string[] = PERSON_CHECK_CODES

/** Where the check's record is kept on the edited slide's metadata. */
export const EDIT_PEOPLE_CHECK_KEY = 'edit_people_check'
/** The codes the edit itself adds (its own, not inherited), kept on the edit's metadata for stacking. */
export const EDIT_REASON_CODES_KEY = 'edit_reason_codes'

/** A result face is the original face, still in place, when the two boxes overlap this much (intersection over union). */
const SAME_PLACE_MIN_IOU = 0.9
/** ...and a face is (a version of) an original face at all when they overlap this much; below, it is a new face. */
const SAME_FACE_MIN_IOU = 0.5
/** Vision face boxes are approximate: the original is put back over an ellipse grown by this share on each side. */
const FACE_RESTORE_PADDING = 0.15
/** The ellipse's edge is feathered over this share of its smaller side, so no hard seam shows. */
const FACE_RESTORE_FEATHER = 0.08
/**
 * A pixel is put back only where the edit changed it by at most this much (summed RGB difference): a face the edit
 * left alone drifts by a few dozen as the model re-renders it, a repainted background by hundreds. Measured on staging 22 Nov (Huang, grey → blue
 * backdrop): face pixels 14 median, 73 at the 99th percentile; backdrop pixels 349 at the 10th.
 */
const FACE_RESTORE_MAX_DIFF = 150
/**
 * ...and its colour strength (max − min channel) by at most this much: a black-and-white or recoloured edit keeps the
 * brightness close but drains the colour (Huang's face, same staging edit made black and white: 65 at the median,
 * against 4 median / 23 at the 99th percentile for the blue-backdrop edit). The original colour face is never pasted
 * into a recoloured picture.
 */
const FACE_RESTORE_MAX_CHROMA_SHIFT = 40
/**
 * A face is put back only when at least this share of its own box is within that drift; below, the edit redrew, relit
 * or recoloured it, and it is left as the edit made it and flagged (never a mix of the two faces).
 */
const FACE_RESTORE_MIN_KEPT_FACE = 0.95
/**
 * ...and when the face's middle did not shift one way as a whole by more than this (mean per channel): an edit that
 * brightens, darkens, warms or tones the picture moves every pixel alike, a re-render of the same face drifts both
 * ways. The original face is never pasted into a retoned picture.
 */
const FACE_RESTORE_MAX_MEAN_SHIFT = 15
/** The faces are compared after this much blur (sigma, px), so a re-render a pixel or two off still matches. */
const FACE_COMPARE_BLUR_SIGMA = 2
/** A face whose middle is under this many pixels is too small to judge: left as the edit made it. */
const FACE_RESTORE_MIN_MIDDLE_PX = 64

export type EditPeopleRecord = (
  | { mode: 'face_restore'; faces: number; restored: number; new_faces: number; changed_faces: number; figure?: GeneratedFigureCheck['status']; face_change_asked?: true }
  | { mode: 'face_restore'; failed: string }
  | { mode: 'person_check'; status: GeneratedFigureCheck['status']; what?: string; reason?: string }
) & {
  /** ENG-2233 PR B — the edit asked for a sketch, and whether its drawn person reads as a photo (null: unread). */
  sketch_asked?: true
  reads_as_photo?: boolean | null
}

export interface EditPeopleResult {
  png: Buffer
  /** The edited slide's people codes now (empty when it passed). */
  reasonCodes: string[]
  record: EditPeopleRecord
}

/**
 * ENG-2294 — what a label stamped on an edited slide keeps clear of, in the slide's pixels: the boxes, or how to read
 * them off the edited picture (only called when a label is stamped; a failure avoids nothing).
 */
export type EditLabelAvoid = readonly AiImageLabelBox[] | ((png: Buffer) => Promise<readonly AiImageLabelBox[]>)

export interface EditPeopleDeps {
  detectFaces?: (png: Buffer) => Promise<ReferenceFaceBox[]>
  checkFigure?: (png: Buffer, timeoutMs: number) => Promise<GeneratedFigureCheck>
  /** ENG-2233 PR B — would a reader take the edited picture for a photograph? false only when read as drawn artwork; null: not read. */
  readsAsPhoto?: (png: Buffer, timeoutMs: number) => Promise<boolean | null>
}

/** Below this much time the checks are not started: the slide is flagged as unchecked instead. */
export const EDIT_PEOPLE_MIN_BUDGET_MS = 12_000

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** The reason codes of a QA snapshot (or a slide record's list), as strings. */
export function qaReasonCodes(qaSnapshot: unknown): string[] {
  const codes = record(qaSnapshot).reasonCodes
  return Array.isArray(codes) ? codes.filter((code): code is string => typeof code === 'string') : []
}

function slideCodes(slide: unknown): string[] {
  const codes = record(slide).reason_codes
  return Array.isArray(codes) ? codes.filter((code): code is string => typeof code === 'string') : []
}

/**
 * Whether the slide the edit started from SHOWS a real photo: its picture record says real photo, and the photo
 * reached the slide (a template that left it off records `rendered: false`), as photo credits read it, in either the
 * painted shape (`content_asset.asset_type`) or the layered one (`asset.type`). `null` when no record says: unknown.
 */
export function slideShowsRealPhoto(slideMetadata: unknown): boolean | null {
  const slide = record(slideMetadata)
  if (slide.rendered === false || slide.status === 'failed') return false
  const painted = record(slide.content_asset)
  if (typeof painted.asset_type === 'string') return painted.asset_type === 'real_photo' && painted.rendered !== false
  const layered = record(slide.asset)
  if (typeof layered.type === 'string') return layered.type === 'real_photo' && layered.rendered !== false
  return null
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} ran out of time`)), Math.max(0, ms))
    promise.then((value) => { clearTimeout(timer); resolve(value) }, (error) => { clearTimeout(timer); reject(error) })
  })
}

/**
 * The edited slide's reason codes: its people codes re-decided by this edit, and its old codes less any the deck's QA
 * carried (`deckCodes`: holds and blockers measured on the old pixels), so a later edit to another slide never brings
 * them back. A code in `EDIT_KEEPS_SLIDE_CODES` stays. PURE.
 */
export function editedSlideCodes(before: unknown, people: string[], deckCodes: string[] = []): string[] {
  const kept = (code: string) => !EDIT_PEOPLE_CODES.includes(code) && (EDIT_KEEPS_SLIDE_CODES.includes(code) || !deckCodes.includes(code))
  return Array.from(new Set([...slideCodes(before).filter(kept), ...people]))
}

/**
 * The deck's reason codes after an edit to slide `position`: the version's codes that an UNTOUCHED slide still carries
 * on its record (they describe pixels the edit did not change), plus the edit's own. Codes only the edited slide
 * carried, and deck-level codes no slide record carries, go, as every edit's codes always replaced them: an edit made to
 * fix its slide (a headline overflow, a hard-to-read line) clears that slide's codes. A code in `EDIT_KEEPS_SLIDE_CODES`
 * the edited slide's record still carries stays too (ENG-2273). PURE.
 */
export function deckCodesAfterEdit(params: { before: string[]; position: number; slidesAfter: unknown[]; own: string[] }): string[] {
  const isEdited = (slide: unknown) => Number(record(slide).position) === params.position
  const untouched = params.slidesAfter.filter((slide) => !isEdited(slide))
  const edited = params.slidesAfter.filter(isEdited)
  const stays = (code: string) => untouched.some((slide) => slideCodes(slide).includes(code))
    || (EDIT_KEEPS_SLIDE_CODES.includes(code) && edited.some((slide) => slideCodes(slide).includes(code)))
  return Array.from(new Set([...params.before.filter(stays), ...params.own]))
}

function iou(a: ReferenceFaceBox, b: ReferenceFaceBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return 0
  const overlap = width * height
  return overlap / Math.max(1e-6, a.width * a.height + b.width * b.height - overlap)
}

/**
 * Puts each given original face that is still exactly where it was (a result face overlaps it, IoU ≥ 0.9) back from
 * `source` onto `result`, when the edit left it essentially alone (≥ 95% of the face's middle within a re-render's
 * drift, and not shifted one way as a whole): every pixel the edit barely changed, within the face box and a padded
 * ellipse around it, is put back, so the face is the original's and a backdrop the edit repainted keeps the edit. A
 * face that fails that (drawn again, relit, recoloured, retoned) is not patched at all: reported as `redrawn`. A face
 * too small to judge is left as the edit made it. A face the edit
 * removed is not put back. Both pictures are the same size.
 */
export async function restoreOriginalFaces(params: {
  source: Buffer
  result: Buffer
  sourceFaces: ReferenceFaceBox[]
  resultFaces: ReferenceFaceBox[]
}): Promise<{ png: Buffer; restored: number; redrawn: number }> {
  const meta = await sharp(params.result).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  const source = await sharp(params.source).resize(width, height, { fit: 'fill' }).png().toBuffer()
  const kept = params.sourceFaces.filter((face) => params.resultFaces.some((other) => iou(face, other) >= SAME_PLACE_MIN_IOU))
  const ellipseMask = async (w: number, h: number, box: { x: number; y: number; width: number; height: number }, feather: number) => {
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#000"/><defs><filter id="f"><feGaussianBlur stdDeviation="${feather / 2}"/></filter></defs><ellipse cx="${box.x + box.width / 2}" cy="${box.y + box.height / 2}" rx="${Math.max(1, box.width / 2 - feather)}" ry="${Math.max(1, box.height / 2 - feather)}" fill="#fff" filter="url(#f)"/></svg>`)
    // One channel out (sharp's greyscale/threshold can hand back three).
    return sharp(svg).greyscale().extractChannel(0).raw().toBuffer()
  }
  const patches = await Promise.all(kept.map(async (face) => {
    const padX = face.width * FACE_RESTORE_PADDING
    const padY = face.height * FACE_RESTORE_PADDING
    const left = Math.max(0, Math.floor((face.x - padX) * width))
    const top = Math.max(0, Math.floor((face.y - padY) * height))
    const right = Math.min(width, Math.ceil((face.x + face.width + padX) * width))
    const bottom = Math.min(height, Math.ceil((face.y + face.height + padY) * height))
    const boxWidth = right - left
    const boxHeight = bottom - top
    if (boxWidth < 4 || boxHeight < 4) return null
    // The face's own box, in the patch's pixels.
    const inner = { x: face.x * width - left, y: face.y * height - top, width: face.width * width, height: face.height * height }
    const feather = Math.max(1, Math.round(Math.min(boxWidth, boxHeight) * FACE_RESTORE_FEATHER))
    const region = { left, top, width: boxWidth, height: boxHeight }
    const [outerEllipse, innerEllipse, before, after] = await Promise.all([
      ellipseMask(boxWidth, boxHeight, { x: 0, y: 0, width: boxWidth, height: boxHeight }, feather),
      ellipseMask(boxWidth, boxHeight, inner, Math.max(1, Math.round(feather / 2))),
      // sRGB on both sides: a greyscale source would otherwise come back one channel wide.
      sharp(source).extract(region).removeAlpha().toColourspace('srgb').raw().toBuffer(),
      sharp(params.result).extract(region).removeAlpha().toColourspace('srgb').raw().toBuffer(),
    ])
    // Compared on softened copies: an edit model often re-renders the picture a pixel or two off, and a face it left
    // alone must not fail on its sharp edges (eyes, brows, glasses). The ORIGINAL sharp pixels are what goes back.
    const softened = async (png: Buffer) => sharp(png).extract(region).removeAlpha().toColourspace('srgb').blur(FACE_COMPARE_BLUR_SIGMA).raw().toBuffer()
    const [compareBefore, compareAfter] = await Promise.all([softened(source), softened(params.result)])
    // Staging, 22 Nov (Huang on a new blue backdrop): a face the edit left alone still drifts a little when the model
    // re-renders the picture (≤ ~70 summed RGB at the 99th percentile); a repainted backdrop changes a lot (~350).
    const gate = Buffer.alloc(boxWidth * boxHeight)
    // The face's middle (the central 60% of its box, clear of any backdrop a loose box takes in) decides whether the
    // edit kept the face: what share is within the drift, and whether the whole of it shifted one way (a retone).
    const inMiddle = (i: number) => {
      const x = i % boxWidth
      const y = Math.floor(i / boxWidth)
      return x >= inner.x + inner.width * 0.2 && x < inner.x + inner.width * 0.8 && y >= inner.y + inner.height * 0.2 && y < inner.y + inner.height * 0.8
    }
    let middle = 0
    let middleKept = 0
    const shift = [0, 0, 0]
    for (let i = 0; i < gate.length; i++) {
      const b0 = compareBefore[i * 3]
      const b1 = compareBefore[i * 3 + 1]
      const b2 = compareBefore[i * 3 + 2]
      const a0 = compareAfter[i * 3]
      const a1 = compareAfter[i * 3 + 1]
      const a2 = compareAfter[i * 3 + 2]
      const diff = Math.abs(b0 - a0) + Math.abs(b1 - a1) + Math.abs(b2 - a2)
      const chromaBefore = Math.max(b0, b1, b2) - Math.min(b0, b1, b2)
      const chromaAfter = Math.max(a0, a1, a2) - Math.min(a0, a1, a2)
      gate[i] = diff <= FACE_RESTORE_MAX_DIFF && Math.abs(chromaBefore - chromaAfter) <= FACE_RESTORE_MAX_CHROMA_SHIFT ? 255 : 0
      if (inMiddle(i)) {
        middle += 1
        if (gate[i]) middleKept += 1
        shift[0] += a0 - b0
        shift[1] += a1 - b1
        shift[2] += a2 - b2
      }
    }
    // Too small to judge (a distant face in a crowd): left as the edit made it, neither put back nor counted.
    if (middle < FACE_RESTORE_MIN_MIDDLE_PX) return null
    // The edit re-rendered the face (drawn again, relit, recoloured, black and white, or toned the whole picture):
    // never patched back, in part or whole, and reported.
    const retoned = shift.some((total) => Math.abs(total / middle) > FACE_RESTORE_MAX_MEAN_SHIFT)
    if (retoned || middleKept / middle < FACE_RESTORE_MIN_KEPT_FACE) return { redrawn: true as const }
    const raw = { raw: { width: boxWidth, height: boxHeight, channels: 1 as const } }
    const cleaned = await sharp(gate, raw).blur(2.5).threshold(128).extractChannel(0).raw().toBuffer()
    const softGate = await sharp(cleaned, raw).blur(1.2).extractChannel(0).raw().toBuffer()
    const rgba = Buffer.alloc(boxWidth * boxHeight * 4)
    for (let i = 0; i < gate.length; i++) {
      rgba[i * 4] = before[i * 3]
      rgba[i * 4 + 1] = before[i * 3 + 1]
      rgba[i * 4 + 2] = before[i * 3 + 2]
      // Within the ellipses, only what the edit barely changed: the face (≥ 95% of its middle) and the hair around it,
      // never a pixel of a backdrop it repainted.
      rgba[i * 4 + 3] = Math.round((Math.max(innerEllipse[i], outerEllipse[i]) * softGate[i]) / 255)
    }
    const input = await sharp(rgba, { raw: { width: boxWidth, height: boxHeight, channels: 4 } }).png().toBuffer()
    return { input, left, top }
  }))
  const redrawn = patches.filter((patch) => patch !== null && 'redrawn' in patch).length
  const composites = patches.filter((patch): patch is { input: Buffer; left: number; top: number } => patch !== null && !('redrawn' in patch))
  if (composites.length === 0) return { png: params.result, restored: 0, redrawn }
  return { png: await sharp(params.result).composite(composites).png().toBuffer(), restored: composites.length, redrawn }
}

/** The areas the edit was aimed at, normalized 0..1; null when it was aimed at the whole picture. */
export function editTargetBoxes(selection: unknown): ReferenceFaceBox[] | null {
  const value = record(selection)
  const box = (target: Record<string, unknown>): ReferenceFaceBox | null => {
    if (target.type === 'point' && typeof target.x === 'number' && typeof target.y === 'number') {
      // A point marks what is under it: a small box around it.
      return { x: target.x / 1000 - 0.03, y: target.y / 1000 - 0.03, width: 0.06, height: 0.06 }
    }
    if (target.type === 'bbox' && [target.x1, target.y1, target.x2, target.y2].every((n) => typeof n === 'number')) {
      return { x: (target.x1 as number) / 1000, y: (target.y1 as number) / 1000, width: ((target.x2 as number) - (target.x1 as number)) / 1000, height: ((target.y2 as number) - (target.y1 as number)) / 1000 }
    }
    return null
  }
  if (value.type === 'areas' && Array.isArray(value.areas)) {
    return value.areas.map((area) => box(record(record(area).target))).filter((entry): entry is ReferenceFaceBox => entry !== null)
  }
  const single = box(value)
  return single ? [single] : null
}

function intersects(a: ReferenceFaceBox, b: ReferenceFaceBox): boolean {
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y)
}

/**
 * The people rules for one edited slide. Never throws: a check that cannot run flags the slide
 * (`edited_person_unchecked`) and keeps the edit. The calls a timeout gives up on are not aborted (the vision client
 * takes no signal): they finish and are paid for, which is accepted for a check this rare.
 */
/**
 * ENG-2231 PR C review — a real person's face changed because the edit asked for it ("make him smile", "replace him
 * with Dhoni") is an AI-made image of a real person: like every other one it carries the small "AI-generated image"
 * label and `ai_person_likeness` (refused for an API key, the caption's AI line), beside `edited_real_face_changed`.
 * Not in `EDIT_PEOPLE_CODES`: an edit never clears it.
 */
async function labelRequestedFaceChange(result: EditPeopleResult, faceChangeAsked: boolean | undefined, labelAvoid?: EditLabelAvoid): Promise<EditPeopleResult> {
  const record = result.record as { mode: string; changed_faces?: number; new_faces?: number }
  if (!faceChangeAsked || record.mode !== 'face_restore' || ((record.changed_faces ?? 0) === 0 && (record.new_faces ?? 0) === 0)) return result
  // ENG-2294 — clear of the slide's words and logo, as on a painted slide (read only now that a label is stamped).
  const avoid = typeof labelAvoid === 'function' ? await labelAvoid(result.png).catch(() => []) : labelAvoid ?? []
  const label = await stampAiImageLabel(result.png, { avoid }).catch(() => ({ png: result.png, stamped: false as const }))
  return {
    ...result,
    png: label.stamped ? label.png : result.png,
    reasonCodes: Array.from(new Set([...result.reasonCodes, AI_PERSON_LIKENESS_CODE, ...(label.stamped ? [] : [AI_IMAGE_LABEL_FAILED_CODE])])),
  }
}

export async function checkEditedSlidePeople(params: {
  sourceSlide: unknown
  /** The slide before the edit, at the edited picture's size; null when it could not be read (only a real photo slide needs it). */
  sourcePng: Buffer | null
  resultPng: Buffer
  /** What the edit was aimed at (its selection); a face inside it is never pasted back. */
  selection?: unknown
  deps?: EditPeopleDeps
  /** How long the checks may take (default 60 s); below `EDIT_PEOPLE_MIN_BUDGET_MS` none is started. */
  budgetMs?: number
  /** ENG-1141 — the workspace the face scans are spent on. */
  attribution?: { workspaceId?: string | null; publisherId?: string | null }
  /** ENG-2233 PR B — the edit asked for a sketch or drawing (`editAsksForSketch`). */
  sketchAsked?: boolean
  /** ENG-2231 — the edit asked to change a person's face (`editAsksForFaceChange`): no face is put back. */
  faceChangeAsked?: boolean
  /** ENG-2294 — the slide's words and logo, in pixels, for an "AI-generated image" label to keep clear of. */
  labelAvoid?: EditLabelAvoid
}): Promise<EditPeopleResult> {
  const startedAt = Date.now()
  const checked = await labelRequestedFaceChange(await checkEditedSlidePeopleAsDrawn(params), params.faceChangeAsked, params.labelAvoid)
  // ENG-2233 PR B — a person drawn because the edit asked for a sketch, on a slide with no real photo: a note when
  // the result reads as drawn artwork. A real photo's slide, a photo-like or unread result, or no time: still held.
  if (!params.sketchAsked || checked.record.mode !== 'person_check' || !checked.reasonCodes.includes(EDITED_PERSON_DRAWN_CODE)) return checked
  const leftMs = (params.budgetMs ?? 60_000) - (Date.now() - startedAt)
  if (leftMs < 5_000) return { ...checked, record: { ...checked.record, sketch_asked: true as const, reads_as_photo: null } }
  const readsAsPhoto = params.deps?.readsAsPhoto
    ?? ((png: Buffer, timeoutMs: number) => probeCarouselSlideMedia(png, {
      timeoutMs,
      ...(params.attribution?.workspaceId ? { attribution: { workspaceId: params.attribution.workspaceId } } : {}),
    }).then((probe) => (probe.status !== 'found' ? null : !(probe.mediaType === 'generated_illustration' && probe.photoreal === false))))
  const photoLike = await withTimeout(readsAsPhoto(checked.png, Math.min(20_000, leftMs)), Math.min(21_000, leftMs), 'sketch read').catch(() => null)
  const sketch = photoLike === false
  return {
    ...checked,
    reasonCodes: sketch ? checked.reasonCodes.map((code) => (code === EDITED_PERSON_DRAWN_CODE ? EDITED_PERSON_SKETCHED_CODE : code)) : checked.reasonCodes,
    record: { ...checked.record, sketch_asked: true as const, reads_as_photo: photoLike },
  }
}

async function checkEditedSlidePeopleAsDrawn(params: Parameters<typeof checkEditedSlidePeople>[0]): Promise<EditPeopleResult> {
  const startedAt = Date.now()
  const budgetMs = params.budgetMs ?? 60_000
  const leftMs = () => budgetMs - (Date.now() - startedAt)
  const detectFaces = params.deps?.detectFaces
    ?? ((png: Buffer) => detectReferenceFaces(png, 'image/png', params.attribution ? { workspaceId: params.attribution.workspaceId ?? null, publisherId: params.attribution.publisherId ?? null } : undefined))
  const checkFigure = params.deps?.checkFigure ?? ((png: Buffer, timeoutMs: number) => checkGeneratedFigure(png, { timeoutMs }))
  const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 200)
  const realPhoto = slideShowsRealPhoto(params.sourceSlide)
  if (budgetMs < EDIT_PEOPLE_MIN_BUDGET_MS) {
    return {
      png: params.resultPng,
      reasonCodes: [EDITED_PERSON_UNCHECKED_CODE],
      record: realPhoto === false ? { mode: 'person_check', status: 'unavailable', reason: 'no_time' } : { mode: 'face_restore', failed: 'no_time' },
    }
  }
  // A real photo, or a slide whose record does not say (unknown): its faces are protected, and new ones flagged.
  if (realPhoto !== false) {
    if (!params.sourcePng) return { png: params.resultPng, reasonCodes: [EDITED_PERSON_UNCHECKED_CODE], record: { mode: 'face_restore', failed: 'source_unreadable' } }
    try {
      const [sourceFaces, resultFaces] = await withTimeout(Promise.all([detectFaces(params.sourcePng), detectFaces(params.resultPng)]), leftMs(), 'face scan')
      const targets = editTargetBoxes(params.selection)
      // ENG-2231 — an edit asked to change a face is aimed at the faces it marked; with no area marked, at every face
      // (the ask cannot say which): none is put back, each changed one is held.
      const aimedAt = (face: ReferenceFaceBox) => (targets === null ? params.faceChangeAsked === true : targets.some((target) => intersects(face, target)))
      const best = (face: ReferenceFaceBox, among: ReferenceFaceBox[]) => among.reduce((top, other) => Math.max(top, iou(face, other)), 0)
      // A result face that matches no original face was drawn by the edit.
      const newFaces = resultFaces.filter((face) => best(face, sourceFaces) < SAME_FACE_MIN_IOU).length
      // An original face still in place and not aimed at is put back; one the edit aimed at or moved is not (it would
      // sit on a redrawn head) and, while a face is still there, it was changed.
      const putBack = sourceFaces.filter((face) => !aimedAt(face) && best(face, resultFaces) >= SAME_PLACE_MIN_IOU)
      let changedFaces = sourceFaces.filter((face) => !putBack.includes(face) && best(face, resultFaces) >= SAME_FACE_MIN_IOU).length
      const restored = putBack.length > 0
        ? await restoreOriginalFaces({ source: params.sourcePng, result: params.resultPng, sourceFaces: putBack, resultFaces })
        : { png: params.resultPng, restored: 0, redrawn: 0 }
      // A face in place that the edit redrew outright was changed, not kept.
      changedFaces += restored.redrawn
      // No face on either side: a faceless, back-turned or small drawn figure is not a face, so the figure check looks.
      // One it finds counts only if the picture had none before (a crowd or a back-turned player in the photo itself
      // is not the edit's); a picture that cannot be read before is unchecked, never "drawn".
      let figure: GeneratedFigureCheck['status'] | undefined
      if (sourceFaces.length === 0 && resultFaces.length === 0) {
        const read = (png: Buffer) => leftMs() < 5_000
          ? Promise.resolve('unavailable' as const)
          : withTimeout(checkFigure(png, leftMs()), leftMs() + 1_000, 'figure check').then((check) => check.status, () => 'unavailable' as const)
        figure = await read(params.resultPng)
        if (figure === 'figure') {
          const before = await read(params.sourcePng)
          if (before === 'figure') figure = 'clear'
          else if (before === 'unavailable') figure = 'unavailable'
        }
      }
      const codes = [
        ...(newFaces > 0 || figure === 'figure' ? [EDITED_PERSON_DRAWN_CODE] : []),
        ...(changedFaces > 0 ? [EDITED_REAL_FACE_CHANGED_CODE] : []),
        ...(restored.restored > 0 ? [EDITED_FACE_RESTORED_CODE] : []),
        // An unknown slide with a face left cannot be told apart from a drawn one: a person looks.
        ...((realPhoto === null && resultFaces.length > newFaces) || figure === 'unavailable' ? [EDITED_PERSON_UNCHECKED_CODE] : []),
      ]
      return {
        png: restored.png,
        reasonCodes: codes,
        record: { mode: 'face_restore', faces: sourceFaces.length, restored: restored.restored, new_faces: newFaces, changed_faces: changedFaces, ...(figure ? { figure } : {}), ...(params.faceChangeAsked ? { face_change_asked: true as const } : {}) },
      }
    } catch (error) {
      return { png: params.resultPng, reasonCodes: [EDITED_PERSON_UNCHECKED_CODE], record: { mode: 'face_restore', failed: reason(error) } }
    }
  }
  try {
    const figure = await withTimeout(checkFigure(params.resultPng, leftMs()), leftMs() + 1_000, 'figure check')
    return {
      png: params.resultPng,
      reasonCodes: figure.status === 'figure' ? [EDITED_PERSON_DRAWN_CODE] : figure.status === 'unavailable' ? [EDITED_PERSON_UNCHECKED_CODE] : [],
      record: {
        mode: 'person_check',
        status: figure.status,
        ...(figure.status === 'figure' ? { what: figure.what } : {}),
        ...(figure.status === 'unavailable' ? { reason: figure.reason } : {}),
      },
    }
  } catch (error) {
    return { png: params.resultPng, reasonCodes: [EDITED_PERSON_UNCHECKED_CODE], record: { mode: 'person_check', status: 'unavailable', reason: reason(error) } }
  }
}
