import sharp from 'sharp'

import { detectReferenceFaces, type ReferenceFaceBox } from '@/lib/ai/mask-reference-faces'
import { checkGeneratedFigure, type GeneratedFigureCheck } from '@/lib/content/generated-figure-check'

/**
 * ENG-2231 — what a box edit (Fix slides' image edit, or the chat tool's) does about people.
 *
 * The edit tool is an image model: asked for "a verified archival photo of MS Dhoni" (production carousel 92d6da0d,
 * 19 Nov) it cannot fetch one, so it draws one. Andre's rules (21 Nov):
 *  - the edit runs, and an edited slide with NO real photo on it is checked for a figure a reader could take for one
 *    specific person; when it has one, it gets the painted-slide hold code, so it is flagged in review and held from
 *    the unattended publish, as a new carousel's painted person is;
 *  - on a slide that shows a REAL photo, every original face still where it was is put back exactly as it was, and a
 *    face that is new (or moved) is flagged the same way: the edit drew it;
 *  - a check that cannot run flags the slide too (`edited_person_unchecked`, held the same way): never a silent pass.
 */

/** The painted-slide hold code (`PAINTED_PERSON_WITHOUT_SOURCE_CODE` in the renderer): flagged in review, held from publish. */
export const EDITED_PERSON_WITHOUT_SOURCE_CODE = 'painted_person_without_source'
/** The edited slide's people could not be checked: held from the unattended publish like a drawn person. */
export const EDITED_PERSON_UNCHECKED_CODE = 'edited_person_unchecked'
/** The codes this check decides for the edited slide: re-decided on every edit, so an edit can also clear them. */
export const EDIT_PEOPLE_CODES: readonly string[] = [EDITED_PERSON_WITHOUT_SOURCE_CODE, EDITED_PERSON_UNCHECKED_CODE]
/** Where the check's record is kept on the edited slide's metadata. */
export const EDIT_PEOPLE_CHECK_KEY = 'edit_people_check'
/** The codes the edit itself adds (its own, not inherited), kept on the edit's metadata for stacking. */
export const EDIT_REASON_CODES_KEY = 'edit_reason_codes'

/** A result face is the same face when the two boxes overlap this much (intersection over union). */
const SAME_FACE_MIN_IOU = 0.5
/** Vision face boxes are approximate: the original is put back over an ellipse grown by this share on each side. */
const FACE_RESTORE_PADDING = 0.15
/** The ellipse's edge is feathered over this share of its smaller side, so no hard seam shows. */
const FACE_RESTORE_FEATHER = 0.08

export type EditPeopleRecord =
  | { mode: 'face_restore'; faces: number; restored: number; new_faces: number }
  | { mode: 'face_restore'; failed: string }
  | { mode: 'person_check'; status: GeneratedFigureCheck['status']; what?: string; reason?: string }

export interface EditPeopleResult {
  png: Buffer
  /** The edited slide's people codes now (empty when it passed). */
  reasonCodes: string[]
  record: EditPeopleRecord
}

export interface EditPeopleDeps {
  detectFaces?: (png: Buffer) => Promise<ReferenceFaceBox[]>
  checkFigure?: (png: Buffer, timeoutMs: number) => Promise<GeneratedFigureCheck>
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

/** The edited slide's reason codes: its own before, its people codes re-decided by this edit. PURE. */
export function editedSlideCodes(before: unknown, people: string[]): string[] {
  return Array.from(new Set([...slideCodes(before).filter((code) => !EDIT_PEOPLE_CODES.includes(code)), ...people]))
}

/**
 * The deck's reason codes after an edit: the version's codes, plus the edit's own. A people code the edited slide had
 * before is dropped when no slide carries it any more (the edit cleared it); every other code stays (an edit never
 * clears a hold it did not re-decide). PURE.
 */
export function deckCodesAfterEdit(params: { before: string[]; editedSlideBefore: unknown; slidesAfter: unknown[]; own: string[] }): string[] {
  const cleared = slideCodes(params.editedSlideBefore)
    .filter((code) => EDIT_PEOPLE_CODES.includes(code) && !params.slidesAfter.some((slide) => slideCodes(slide).includes(code)))
  return Array.from(new Set([...params.before.filter((code) => !cleared.includes(code)), ...params.own]))
}

function iou(a: ReferenceFaceBox, b: ReferenceFaceBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return 0
  const overlap = width * height
  return overlap / Math.max(1e-6, a.width * a.height + b.width * b.height - overlap)
}

/**
 * Puts each original face that is still where it was (a result face overlaps it, IoU ≥ 0.5) back from `source` onto
 * `result`: an ellipse around the face, feathered only at its rim, so the face itself is pixel-identical and nothing
 * else the edit changed reverts. A face the edit removed is not put back. Both pictures are the same size.
 */
export async function restoreOriginalFaces(params: {
  source: Buffer
  result: Buffer
  sourceFaces: ReferenceFaceBox[]
  resultFaces: ReferenceFaceBox[]
}): Promise<{ png: Buffer; restored: number }> {
  const meta = await sharp(params.result).metadata()
  const width = meta.width ?? 0
  const height = meta.height ?? 0
  const source = await sharp(params.source).resize(width, height, { fit: 'fill' }).png().toBuffer()
  const kept = params.sourceFaces.filter((face) => params.resultFaces.some((other) => iou(face, other) >= SAME_FACE_MIN_IOU))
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
    const feather = Math.max(1, Math.round(Math.min(boxWidth, boxHeight) * FACE_RESTORE_FEATHER))
    const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${boxWidth}" height="${boxHeight}"><defs><filter id="f"><feGaussianBlur stdDeviation="${feather / 2}"/></filter></defs><ellipse cx="${boxWidth / 2}" cy="${boxHeight / 2}" rx="${boxWidth / 2 - feather}" ry="${boxHeight / 2 - feather}" fill="#fff" filter="url(#f)"/></svg>`)
    const input = await sharp(source).extract({ left, top, width: boxWidth, height: boxHeight }).ensureAlpha()
      .composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer()
    return { input, left, top }
  }))
  const composites = patches.filter((patch): patch is NonNullable<typeof patch> => patch !== null)
  if (composites.length === 0) return { png: params.result, restored: 0 }
  return { png: await sharp(params.result).composite(composites).png().toBuffer(), restored: composites.length }
}

/**
 * The people rules for one edited slide. Never throws: a check that cannot run flags the slide
 * (`edited_person_unchecked`) and keeps the edit.
 */
export async function checkEditedSlidePeople(params: {
  sourceSlide: unknown
  /** The slide before the edit, at the edited picture's size; null when it could not be read (only a real photo slide needs it). */
  sourcePng: Buffer | null
  resultPng: Buffer
  deps?: EditPeopleDeps
  /** How long the checks may take (default 60 s); below `EDIT_PEOPLE_MIN_BUDGET_MS` none is started. */
  budgetMs?: number
  /** ENG-1141 — the workspace the face scans are spent on. */
  attribution?: { workspaceId?: string | null; publisherId?: string | null }
}): Promise<EditPeopleResult> {
  const budgetMs = params.budgetMs ?? 60_000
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
      const [sourceFaces, resultFaces] = await withTimeout(Promise.all([detectFaces(params.sourcePng), detectFaces(params.resultPng)]), budgetMs, 'face scan')
      // A face in the result that matches no original face was drawn by the edit (a new person, or one moved).
      const newFaces = resultFaces.filter((face) => !sourceFaces.some((original) => iou(face, original) >= SAME_FACE_MIN_IOU)).length
      const restored = sourceFaces.length > 0
        ? await restoreOriginalFaces({ source: params.sourcePng, result: params.resultPng, sourceFaces, resultFaces })
        : { png: params.resultPng, restored: 0 }
      return {
        png: restored.png,
        // An unknown slide with any face left cannot be told apart from a drawn one: flagged for a person to look.
        reasonCodes: newFaces > 0 ? [EDITED_PERSON_WITHOUT_SOURCE_CODE] : realPhoto === null && resultFaces.length > 0 ? [EDITED_PERSON_UNCHECKED_CODE] : [],
        record: { mode: 'face_restore', faces: sourceFaces.length, restored: restored.restored, new_faces: newFaces },
      }
    } catch (error) {
      return { png: params.resultPng, reasonCodes: [EDITED_PERSON_UNCHECKED_CODE], record: { mode: 'face_restore', failed: reason(error) } }
    }
  }
  try {
    const figure = await withTimeout(checkFigure(params.resultPng, budgetMs), budgetMs + 1_000, 'figure check')
    return {
      png: params.resultPng,
      reasonCodes: figure.status === 'figure' ? [EDITED_PERSON_WITHOUT_SOURCE_CODE] : figure.status === 'unavailable' ? [EDITED_PERSON_UNCHECKED_CODE] : [],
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
