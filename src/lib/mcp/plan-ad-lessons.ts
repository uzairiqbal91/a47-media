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
 * The plan returns `lessonIds`, the lessons it used. Only for a brand `workspaceId` the caller may
 * use (owner or staff, as Enhance checks), and only for a video plan: an image or slideshow plan is
 * returned unchanged and reads nothing. A failed lesson read never blocks a plan: it is returned
 * without lessons.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { AdPlan, AdImagePlan } from '@/lib/ads/plan-ad'
import { stripEmoji, stripExclamations, stripHashtags } from '@/lib/learning/lesson-check'
import { adPlanLessonsFor, loadWorkspaceLessons, type LessonsLoad } from '@/lib/learning/lessons'
import type { LessonBan } from '@/lib/learning/types'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

export const PLAN_AD_LESSONS_NOTE =
  'Lessons from this brand’s ad reviews. Apply them when you pick the hook pattern, hook line and claim:'

export type PlanWithLessons<P> = P & { lessonIds?: string[] }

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

const lessonNotes = (notes: readonly string[], texts: readonly string[]) =>
  texts.length > 0 ? [...notes, PLAN_AD_LESSONS_NOTE, ...texts.map((text) => `- ${text}`)] : [...notes]

/**
 * Pure: the plan with the lessons' notes, the bans applied to its on-screen text, and the ids used.
 * A plan with a plan check is made again through `replan`, so the check reads the cleaned captions.
 * Without `replan`, the bans are applied to the finished plan and its plan check is left as it was.
 */
export function applyAdLessonsToPlan(
  plan: AdPlan,
  lessons: { texts: string[]; ids: string[]; bans: LessonBan[] },
  replan?: AdPlanReplan,
): PlanWithLessons<AdPlan> {
  if (lessons.ids.length === 0) return plan
  if (lessons.bans.length === 0) return { ...plan, notes: lessonNotes(plan.notes, lessons.texts), lessonIds: lessons.ids }
  const clean = (text: string) => stripBans(text, lessons.bans)
  const changed = plan.captions.some((caption) => clean(caption.text) !== caption.text)
  const cleaned = (plan.planCheck && replan?.(clean)) || {
    ...plan,
    captions: plan.captions.map((caption) => ({ ...caption, text: clean(caption.text) })),
    beats: plan.beats.map((beat) => (beat.onScreen ? { ...beat, onScreen: clean(beat.onScreen) } : beat)),
  }
  const notes = lessonNotes(cleaned.notes, lessons.texts)
  const banNames = [...new Set(lessons.bans.map((ban) => ban.pattern.replace('_', ' ')))].join(', ')
  return {
    ...cleaned,
    notes: changed ? [...notes, `Removed from the captions, as this brand’s lessons ask: ${banNames}.`] : notes,
    lessonIds: lessons.ids,
  }
}

export interface PlanAdLessonsDeps {
  resolveActor?: typeof resolveWorkspaceActor
  loadLessons?: (client: SupabaseClient, workspaceId: string) => Promise<LessonsLoad>
  /** Makes the plan again with the caption bans applied before the plan check. */
  replan?: AdPlanReplan
}

/**
 * The plan with the brand's ad lessons applied, or the plan unchanged: no `workspaceId`, a
 * workspace the caller may not use, an image or slideshow plan, no ad lessons, or a failed read.
 */
export async function planWithAdLessons(
  service: SupabaseClient,
  publisherId: string,
  plan: AdPlan | AdImagePlan,
  workspaceId: string | undefined,
  deps: PlanAdLessonsDeps = {},
): Promise<PlanWithLessons<AdPlan> | AdImagePlan> {
  if (!workspaceId || !planReadsAdLessons(plan)) return plan
  try {
    const actor = await (deps.resolveActor ?? resolveWorkspaceActor)(workspaceId, publisherId, service)
    if (!actor.ok || (actor.via !== 'owner' && actor.via !== 'staff')) return plan
    const load = await (deps.loadLessons ?? ((client, id) => loadWorkspaceLessons(client, id, { scope: 'ads' })))(service, workspaceId)
    if (!load.ok) {
      console.error('[plan_ad] ad lessons read failed, planning without them:', { workspaceId, error: load.error })
      return plan
    }
    return applyAdLessonsToPlan(plan, adPlanLessonsFor(load.lessons), deps.replan)
  } catch (error) {
    console.error('[plan_ad] ad lessons threw, planning without them:', error instanceof Error ? error.message : 'unknown')
    return plan
  }
}
