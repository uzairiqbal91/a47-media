/**
 * ENG-2231 PR B (Andre, 22 Nov) — the ONE exception to "a refusal is never shopped to another vendor" (ENG-615,
 * `critical-invariants.md`): a picture meant to show the photo-real or drawn likeness of a named real person,
 * refused by its image model, is tried once on one other model before the slide gives up on the person. Every other
 * paint keeps the rule. Seedream is never the second model (its policy blocks real faces without consent).
 */
import { DEFAULT_GPT_IMAGE_MODEL, MIN_LADDER_RUNG_MS, type GraphicModel } from './graphic-ladder-limits'
import { IMAGE_DECLINE_REASON, isModerationRefusal } from './image-failure-class'

export { isImageRefusal } from './image-failure-class'

const refusalText = (text: string): boolean => isModerationRefusal(text) || IMAGE_DECLINE_REASON.test(text)

/**
 * ENG-2231 PR B review — WHICH model refused, read from the error itself, never guessed from the request: a
 * `GraphicModerationError` names its model; a ladder that failed on every rung lists each rung's own error, and only
 * a rung whose error reads as a refusal counts. A bare error counts only when the paint was pinned to `singleModel`.
 * Null when nothing refused (an outage, a timeout): such a failure is never sent to a second model.
 */
export function likenessRefusal(error: unknown, singleModel?: string): { refusedBy: string; refusedModels: string[] } | null {
  if (!error) return null
  const named = error as { name?: string; model?: unknown; fellBackFrom?: unknown; message?: unknown }
  const listed = Array.isArray(named.fellBackFrom)
    ? (named.fellBackFrom as Array<{ model?: unknown; error?: unknown }>)
        .filter((entry) => typeof entry?.model === 'string' && typeof entry.error === 'string' && refusalText(entry.error))
        .map((entry) => entry.model as string)
    : []
  if (named.name === 'GraphicModerationError' && typeof named.model === 'string') {
    return { refusedBy: named.model, refusedModels: Array.from(new Set([...listed, named.model])) }
  }
  if (listed.length > 0) return { refusedBy: listed[listed.length - 1], refusedModels: Array.from(new Set(listed)) }
  const message = error instanceof Error ? error.message : String(error)
  if (singleModel && refusalText(message)) return { refusedBy: singleModel, refusedModels: [singleModel] }
  return null
}

/** How the second model's turn went, for the review note's wording. */
export type LikenessSecondOutcome = 'refused' | 'failed' | 'skipped'

/** The rationale when the person was given up on: what refused, and what became of the second model. */
export function likenessRefusedWhy(names: string, refusedBy: string, second: string, outcome: LikenessSecondOutcome): string {
  const tail = outcome === 'refused'
    ? `and ${second} refused too`
    : outcome === 'failed'
      ? `and ${second} could not make it`
      : 'and there was no time to try another model'
  return `${refusedBy} refused to make ${names}, ${tail}, so the picture shows no person.`
}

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

/**
 * ENG-2231 staging test switch (Andre, 23 Nov: test "both models refuse" on staging for real, not only in unit
 * tests). Every likeness paint is refused, as a provider refusal would be, only when ALL hold:
 * - `A47_FORCE_LIKENESS_REFUSAL_WORKSPACE` names this render's workspace (one test workspace, never all of staging);
 * - the deployment is a Vercel preview (staging). Production, local runs and scripts (VERCEL_ENV unset) never honour it.
 */
export function likenessRefusalForcedForTests(workspaceId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const target = env.A47_FORCE_LIKENESS_REFUSAL_WORKSPACE?.trim()
  return Boolean(target && workspaceId && target === workspaceId && env.VERCEL_ENV === 'preview')
}
