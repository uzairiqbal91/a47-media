/**
 * ENG-1215 — one approval covers a video carousel and the carousel it was made from.
 *
 * Andre, 10 Oct: posting the first video carousel took two approvals, the carousel's (so a reel could
 * be added as slide 1) and the finished video carousel's. A video carousel may now be made from a
 * carousel still waiting for review, and a PERSON approving the video carousel approves that carousel
 * too, in the same request. That carousel was never looked at on its own, so its own checks run first
 * (the ones that hold an unattended approval: lessons, standing rules, numbers, reader notes, slide
 * checks; plus own copy with unsupported claims, pictures still being made, and missing slide QA). One
 * failing approves nothing, and the reason names the check.
 *
 * Only the person's review route calls this: the agent and an API key may never approve a video
 * carousel (`agentVideoApprovalRefusal`), so they never reach a carousel through one. Rejecting the
 * video carousel leaves its carousel as it was.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { articlePicturesRefusal } from '@/lib/content/article-pictures-state'
import { carouselQaHasHardBlocker, carouselRequiresQaEvidence, readCarouselQaFromCarouselCopy } from '@/lib/content/carousel-qa-snapshot'
import { isVideoCarouselContent } from '@/lib/content/agent-media-kinds'
import { autoApprovalBlockers, readAutoApprovalChecks, type AutoApprovalBlocker } from '@/lib/editorial/sweep/approve-from-plan'
import { loadActiveLessonIds } from '@/lib/learning/lessons'
import { AI_PERSON_LIKENESS_CODE, PERSON_CHECK_CODES } from '@/lib/content/no-photo-picture-subject'
import { NAMED_PERSON_PORTRAIT } from '@/lib/content/carousel-subject-requirement'

import { staleVideoCarouselReason } from './video-carousel-source'

/** A carousel in these states is still waiting for a person: the video carousel's approval covers it. */
export const WAITING_FOR_REVIEW = ['draft', 'pending_review'] as const

export type CarouselWithVideo =
  /** Nothing else to approve: not a video carousel, or its carousel is already approved or posted. */
  | { kind: 'alone' }
  /** Its carousel is waiting for review and passed its checks: approve it in the same request. */
  | { kind: 'with_carousel'; carouselId: string; slides: string[] }
  /** Nothing may be approved: the plain reason, and the check that failed when one did. */
  | { kind: 'refused'; status: number; code: string; error: string; check?: string }

const refused = (status: number, code: string, error: string, check?: string): CarouselWithVideo =>
  ({ kind: 'refused', status, code, error, ...(check ? { check } : {}) })

/** The checks' own names, in the words the card shows. PURE. */
export function blockerSentence(blockers: readonly AutoApprovalBlocker[]): string {
  return blockers.map((blocker) => blocker.detail.replace(/\.$/, '')).join('; ')
}

/**
 * What approving this piece also approves. Reads only server-written records: the video carousel's
 * own `content.video_carousel_of` and the carousel's stored checks, never anything from the request.
 */
export async function carouselApprovedWithVideo(
  service: SupabaseClient,
  piece: { client_workspace_id: string | null; content: unknown; generated_image_urls?: string[] | null; carousel_copy?: unknown },
): Promise<CarouselWithVideo> {
  if (!isVideoCarouselContent(piece.content)) return { kind: 'alone' }
  const carouselId = (piece.content as { video_carousel_of?: unknown } | null)?.video_carousel_of
  // The publisher refuses one that does not say (staleVideoCarouselReason); nothing more to approve.
  if (typeof carouselId !== 'string') return { kind: 'alone' }

  const { data, error } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, review_status, content_class, hero_image, carousel_copy')
    .eq('id', carouselId)
    .maybeSingle()
  if (error) return refused(503, 'video_carousel_source_unreadable', 'The carousel behind this video carousel could not be checked, so nothing was approved. Try again.')
  const carousel = data as { client_workspace_id: string | null; review_status: string | null; content_class: string | null; hero_image: unknown; carousel_copy: unknown } | null
  if (!carousel || carousel.client_workspace_id !== piece.client_workspace_id) {
    return refused(409, 'video_carousel_source_missing', 'The carousel behind this video carousel no longer exists, so it cannot be approved.')
  }
  if (carousel.review_status === 'approved' || carousel.review_status === 'published') return { kind: 'alone' }
  if (!(WAITING_FOR_REVIEW as readonly (string | null)[]).includes(carousel.review_status)) {
    return refused(409, 'video_carousel_source_rejected', 'The carousel this video carousel was made from was rejected, so it cannot be approved. Make a new video carousel from a carousel you want to post.')
  }

  // Re-rendered or re-worded since the video carousel was made: the person never saw these slides
  // (a re-render also resets a carousel to draft, which would otherwise read as "waiting").
  const stale = await staleVideoCarouselReason(service, piece, { beforeApproval: true })
  if (stale) return refused(409, 'video_carousel_stale', `Nothing was approved: ${stale}`)

  // The carousel's own checks, as its own approval would run them.
  if (carousel.content_class === 'own_copy_unsupported') {
    return refused(422, 'video_carousel_source_checks', 'Nothing was approved: its carousel is the client\'s own copy and makes claims no source backs. Open the carousel, check the flagged claims and approve it on its own first.', 'own_copy')
  }
  const picturesWait = articlePicturesRefusal(carousel.hero_image, 'approve')
  if (picturesWait) return refused(409, 'video_carousel_source_checks', `Nothing was approved: ${picturesWait}`, 'pictures')
  if (carouselRequiresQaEvidence(carousel.carousel_copy)) {
    const qa = readCarouselQaFromCarouselCopy(carousel.carousel_copy)
    if (!qa) return refused(422, 'video_carousel_source_checks', 'Nothing was approved: its carousel\'s slides have not all been rendered and checked yet.', 'carousel_qa')
    if (carouselQaHasHardBlocker(qa)) return refused(422, 'video_carousel_source_checks', 'Nothing was approved: a slide of its carousel failed its copy or render check. Fix the carousel first.', 'carousel_qa')
    // ENG-2231 — an AI likeness of a real person is approved by someone who looked at that slide, never in passing.
    // ENG-2385 — nor a portrait on an event slide. ENG-2402 — nor a photo found under a shorter form of the name.
    const personCheck = PERSON_CHECK_CODES.find((code) => qa.reasonCodes.includes(code))
    if (personCheck !== undefined) return refused(422, 'video_carousel_source_checks', `Nothing was approved: a slide of its carousel shows ${personCheck === AI_PERSON_LIKENESS_CODE ? 'an AI-made image of a real person' : personCheck === NAMED_PERSON_PORTRAIT ? 'a portrait, not a photo of the event' : 'a photo found under a shorter form of the person\'s name'}. Open the carousel, check that slide and approve it on its own first.`, 'carousel_qa')
  }
  let blockers: AutoApprovalBlocker[]
  try {
    const checks = await readAutoApprovalChecks(service, carouselId)
    const activeLessonIds = checks?.lesson_check && carousel.client_workspace_id ? await loadActiveLessonIds(service, carousel.client_workspace_id) : null
    blockers = checks ? autoApprovalBlockers(checks, activeLessonIds) : []
  } catch {
    return refused(503, 'video_carousel_source_unreadable', 'The carousel\'s checks could not be read, so nothing was approved. Try again.')
  }
  if (blockers.length > 0) {
    return refused(422, 'video_carousel_source_checks', `Nothing was approved: its carousel did not pass its checks. ${blockerSentence(blockers)}. Open the carousel to fix it or approve it on its own.`, blockers[0]?.check)
  }
  return { kind: 'with_carousel', carouselId, slides: piece.generated_image_urls ?? [] }
}

/**
 * Approve the waiting carousel as the person who approved its video carousel. Only from a waiting
 * state (a carousel rejected meanwhile is never flipped back) and only with the slides the video
 * carousel shows (a re-render between the check and this write is never approved). True when it is
 * approved now.
 */
export async function approveCarouselWithVideo(service: SupabaseClient, carouselId: string, slides: readonly string[], reviewerId: string, at: string): Promise<boolean> {
  const { data, error } = await service
    .from('content_outputs')
    .update({ review_status: 'approved', reviewed_by: reviewerId, reviewed_at: at })
    .eq('id', carouselId)
    .in('review_status', [...WAITING_FOR_REVIEW])
    .eq('generated_image_urls', JSON.stringify(slides))
    .select('id')
    .maybeSingle()
  if (error) return false
  if (data) return true
  // Matched nothing: approved meanwhile (by someone else) is fine; anything else is not.
  const { data: now } = await service.from('content_outputs').select('review_status').eq('id', carouselId).maybeSingle()
  const status = (now as { review_status?: string } | null)?.review_status
  return status === 'approved' || status === 'published'
}
