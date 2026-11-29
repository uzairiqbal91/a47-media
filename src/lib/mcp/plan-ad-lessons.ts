/**
 * ENG-2006 — `plan_ad` reads the brand's ad lessons (the lessons made from Ad review comments). The
 * plan makes no model call, so the lessons are used in two plain ways:
 *
 *   1. Hook, caption, copy and format lessons are listed in the plan's `notes`, so the assistant
 *      calling `plan_ad` applies them when it picks the hook pattern, hook line and claim.
 *   2. Mechanical bans (emoji, hashtags, exclamation marks) are applied to the captions directly.
 *      When the plan has a plan check (ENG-2015 part 4), the plan is made again with the bans applied
 *      first (`replan`), so `planCheck` never calls a caption fixed that the bans then blank out.
 *
 * ENG-2099 — after the lessons, the brand's good examples (Keeps a reviewer would stop scrolling
 * for, last 30 days, `ad-good-examples.ts`) are listed as "this worked for this brand". They never
 * ban anything and never change a caption.
 *
 * ENG-2100 — universal ad lessons (approved by Andre, `ad_universal_lessons`) come first, under
 * their own heading; the brand's own lessons win a clash (`mergeAdLessons` in lessons.ts). A
 * customer's own ad (no brand workspace) gets only the universal bans, on its captions.
 *
 * The plan returns `lessonIds` (the brand's lessons it used), `universalLessonIds` and `exampleIds`
 * (the reviews its examples come from). Brand lessons and examples need a brand `workspaceId` the
 * caller may use (owner or staff, as Enhance checks). Video plans only: an image or slideshow plan is
 * returned unchanged and reads nothing. A failed read never blocks a plan: it is returned without it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { goodExampleForPlan, loadAdGoodExamples, type AdGoodExample } from '@/lib/ads/ad-good-examples'
import type { AdPlan, AdImagePlan } from '@/lib/ads/plan-ad'
import { stripEmoji, stripExclamations, stripHashtags } from '@/lib/learning/lesson-check'
import { adPlanLessonsFor, loadAdLessons, type LessonsLoad } from '@/lib/learning/lessons'
import type { LessonBan } from '@/lib/learning/types'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

export const PLAN_AD_LESSONS_NOTE =
  'Lessons from this brand’s ad reviews. Apply them when you pick the hook pattern, hook line and claim:'

/** ENG-2100 — the universal lessons come first, and the brand's own lessons win a clash. */
export const PLAN_AD_UNIVERSAL_NOTE =
  'Lessons for every brand’s ads. Apply them too, but where one disagrees with this brand’s own lessons below, follow the brand’s lesson:'

export const PLAN_AD_EXAMPLES_NOTE =
  'What worked for this brand: ads a reviewer kept and would stop scrolling for, in the last 30 days. Use them as direction for the template and hook pattern, not as words to repeat:'

export type PlanWithLessons<P> = P & { lessonIds?: string[]; universalLessonIds?: string[]; exampleIds?: string[] }

/** A video plan reads lessons. An image plan and a slideshow (still photographs) do not. */
export function planReadsAdLessons(plan: AdPlan | AdImagePlan): plan is AdPlan {
  return plan.medium === 'video' && plan.template.id !== 'slideshow'
}

function stripBans(text: string, bans: readonly LessonBan[]): string {
  let out = text
  for (const pattern of new Set(bans.map((ban) => ban.pattern))) {
    if (pattern === 'emoji') out = stripEmoji(out).text
    else if (pattern === 'hashtags') out = stripHashtags(out, 'slide').text
    else out = stripExclamations(out).text
  }
  return out === text ? text : out.replace(/\s{2,}/g, ' ').trim()
}

/**
 * Makes the same plan again with the brand's caption bans applied before the plan check
 * (`planAd(brief, { cleanCaption })`). Null when the plan cannot be made again.
 */
export type AdPlanReplan = (cleanCaption: (text: string) => string) => AdPlan | null

/** The notes, then the universal lessons, then the brand's own (ENG-2100 order). */
const lessonNotes = (notes: readonly string[], texts: readonly string[], universalTexts: readonly string[]) => [
  ...notes,
  ...(universalTexts.length > 0 ? [PLAN_AD_UNIVERSAL_NOTE, ...universalTexts.map((text) => `- ${text}`)] : []),
  ...(texts.length > 0 ? [PLAN_AD_LESSONS_NOTE, ...texts.map((text) => `- ${text}`)] : []),
]

type PlanAdLessonInput = { texts: string[]; ids: string[]; bans: LessonBan[]; universalTexts?: string[]; universalIds?: string[]; brandBans?: LessonBan[] }

function withIds<P extends AdPlan>(plan: P, lessons: PlanAdLessonInput): PlanWithLessons<P> {
  return {
    ...plan,
    ...(lessons.ids.length > 0 ? { lessonIds: lessons.ids } : {}),
    ...(lessons.universalIds?.length ? { universalLessonIds: lessons.universalIds } : {}),
  }
}

/**
 * Pure: the plan with the lessons' notes, the bans applied to its on-screen text, and the ids used.
 * A plan with a plan check is made again through `replan`, so the check reads the cleaned captions.
 * Without `replan`, the bans are applied to the finished plan and its plan check is left as it was.
 */
export function applyAdLessonsToPlan(
  plan: AdPlan,
  lessons: PlanAdLessonInput,
  replan?: AdPlanReplan,
): PlanWithLessons<AdPlan> {
  const universalTexts = lessons.universalTexts ?? []
  if (lessons.ids.length === 0 && !lessons.universalIds?.length) return plan
  if (lessons.bans.length === 0) return withIds({ ...plan, notes: lessonNotes(plan.notes, lessons.texts, universalTexts) }, lessons)
  const clean = (text: string) => stripBans(text, lessons.bans)
  const changed = plan.captions.some((caption) => clean(caption.text) !== caption.text)
  const cleaned = (plan.planCheck && replan?.(clean)) || {
    ...plan,
    captions: plan.captions.map((caption) => ({ ...caption, text: clean(caption.text) })),
    beats: plan.beats.map((beat) => (beat.onScreen ? { ...beat, onScreen: clean(beat.onScreen) } : beat)),
  }
  const notes = lessonNotes(cleaned.notes, lessons.texts, universalTexts)
  const banNames = [...new Set(lessons.bans.map((ban) => ban.pattern.replace('_', ' ')))].join(', ')
  // ENG-2100: name whose lessons banned it. Without `brandBans` (older callers), every ban is the brand's.
  const brandPatterns = new Set((lessons.brandBans ?? lessons.bans).map((ban) => ban.pattern))
  const fromBrand = lessons.bans.filter((ban) => brandPatterns.has(ban.pattern)).length
  const whose = fromBrand === lessons.bans.length
    ? 'this brand’s lessons ask'
    : fromBrand === 0 ? 'the lessons for every brand’s ads ask' : 'this brand’s lessons and the lessons for every brand’s ads ask'
  return withIds({
    ...cleaned,
    notes: changed ? [...notes, `Removed from the captions, as ${whose}: ${banNames}.`] : notes,
  }, lessons)
}

/**
 * Pure: the plan with the brand's good examples listed after its lessons. The reviewer's comment is
 * shown to staff only (`withComment`), and the brand's caption bans apply to the example's words.
 */
export function applyAdExamplesToPlan<P extends AdPlan>(
  plan: P,
  examples: readonly AdGoodExample[],
  options: { withComment: boolean; bans?: readonly LessonBan[] } = { withComment: true },
): P & { exampleIds?: string[] } {
  if (examples.length === 0) return plan
  const bans = options.bans ?? []
  const clean = (text: string) => stripBans(text, bans)
  return {
    ...plan,
    notes: [...plan.notes, PLAN_AD_EXAMPLES_NOTE, ...examples.map((example) => `- ${goodExampleForPlan(example, { withComment: options.withComment, clean })}`)],
    exampleIds: examples.map((example) => example.id),
  }
}

/**
 * A note added after the lessons were applied (the route's product-photo note) goes BEFORE the
 * lessons and examples, so it never reads as one of them.
 */
export function withNoteBeforeLessons<P extends { notes: string[] }>(plan: P, note: string): P {
  const at = plan.notes.findIndex((line) => line === PLAN_AD_UNIVERSAL_NOTE || line === PLAN_AD_LESSONS_NOTE || line === PLAN_AD_EXAMPLES_NOTE)
  if (at === -1) return { ...plan, notes: [...plan.notes, note] }
  return { ...plan, notes: [...plan.notes.slice(0, at), note, ...plan.notes.slice(at)] }
}

export interface PlanAdLessonsDeps {
  resolveActor?: typeof resolveWorkspaceActor
  /** The video-ad lessons: universal and the brand's own (`loadAdLessons`); null = no brand, universal bans only. */
  loadLessons?: (client: SupabaseClient, workspaceId: string | null) => Promise<LessonsLoad>
  loadExamples?: (client: SupabaseClient, workspaceId: string) => Promise<AdGoodExample[]>
  /** Makes the plan again with the caption bans applied before the plan check. */
  replan?: AdPlanReplan
}

/**
 * The plan with the video-ad lessons applied and the brand's good examples listed (ENG-2100 order:
 * universal, the brand's own, then examples). With a brand `workspaceId` the caller may use (owner or
 * staff): universal and brand lessons and the examples. Without one, or for a workspace the caller may
 * not use (a customer's own ad): only the universal BANS, applied to the captions, never style text.
 * An image or slideshow plan is returned unchanged and reads nothing. A failed read plans without it.
 */
export async function planWithAdLessons(
  service: SupabaseClient,
  publisherId: string,
  plan: AdPlan | AdImagePlan,
  workspaceId: string | undefined,
  deps: PlanAdLessonsDeps = {},
): Promise<PlanWithLessons<AdPlan> | AdImagePlan> {
  if (!planReadsAdLessons(plan)) return plan
  try {
    let brandId: string | null = null
    let staff = false
    if (workspaceId) {
      const actor = await (deps.resolveActor ?? resolveWorkspaceActor)(workspaceId, publisherId, service)
      if (actor.ok && (actor.via === 'owner' || actor.via === 'staff')) {
        brandId = workspaceId
        staff = actor.via === 'staff'
      }
    }
    const [load, examples] = await Promise.all([
      (deps.loadLessons ?? loadAdLessons)(service, brandId)
        .catch((error: unknown): LessonsLoad => ({ ok: false, error: error instanceof Error ? error.message : 'unknown' })),
      brandId ? (deps.loadExamples ?? loadAdGoodExamples)(service, brandId).catch(() => [] as AdGoodExample[]) : Promise.resolve([] as AdGoodExample[]),
    ])
    if (!load.ok) console.error('[plan_ad] ad lessons read failed, planning without them:', { workspaceId: brandId, error: load.error })
    const all = load.ok ? adPlanLessonsFor(load.lessons) : null
    // A customer's own ad (no brand): the universal bans only, never their words (Ken, 10 Nov).
    const picked = all && !brandId ? { ...all, universalTexts: [] } : all
    const lessoned = picked ? applyAdLessonsToPlan(plan, picked, deps.replan) : plan
    // Ad review is staff only: a brand owner who is not staff sees the examples without the reviewer's words.
    return applyAdExamplesToPlan(lessoned, examples, { withComment: staff, bans: picked?.bans ?? [] })
  } catch (error) {
    console.error('[plan_ad] ad lessons threw, planning without them:', error instanceof Error ? error.message : 'unknown')
    return plan
  }
}
