import sharp from 'sharp'

import { detectReferenceFaces, type ReferenceFaceBox } from '@/lib/ai/mask-reference-faces'
import { checkGeneratedFigure, type GeneratedFigureCheck } from '@/lib/content/generated-figure-check'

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
/** The codes this check decides for the edited slide: re-decided on every edit, so an edit can also clear them. */
export const EDIT_PEOPLE_CODES: readonly string[] = [EDITED_PERSON_DRAWN_CODE, EDITED_PERSON_UNCHECKED_CODE, EDITED_REAL_FACE_CHANGED_CODE, EDITED_FACE_RESTORED_CODE]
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
 * A pixel is put back only where the edit changed it by at most this much (summed RGB difference): a redrawn face
 * drifts by a few dozen, a repainted background by hundreds. Measured on staging 22 Nov (Huang, grey → blue
 * backdrop): face pixels 14 median, 73 at the 99th percentile; backdrop pixels 349 at the 10th.
 */
const FACE_RESTORE_MAX_DIFF = 150
/** A face is put back only when at least this share of its middle is within that drift; below, the edit redrew it. */
const FACE_RESTORE_MIN_KEPT_CORE = 0.6

export type EditPeopleRecord =
  | { mode: 'face_restore'; faces: number; restored: number; new_faces: number; changed_faces: number; figure?: GeneratedFigureCheck['status'] }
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

/**
 * The edited slide's reason codes: its people codes re-decided by this edit, and its old codes less any the deck's QA
 * carried (`deckCodes`: holds and blockers measured on the old pixels), so a later edit to another slide never brings
 * them back. PURE.
 */
export function editedSlideCodes(before: unknown, people: string[], deckCodes: string[] = []): string[] {
  return Array.from(new Set([...slideCodes(before).filter((code) => !EDIT_PEOPLE_CODES.includes(code) && !deckCodes.includes(code)), ...people]))
}

/**
 * The deck's reason codes after an edit to slide `position`: the version's codes that an UNTOUCHED slide still carries
 * on its record (they describe pixels the edit did not change), plus the edit's own. Codes only the edited slide
 * carried, and deck-level codes no slide record carries, go, as every edit's codes always replaced them: an edit made to
 * fix its slide (a headline overflow, a hard-to-read line) clears that slide's codes. PURE.
 */
export function deckCodesAfterEdit(params: { before: string[]; position: number; slidesAfter: unknown[]; own: string[] }): string[] {
  const untouched = params.slidesAfter.filter((slide) => Number(record(slide).position) !== params.position)
  return Array.from(new Set([...params.before.filter((code) => untouched.some((slide) => slideCodes(slide).includes(code))), ...params.own]))
}

function iou(a: ReferenceFaceBox, b: ReferenceFaceBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return 0
  const overlap = width * height
  return overlap / Math.max(1e-6, a.width * a.height + b.width * b.height - overlap)
}

/**
 * Puts each given original face that is still exactly where it was (a result face overlaps it, IoU ≥ 0.9) back from `source` onto
 * `result`: an ellipse around the face, feathered only at its rim, and within it only the pixels the edit barely changed
 * (the face it redrew), so the face is pixel-identical and a background the edit repainted keeps the edit. A face the edit removed is not put back. Both pictures are the same size.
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
    const ellipseSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${boxWidth}" height="${boxHeight}"><rect width="100%" height="100%" fill="#000"/><defs><filter id="f"><feGaussianBlur stdDeviation="${feather / 2}"/></filter></defs><ellipse cx="${boxWidth / 2}" cy="${boxHeight / 2}" rx="${boxWidth / 2 - feather}" ry="${boxHeight / 2 - feather}" fill="#fff" filter="url(#f)"/></svg>`)
    const region = { left, top, width: boxWidth, height: boxHeight }
    const [ellipse, before, after] = await Promise.all([
      sharp(ellipseSvg).greyscale().extractChannel(0).raw().toBuffer(),
      sharp(source).extract(region).removeAlpha().raw().toBuffer(),
      sharp(params.result).extract(region).removeAlpha().toColourspace('srgb').raw().toBuffer(),
    ])
    // Staging, 22 Nov (Huang on a new blue backdrop): the ellipse also took in the OLD background around the head,
    // a grey ring on the new blue. Only the pixels the edit changed little (the face it redrew: at most ~70 summed RGB
    // there) are put back; a pixel it repainted outright (the new backdrop: ~350) keeps the edit. The gate is cleaned
    // (no speckle), then its edge softened.
    const gate = Buffer.alloc(boxWidth * boxHeight)
    for (let i = 0; i < gate.length; i++) {
      const diff = Math.abs(before[i * 3] - after[i * 3]) + Math.abs(before[i * 3 + 1] - after[i * 3 + 1]) + Math.abs(before[i * 3 + 2] - after[i * 3 + 2])
      gate[i] = diff <= FACE_RESTORE_MAX_DIFF ? 255 : 0
    }
    // A face the edit redrew outright (most of its middle changed far more than a redraw drifts) is another face, not
    // this one: never patched back in part, it is reported as redrawn.
    let core = 0
    let kept = 0
    for (let y = Math.floor(boxHeight * 0.3); y < Math.ceil(boxHeight * 0.7); y++) {
      for (let x = Math.floor(boxWidth * 0.3); x < Math.ceil(boxWidth * 0.7); x++) {
        core += 1
        if (gate[y * boxWidth + x]) kept += 1
      }
    }
    if (core > 0 && kept / core < FACE_RESTORE_MIN_KEPT_CORE) return { redrawn: true as const }
    const raw = { raw: { width: boxWidth, height: boxHeight, channels: 1 as const } }
    // One channel out: `threshold` hands back three.
    const cleaned = await sharp(gate, raw).blur(2.5).threshold(128).extractChannel(0).raw().toBuffer()
    const softGate = await sharp(cleaned, raw).blur(1.2).extractChannel(0).raw().toBuffer()
    const rgba = Buffer.alloc(boxWidth * boxHeight * 4)
    for (let i = 0; i < gate.length; i++) {
      rgba[i * 4] = before[i * 3]
      rgba[i * 4 + 1] = before[i * 3 + 1]
      rgba[i * 4 + 2] = before[i * 3 + 2]
      rgba[i * 4 + 3] = Math.round((ellipse[i] * softGate[i]) / 255)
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
}): Promise<EditPeopleResult> {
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
      const aimedAt = (face: ReferenceFaceBox) => targets === null ? false : targets.some((target) => intersects(face, target))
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
        record: { mode: 'face_restore', faces: sourceFaces.length, restored: restored.restored, new_faces: newFaces, changed_faces: changedFaces, ...(figure ? { figure } : {}) },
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
