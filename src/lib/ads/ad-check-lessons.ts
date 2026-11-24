/**
 * ENG-2267 (ENG-2015 Part 4, step 5): a check that keeps failing on one brand's ads becomes a proposed
 * brand ad lesson (ENG-2006), for a person to approve. Nothing here makes a lesson active.
 *
 * The fails are read from `ad_auto_checks.results` (each run keeps the checks that failed), joined to
 * the ad's brand workspace as it is now (`ai_video_generations.client_workspace_id`). A check that
 * failed on `LESSON_MIN_ADS` different ads of one brand is proposed once: a row in
 * `workspace_learning_rules` with status `proposed` and scope `ads`, which only an approve makes
 * `applied` (`approveLearningRule`). Lesson readers load `applied` rows only, so a proposal changes no
 * plan or check until then. A brand that already has a lesson for that check, in any status (waiting,
 * active, dismissed or undone), is never proposed it again.
 *
 * Staff brands only, like the fix loop. Every failure here is logged and changes nothing else.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { AdCheckId } from '@/lib/ads/ad-review-checks'
import { AUTO_CHECK_TABLE, isMissingTable, type StoredAutoResult } from '@/lib/ads/auto-check-ad'
import { lessonKey } from '@/lib/learning/propose-rule'
import type { LessonTarget } from '@/lib/learning/types'

/** Andre's rule in ENG-2267: 3 fails of one check on one brand's ads. */
export const LESSON_MIN_ADS = 3
/** Ads read per brand when counting. More than enough for a repeat, small enough to scan. */
const ADS_READ = 200

/** The lesson each check teaches, in the words a planner can follow. Warnings never fail, so none here. */
export const AD_CHECK_LESSONS: Readonly<Partial<Record<AdCheckId, { text: string; targets: LessonTarget[] }>>> = {
  captions: {
    text: 'Put a caption on every spoken line of the ad, not only on the hook and the end card, so it works with the sound off.',
    targets: ['caption'],
  },
  caption_match: {
    text: 'Captions must say the words that are spoken, at the moment they are said.',
    targets: ['caption'],
  },
  hook: {
    text: 'Open the ad on the hook in the first second: show the product or the problem before anything else.',
    targets: ['copy', 'visual'],
  },
  cta: {
    text: 'End every ad with one clear call to action, said and shown on screen.',
    targets: ['copy'],
  },
  offer: {
    text: 'Give every ad an offer the viewer can act on, said and shown on screen. If the brief has none, ask for one before making the ad.',
    targets: ['copy'],
  },
  length: {
    text: 'Ask for the length the platform wants (15 to 30 seconds for TikTok and Reels) when the ad is made.',
    targets: ['format'],
  },
  brand: {
    text: 'Use the brand’s own colours, type and tone of voice on screen in every ad.',
    targets: ['visual'],
  },
}

/** The failure signature of an ad check lesson. Letters and underscores, like the distiller's. */
export function adCheckSignature(check: AdCheckId): string {
  return `ad_check_${check}`
}

type AdRow = { generation_id: string; results: unknown }

function failedIn(results: unknown): Set<AdCheckId> {
  const failed = new Set<AdCheckId>()
  for (const item of Array.isArray(results) ? results : []) {
    const list = (item as Partial<StoredAutoResult> | null)?.failed
    for (const id of Array.isArray(list) ? list : []) failed.add(id as AdCheckId)
  }
  return failed
}

/** For each check, the ads (original ids) of this brand it failed on. Pure, for tests. */
export function adsFailingEachCheck(rows: readonly AdRow[]): Map<AdCheckId, string[]> {
  const byCheck = new Map<AdCheckId, string[]>()
  for (const row of rows) {
    for (const id of failedIn(row.results)) byCheck.set(id, [...(byCheck.get(id) ?? []), row.generation_id])
  }
  return byCheck
}

/** The lessons to propose: checks over the line, with a lesson text, not already known to the brand. */
export function lessonsToPropose(
  byCheck: ReadonlyMap<AdCheckId, readonly string[]>,
  checks: readonly AdCheckId[],
  known: ReadonlySet<string>,
): { check: AdCheckId; ads: string[] }[] {
  return checks
    .filter((check) => AD_CHECK_LESSONS[check] && !known.has(adCheckSignature(check)))
    .map((check) => ({ check, ads: [...(byCheck.get(check) ?? [])] }))
    .filter((item) => item.ads.length >= LESSON_MIN_ADS)
}

export type LessonProposal = { proposed: AdCheckId[] } | { skipped: string }

export async function proposeRepeatFailLessons(
  client: SupabaseClient,
  ad: { generationId: string; publisherId: string; failed: readonly AdCheckId[] },
  now: () => Date = () => new Date(),
): Promise<LessonProposal> {
  const checks = [...new Set(ad.failed)].filter((check) => AD_CHECK_LESSONS[check])
  if (checks.length === 0) return { skipped: 'no check with a lesson failed' }

  const video = await client.from('ai_video_generations').select('client_workspace_id')
    .eq('id', ad.generationId)
    .eq('publisher_id', ad.publisherId)
    .maybeSingle()
  const workspaceId = (video.data as { client_workspace_id?: unknown } | null)?.client_workspace_id
  if (video.error || typeof workspaceId !== 'string') return { skipped: 'the ad has no brand workspace' }

  const signatures = checks.map(adCheckSignature)
  const existing = await client.from('workspace_learning_rules').select('failure_signature')
    .eq('client_workspace_id', workspaceId)
    .in('failure_signature', signatures)
  if (existing.error) return { skipped: `lessons could not be read: ${existing.error.message}` }
  const known = new Set(((existing.data ?? []) as { failure_signature: string }[]).map((row) => row.failure_signature))
  if (signatures.every((signature) => known.has(signature))) return { skipped: 'the brand already has these lessons' }

  const ads = await client.from(AUTO_CHECK_TABLE)
    .select('generation_id, results, ai_video_generations!inner(client_workspace_id)')
    .eq('ai_video_generations.client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(ADS_READ)
  if (ads.error) return { skipped: isMissingTable(ads.error) ? 'ad_auto_checks is not there yet' : `ads could not be read: ${ads.error.message}` }

  const due = lessonsToPropose(adsFailingEachCheck((ads.data ?? []) as AdRow[]), checks, known)
  const proposed: AdCheckId[] = []
  for (const { check, ads: failedAds } of due) {
    const lesson = AD_CHECK_LESSONS[check]!
    const at = now().toISOString()
    // Every lesson column filled in, so an approve makes it a whole lesson the ad tools read (ENG-2006).
    const { error } = await client.from('workspace_learning_rules').insert({
      client_workspace_id: workspaceId,
      status: 'proposed',
      scope: 'ads',
      rule_text: lesson.text,
      rule_key: lessonKey(lesson.text),
      origin_reason: `The automatic ad check failed "${check}" on ${failedAds.length} of this brand's ads.`,
      failure_signature: adCheckSignature(check),
      targets: lesson.targets,
      check_spec: { bans: [] },
      hit_count: failedAds.length,
      last_seen_at: at,
      evidence: [{ source: 'ad_auto_check', check, generation_ids: failedAds.slice(0, 20), at }],
    })
    if (error) {
      console.error('[ads/check-lessons] lesson not proposed', { workspaceId, check, message: error.message })
      continue
    }
    proposed.push(check)
  }
  return { proposed }
}
