/**
 * ENG-2261 — the plan the on-plan check judges a video against, and the brand's lessons and bans in
 * force when it is checked.
 *
 * The plan is the one `plan_ad` kept and `start_video` pointed the video at (`options.adPlanId`, read
 * only for this publisher). A captioned copy is followed to its source video once, like the product
 * photo. A staff test video (`ad_test_videos`) with no kept plan uses the plan saved with it. A video
 * with neither has no plan, and on-plan is skipped. Anything that goes wrong gives no plan, never a
 * failed or delayed paid check.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { adPlanLessonsFor, loadAdLessons } from '@/lib/learning/lessons'
import type { LessonBan, LessonBanPattern } from '@/lib/learning/types'

import { findAdTemplate } from './ad-templates'
import { generationOptions, sourceGenerationIdOf } from './ad-review-product'
import { planForReview, shotActionsFromPrompt, type AdReviewPlan } from './ad-review-trace'
import {
  AD_PROMPT_CONTINUOUS_SPEECH,
  AD_PROMPT_NO_TEXT,
  AD_SOUND_SPOKEN_OPENING,
  AD_SOUND_WORDLESS_OPENING,
} from './plan-ad'
import { adPlanIdOf, loadAdPlan, type SavedAdPlan } from './saved-ad-plan'

const PLAN_TIMEOUT_MS = 10_000

/** A brand ban in the words the checker is given. Only the bans that cover on-screen text count. */
const BAN_WORDS: Record<LessonBanPattern, string> = {
  emoji: 'No emoji in the on-screen text.',
  hashtags: 'No hashtags in the on-screen text.',
  exclamation_marks: 'No exclamation marks in the on-screen text.',
}

export function banSentences(bans: readonly LessonBan[]): string[] {
  return [...new Set(bans.filter((ban) => ban.field !== 'slides').map((ban) => BAN_WORDS[ban.pattern]))]
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** What the video prompt says after its shot timeline. The last shot's action stops at the first of these. */
const AFTER_SHOTS = [AD_PROMPT_CONTINUOUS_SPEECH, AD_SOUND_SPOKEN_OPENING, AD_SOUND_WORDLESS_OPENING, AD_PROMPT_NO_TEXT]

/** A kept `plan_ad` plan as the checker reads it: the hook line, each beat with its time and action, and the captions. */
export function reviewPlanFromSaved(saved: Pick<SavedAdPlan, 'brief' | 'plan'>): AdReviewPlan | null {
  const beats = (Array.isArray(saved.plan.beats) ? saved.plan.beats : []).filter(
    (beat) => Number.isFinite(beat?.startSec) && Number.isFinite(beat?.endSec),
  )
  const first = beats[0]
  const hookLine = text(saved.brief.hook) ?? text(first?.line) ?? text(first?.onScreen)
  const templateId = typeof saved.plan.template?.id === 'string' ? saved.plan.template.id : null
  const rule = templateId ? findAdTemplate(templateId)?.rule : null
  const actions = shotActionsFromPrompt(saved.plan.prompt, beats, [...(rule ? [rule] : []), ...AFTER_SHOTS])
  const shots = beats.map((beat, i) => ({
    startSec: beat.startSec,
    endSec: beat.endSec,
    action: actions[i] ?? text(beat.job),
    onScreen: text(beat.onScreen),
    line: text(beat.line),
  }))
  const captions = (Array.isArray(saved.plan.captions) ? saved.plan.captions : []).flatMap((c) => {
    const t = text(c?.text)
    return t && Number.isFinite(c.startSec) && Number.isFinite(c.endSec) ? [{ startSec: c.startSec, endSec: c.endSec, text: t }] : []
  })
  if (!hookLine && shots.length === 0) return null
  return { hookLine, shots, captions }
}

/**
 * The ad lessons and on-screen bans in force: the approved universal ad lessons first, then the
 * brand's own (ENG-2100, the brand's wins a clash). With no brand, only the universal bans. None when
 * they can't be read.
 */
export async function lessonsInForce(
  client: SupabaseClient,
  workspaceId: string | null,
): Promise<{ lessons: string[]; bans: string[] }> {
  // ENG-2264: the checker reads the ad lessons, the same set the ad planner writes with (plan-ad-lessons).
  const loaded = await loadAdLessons(client, workspaceId).catch(() => null)
  if (!loaded?.ok) return { lessons: [], bans: [] }
  const picked = adPlanLessonsFor(loaded.lessons)
  // With no brand, only the universal bans: never their style words.
  const lessons = workspaceId ? [...picked.universalTexts, ...picked.texts] : []
  return { lessons, bans: banSentences(picked.bans) }
}

/** The plan with the brand's lessons and bans added, so on-plan judges both. */
export function withLessons(plan: AdReviewPlan, inForce: { lessons: string[]; bans: string[] }): AdReviewPlan {
  return {
    ...plan,
    ...(inForce.lessons.length ? { lessons: inForce.lessons } : {}),
    ...(inForce.bans.length ? { bans: inForce.bans } : {}),
  }
}

async function testVideoPlan(client: SupabaseClient, generationId: string): Promise<AdReviewPlan | null> {
  const { data, error } = await client.from('ad_test_videos').select('plan').eq('video_generation_id', generationId).maybeSingle()
  if (error || !data) return null
  return planForReview((data as { plan?: unknown }).plan)
}

async function load(client: SupabaseClient, publisherId: string, generationId: string): Promise<AdReviewPlan | null> {
  const options = await generationOptions(client, publisherId, generationId)
  let planId = adPlanIdOf(options)
  if (!planId) {
    const sourceId = sourceGenerationIdOf(options)
    if (sourceId && sourceId !== generationId) planId = adPlanIdOf(await generationOptions(client, publisherId, sourceId))
  }
  const saved = planId ? await loadAdPlan(client, publisherId, planId) : null
  if (saved) return reviewPlanFromSaved(saved)
  // A staff test video saved before plans were kept: only once the video is known to be this publisher's.
  return options != null ? testVideoPlan(client, generationId) : null
}

/**
 * The plan for one of this publisher's generations, with the brand's lessons and bans in force.
 * Never throws; null on any error or after 10 s.
 */
export async function loadReviewPlan(
  client: SupabaseClient,
  publisherId: string,
  generationId: string,
  workspaceId: string | null,
  timeoutMs: number = PLAN_TIMEOUT_MS,
): Promise<AdReviewPlan | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  const work = (async () => {
    const plan = await load(client, publisherId, generationId)
    return plan ? withLessons(plan, await lessonsInForce(client, workspaceId)) : null
  })().catch(() => null)
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}
