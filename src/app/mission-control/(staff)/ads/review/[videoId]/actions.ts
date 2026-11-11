'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { recordRejectionLearning } from '@/lib/learning/record-rejection'
import { parseReviewForm } from '@/lib/ads/ad-review-view'
import { requireStaff } from '../../require-staff'

export type SaveAdReviewState =
  | { status: 'idle' }
  | { status: 'saved'; note?: string }
  | { status: 'error'; message: string }

const LESSON_QUEUED_NOTE = 'This comment will also become a lesson for this brand.'
const LESSON_FAILED_NOTE = 'Its comment could not be turned into a lesson.'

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
 * A Fix or Drop with a comment also becomes a lesson for that workspace through the ENG-892 path
 * (`recordRejectionLearning`), after the response, as the review routes do. It makes paid Haiku
 * calls (OpenRouter). The review is saved first; a learning failure never loses it.
 */
export async function saveAdReview(_prev: SaveAdReviewState, formData: FormData): Promise<SaveAdReviewState> {
  const { userId } = await requireStaff('mission-control/ads/review/save')

  const parsed = parseReviewForm(formData)
  if (!parsed.ok) return { status: 'error', message: parsed.error }
  const { videoId, verdict, stopScrolling, comment } = parsed.value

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

  if (verdict === 'keep' || !comment) return { status: 'saved' }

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
  return { status: 'saved', note: LESSON_QUEUED_NOTE }
}
