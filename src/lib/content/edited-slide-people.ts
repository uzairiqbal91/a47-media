import sharp from 'sharp'

import { detectReferenceFaces, type ReferenceFaceBox } from '@/lib/ai/mask-reference-faces'
import { checkGeneratedFigure, type GeneratedFigureCheck } from '@/lib/content/generated-figure-check'

/**
 * ENG-2231 — what a box edit (Fix slides' image edit, or the chat tool's) does about people.
 *
 * The edit tool is an image model: asked for "a verified archival photo of MS Dhoni" (production carousel 92d6da0d,
 * 19 Nov) it cannot fetch one, so it draws one. Andre's rules (21 Nov):
 *  - the edit runs, and an edited slide with NO real photo behind it is checked for a figure a reader could take for
 *    one specific person; when it has one, it gets the painted-slide hold code, so it is flagged in review and held
 *    from the unattended publish, as a new carousel's painted person is;
 *  - on a slide that shows a REAL photo, every face still there after the edit is put back exactly as it was.
 */

/** The painted-slide hold code (`PAINTED_PERSON_WITHOUT_SOURCE_CODE` in the renderer): flagged in review, held from publish. */
export const EDITED_PERSON_WITHOUT_SOURCE_CODE = 'painted_person_without_source'
/** Where the check's record is kept on the edited slide's metadata. */
export const EDIT_PEOPLE_CHECK_KEY = 'edit_people_check'

/** A result face counts as the same face when it covers at least this share of the original face's box. */
const SAME_FACE_MIN_SHARE = 0.3
/** Vision face boxes are approximate: the original is pasted back over a box grown by this share on each side. */
const FACE_RESTORE_PADDING = 0.15

export type EditPeopleRecord =
  | { mode: 'face_restore'; faces: number; restored: number }
  | { mode: 'face_restore'; failed: string }
  | { mode: 'person_check'; status: GeneratedFigureCheck['status']; what?: string; reason?: string }

export interface EditPeopleResult {
  png: Buffer
  reasonCodes: string[]
  record: EditPeopleRecord
}

export interface EditPeopleDeps {
  detectFaces?: (png: Buffer) => Promise<ReferenceFaceBox[]>
  checkFigure?: (png: Buffer) => Promise<GeneratedFigureCheck>
}

/** The reason codes of a QA snapshot, as strings. */
export function qaReasonCodes(qaSnapshot: unknown): string[] {
  const codes = (qaSnapshot as { reasonCodes?: unknown } | null | undefined)?.reasonCodes
  return Array.isArray(codes) ? codes.filter((code): code is string => typeof code === 'string') : []
}

/** Whether the slide the edit started from shows a real photo (its picture record says so). */
export function slideShowsRealPhoto(slideMetadata: unknown): boolean {
  const slide = slideMetadata && typeof slideMetadata === 'object' ? slideMetadata as Record<string, unknown> : {}
  const asset = slide.content_asset && typeof slide.content_asset === 'object' ? slide.content_asset as Record<string, unknown> : {}
  return asset.asset_type === 'real_photo'
}

function overlapShare(original: ReferenceFaceBox, other: ReferenceFaceBox): number {
  const width = Math.min(original.x + original.width, other.x + other.width) - Math.max(original.x, other.x)
  const height = Math.min(original.y + original.height, other.y + other.height) - Math.max(original.y, other.y)
  if (width <= 0 || height <= 0) return 0
  return (width * height) / Math.max(1e-6, original.width * original.height)
}

/**
 * Pastes each original face that is still there (a result face covers it) back from `source` onto `result`, pixel for
 * pixel. A face the edit removed (no face left where it was) is not pasted back. Both pictures are the same size.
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
  const kept = params.sourceFaces.filter((face) => params.resultFaces.some((other) => overlapShare(face, other) >= SAME_FACE_MIN_SHARE))
  const patches = await Promise.all(kept.map(async (face) => {
    const padX = face.width * FACE_RESTORE_PADDING
    const padY = face.height * FACE_RESTORE_PADDING
    const left = Math.max(0, Math.floor((face.x - padX) * width))
    const top = Math.max(0, Math.floor((face.y - padY) * height))
    const right = Math.min(width, Math.ceil((face.x + face.width + padX) * width))
    const bottom = Math.min(height, Math.ceil((face.y + face.height + padY) * height))
    if (right - left < 2 || bottom - top < 2) return null
    const input = await sharp(source).extract({ left, top, width: right - left, height: bottom - top }).png().toBuffer()
    return { input, left, top }
  }))
  const composites = patches.filter((patch): patch is NonNullable<typeof patch> => patch !== null)
  if (composites.length === 0) return { png: params.result, restored: 0 }
  return { png: await sharp(params.result).composite(composites).png().toBuffer(), restored: composites.length }
}

/**
 * The people rules for one edited slide. Never throws: a check that cannot run is recorded and the edit kept, as the
 * renderer's review checks are (the edit is always reviewed by a person: `human_review_required`).
 */
export async function checkEditedSlidePeople(params: {
  sourceSlide: unknown
  /** The slide before the edit, at the edited picture's size; null when it could not be read. */
  sourcePng: Buffer | null
  resultPng: Buffer
  deps?: EditPeopleDeps
}): Promise<EditPeopleResult> {
  const detectFaces = params.deps?.detectFaces ?? ((png: Buffer) => detectReferenceFaces(png, 'image/png'))
  const checkFigure = params.deps?.checkFigure ?? ((png: Buffer) => checkGeneratedFigure(png))
  if (slideShowsRealPhoto(params.sourceSlide)) {
    if (!params.sourcePng) return { png: params.resultPng, reasonCodes: [], record: { mode: 'face_restore', failed: 'source_unreadable' } }
    try {
      const sourceFaces = await detectFaces(params.sourcePng)
      if (sourceFaces.length === 0) return { png: params.resultPng, reasonCodes: [], record: { mode: 'face_restore', faces: 0, restored: 0 } }
      const resultFaces = await detectFaces(params.resultPng)
      const restored = await restoreOriginalFaces({ source: params.sourcePng, result: params.resultPng, sourceFaces, resultFaces })
      return { png: restored.png, reasonCodes: [], record: { mode: 'face_restore', faces: sourceFaces.length, restored: restored.restored } }
    } catch (error) {
      return { png: params.resultPng, reasonCodes: [], record: { mode: 'face_restore', failed: (error instanceof Error ? error.message : String(error)).slice(0, 200) } }
    }
  }
  try {
    const figure = await checkFigure(params.resultPng)
    return {
      png: params.resultPng,
      reasonCodes: figure.status === 'figure' ? [EDITED_PERSON_WITHOUT_SOURCE_CODE] : [],
      record: {
        mode: 'person_check',
        status: figure.status,
        ...(figure.status === 'figure' ? { what: figure.what } : {}),
        ...(figure.status === 'unavailable' ? { reason: figure.reason } : {}),
      },
    }
  } catch (error) {
    return { png: params.resultPng, reasonCodes: [], record: { mode: 'person_check', status: 'unavailable', reason: (error instanceof Error ? error.message : String(error)).slice(0, 200) } }
  }
}
