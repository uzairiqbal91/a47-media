'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { recordRejectionLearning } from '@/lib/learning/record-rejection'
import { proposeUniversalLesson } from '@/lib/learning/universal-ad-lessons'
import { parseCheckVerdictForm } from '@/lib/ads/ad-review-audit'
import { isMissingSchema } from '@/lib/ads/ad-review-trace'
import { parseAiCheck, parseReviewForm } from '@/lib/ads/ad-review-view'
import { requireStaff } from '../../require-staff'

export type SaveAdReviewState =
  | { status: 'idle' }
  | { status: 'saved'; note?: string }
  | { status: 'error'; message: string }

const LESSON_QUEUED_NOTE = 'This comment will also become a lesson for this brand.'
const LESSON_FAILED_NOTE = 'Its comment could not be turned into a lesson.'
/** ENG-2100 — "This applies to every brand" on a Fix or Drop: what happened to the proposal. */
const UNIVERSAL_PROPOSED_NOTE = 'It is also proposed as a lesson for every brand, on Ad review → Universal lessons. Andre approves it first.'
const universalSkippedNote = (why: string) => `It was not proposed for every brand: ${why}.`
/** ENG-2099 — a Keep with a yes is a good example for the brand. It makes no lesson. */
const GOOD_EXAMPLE_NOTE = 'This ad is now a good example for this brand’s video ad plans and Enhance, for 30 days (the newest 5 are used).'

/** What the lesson distiller is shown of the rejected video. */
function adVideoPiece(video: { brand_category: string; template: string; hook: string }) {
  return {
    caption: '',
    slides: [],
    snippet: `A ${video.brand_category} test ad video. Template: ${video.template}. Hook: ${video.hook}`.slice(0, 600),
  }
}

/**
 * ENG-1891 — save one keep / fix / drop review. A server action is a public endpoint, so it re-runs
 * the `is_staff` gate itself (logged out → login, not staff or an RPC error → /dashboard) before any
 * service-role write. The reviewer is the logged-in user and the workspace is the video's own,
 * read from the database: neither comes from the form.
 *
 * A Keep with "would stop scrolling = yes" is a good example for that brand (ENG-2099): the review row
 * is the example, read by `loadAdGoodExamples`. A Keep never makes a lesson.
 *
 * ENG-2100 — with "This applies to every brand" ticked, a Fix or Drop with a comment is also proposed
 * as a universal lesson (`proposeUniversalLesson`, a neutral rewrite), awaited so the note says
 * whether it was. It waits for Andre's approval on Ad review → Universal lessons.
 *
 * A Fix or Drop with a comment also becomes a lesson for that workspace through the ENG-892 path
 * (`recordRejectionLearning`), after the response, as the review routes do. It makes paid Haiku
 * calls (OpenRouter). The review is saved first; a learning failure never loses it.
 */
export async function saveAdReview(_prev: SaveAdReviewState, formData: FormData): Promise<SaveAdReviewState> {
  const { userId } = await requireStaff('mission-control/ads/review/save')

  const parsed = parseReviewForm(formData)
  if (!parsed.ok) return { status: 'error', message: parsed.error }
  const { videoId, verdict, stopScrolling, comment, universal } = parsed.value

  const service = await createServiceClient()
  const { data: video, error: videoError } = await service
    .from('ad_test_videos')
    .select('id, client_workspace_id, brand_category, template, hook')
    .eq('id', videoId)
    .maybeSingle()
  if (videoError) {
    console.error('[mission-control/ads/review] video read failed:', videoError)
    return { status: 'error', message: 'The review could not be saved. Try again in a minute.' }
  }
  if (!video) return { status: 'error', message: 'This video could not be found.' }

  const { data: review, error } = await service
    .from('ad_reviews')
    .insert({
      ad_test_video_id: video.id,
      client_workspace_id: video.client_workspace_id,
      verdict,
      stop_scrolling: stopScrolling,
      comment,
      reviewer_id: userId,
    })
    .select('id')
    .single()
  if (error || !review) {
    console.error('[mission-control/ads/review] review save failed:', error)
    return { status: 'error', message: 'The review could not be saved. Try again in a minute.' }
  }

  revalidatePath(`/mission-control/ads/review/${video.id}`)
  revalidatePath('/mission-control/ads/review')

  // ENG-2099 — a Keep never makes a lesson or a ban. With a yes, the review itself is the good example.
  if (verdict === 'keep') return stopScrolling ? { status: 'saved', note: GOOD_EXAMPLE_NOTE } : { status: 'saved' }
  if (!comment) return { status: 'saved' }

  const learning = {
    client: service,
    workspaceId: video.client_workspace_id,
    contentOutputId: null,
    createdBy: userId,
    rejectionReason: comment,
    piece: adVideoPiece(video),
    // One lesson capture per saved review: a replayed `after()` teaches once.
    rejectionKey: `ad-review:${review.id}`,
    // ENG-2006 — an ad lesson: read only by the video-ad paths, never by carousels or chat.
    scope: 'ads' as const,
  }
  try {
    after(async () => {
      try {
        await recordRejectionLearning(learning)
      } catch (err) {
        console.error('[mission-control/ads/review] lesson capture failed:', err instanceof Error ? err.message : err)
      }
    })
  } catch (err) {
    console.error('[mission-control/ads/review] lesson capture could not start:', err instanceof Error ? err.message : err)
    return { status: 'saved', note: LESSON_FAILED_NOTE }
  }
  if (!universal) return { status: 'saved', note: LESSON_QUEUED_NOTE }
  // ENG-2100 — awaited (one Haiku call), so the reviewer is told whether it was proposed. A neutral
  // rewrite waits as a pending universal lesson; it reaches no ad until Andre approves it.
  let universalNote: string
  try {
    const outcome = await proposeUniversalLesson(service, { reviewId: review.id, proposedBy: userId, comment })
    universalNote = 'proposed' in outcome ? UNIVERSAL_PROPOSED_NOTE : universalSkippedNote(outcome.skipped)
  } catch (err) {
    console.error('[mission-control/ads/review] universal lesson proposal failed:', err instanceof Error ? err.message : err)
    universalNote = universalSkippedNote('the rewrite failed')
  }
  revalidatePath('/mission-control/ads/review/universal')
  return { status: 'saved', note: `${LESSON_QUEUED_NOTE} ${universalNote}` }
}

export type SaveCheckVerdictState = { status: 'idle' } | { status: 'saved' } | { status: 'error'; message: string }

const VERDICT_SAVE_FAILED = 'This could not be saved. Try again in a minute.'

/**
 * ENG-2265 — "Was the AI right?" on one check of one AI check run. A server action is a public
 * endpoint, so it re-runs the `is_staff` gate itself before any service-role read or write. The form
 * names the run and the check; the server confirms the run exists and that its result has that check.
 * The reviewer is the logged-in user. Append-only: marking again adds a row, and the newest counts.
 */
export async function saveCheckVerdict(_prev: SaveCheckVerdictState, formData: FormData): Promise<SaveCheckVerdictState> {
  const { userId } = await requireStaff('mission-control/ads/review/check-verdict')

  const parsed = parseCheckVerdictForm(formData)
  if (!parsed.ok) return { status: 'error', message: parsed.error }
  const { runId, checkId, verdict, note } = parsed.value

  const service = await createServiceClient()
  const { data: run, error: runError } = await service
    .from('ad_check_runs')
    .select('id, ad_test_video_id, result')
    .eq('id', runId)
    .maybeSingle()
  if (runError) {
    console.error('[mission-control/ads/review] check run read failed:', runError)
    return { status: 'error', message: VERDICT_SAVE_FAILED }
  }
  const check = run ? parseAiCheck((run as { result: unknown }).result) : null
  if (!run || !check?.checks.some((c) => c.id === checkId)) return { status: 'error', message: 'This check could not be found.' }

  const { error } = await service
    .from('ad_check_verdicts')
    .insert({ ad_check_run_id: runId, check_id: checkId, verdict, note, reviewer_id: userId })
  if (error) {
    console.error('[mission-control/ads/review] check verdict save failed:', error)
    return {
      status: 'error',
      message: isMissingSchema(error) ? "The audit isn't set up yet, so this can't be saved." : VERDICT_SAVE_FAILED,
    }
  }

  const videoId = (run as { ad_test_video_id: string | null }).ad_test_video_id
  if (videoId) revalidatePath(`/mission-control/ads/review/${videoId}`)
  revalidatePath('/mission-control/ads/review')
  return { status: 'saved' }
}
