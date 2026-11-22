/**
 * ENG-2231 PR B (Andre, 22 Nov) — the ONE exception to "a refusal is never shopped to another vendor" (ENG-615,
 * `critical-invariants.md`): a picture meant to show the photo-real or drawn likeness of a named real person,
 * refused by its image model, is tried once on one other model before the slide gives up on the person. Every other
 * paint keeps the rule. Seedream is never the second model (its policy blocks real faces without consent).
 */
import { DEFAULT_GPT_IMAGE_MODEL, MIN_LADDER_RUNG_MS, type GraphicModel } from './graphic-ladder-limits'

export { isImageRefusal } from './image-failure-class'

/** The other model a refused likeness goes to: Nano Banana Pro after GPT Image Flare, else Flare. */
export function likenessSecondModel(refusedBy: string | undefined): GraphicModel {
  return refusedBy === DEFAULT_GPT_IMAGE_MODEL ? 'nano-banana-pro' : DEFAULT_GPT_IMAGE_MODEL
}

/** The meter tag of the second model's paint, so its cost is its own line. */
export const LIKENESS_SECOND_MODEL_USAGE_TAG = 'carousel_likeness_second_model'

/**
 * Whether the second model may start: one real rung plus what must follow it (`afterMs`, e.g. the word check's
 * floor) has to fit in what the slide has left. Without the time the slide keeps the refusal.
 */
export function likenessSecondModelFits(leftMs: number, afterMs = 0): boolean {
  return leftMs >= MIN_LADDER_RUNG_MS + afterMs
}

export { AI_PERSON_LIKENESS_REFUSED_CODE } from '@/lib/content/no-photo-picture-subject'

/** What a slide's record says about a likeness the second model made (render metadata, not a reason code). */
export interface LikenessModelFallback {
  refused_by: string
  made_by: string
}
