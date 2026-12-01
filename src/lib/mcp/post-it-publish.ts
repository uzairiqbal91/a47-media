/**
 * Sends a confirmed post through the publishers that already exist.
 * Ad videos use the ENG-2116 claim and submit path. Other drafts use publishContentOutputHeadless.
 */

import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { articlePicturesRefusal } from '@/lib/content/article-pictures-state'
import { brandAdPosterBlock } from '@/lib/social/brand-ad-poster'
import {
  claimCreatorVideoSocialPosts,
  CreatorSocialError,
  getCreatorVideoSocialState,
  loadBrandAdSource,
  submitCreatorVideoSocialPosts,
} from '@/lib/social/creator-video-social'
import {
  defaultCreatorVideoSocialDraft,
  isCreatorSocialPostingEnabled,
  type CreatorSocialPlatform,
} from '@/lib/social/creator-video-contract'
import { publishContentOutputHeadless } from '@/lib/social/publish-headless'
import { settleVendorPost, type PostItSettle } from '@/lib/mcp/post-it-policy'
import type { ReadyPost } from '@/lib/mcp/post-it'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const INSTAGRAM: CreatorSocialPlatform = 'instagram'

export async function publishReadyPost(input: {
  service: SupabaseClient
  post: ReadyPost
  workspaceId: string
  actorUserId: string
  accountId: string
  /** ENG-2414 — an API key called post_it: no person is in front of the post. */
  machineActor: boolean
}): Promise<PostItSettle> {
  if (input.post.kind === 'ad_video') return publishAd(input)
  return publishOutput(input)
}

async function publishOutput(input: {
  service: SupabaseClient
  post: ReadyPost
  workspaceId: string
  actorUserId: string
  machineActor: boolean
}): Promise<PostItSettle> {
  // ENG-2489 — with the switch on, the publisher writes this approval only after its checks pass, so a
  // refused post never flips the piece to approved even for a moment. Off: the stamp-first order below.
  const approveAfterChecks = postItApprovesAfterChecks()
  let stamped = false
  // Only a piece still waiting can get our approval; one already approved (by anyone) is never ours to undo.
  const waitingBefore = approveAfterChecks ? await isWaiting(input.service, input.post.id) : false
  if (!approveAfterChecks) {
    const pictures = await picturesWait(input.service, input.post.id)
    if (pictures) return settleVendorPost({ submitted: 'refused', refusal: pictures })
    stamped = await stampApproved(input.service, input.post.id, input.actorUserId)
  }
  // ENG-2489 — a thrown error after the publisher wrote our approval would leave the piece approved with
  // nothing posted. On a throw, put back an approval of ours (the revert only touches a row still approved
  // by this person) and rethrow.
  const result = await publishContentOutputHeadless(input.service, {
    contentOutputId: input.post.id,
    workspaceId: input.workspaceId,
    platform: 'instagram',
    actorUserId: input.actorUserId,
    publisherUserId: input.actorUserId,
    postNow: true,
    reason: { kind: 'operator' },
    ...(approveAfterChecks ? { approveAs: input.actorUserId } : {}),
    // ENG-2414 — the publisher's own refusal for a piece held for a person check, read from the stored slides.
    ...(input.machineActor ? { machineActor: true } : {}),
    // ENG-2213 — a piece that mirrors an ad has no caption of its own: post the ad's, as previewed.
    // Every other piece posts the caption the preview read with the publisher's own reader.
    // ENG-2325 — refused when that is no longer the caption it would post.
    ...(input.post.captionFromAd ? { captionOverride: input.post.caption } : { expectedCaption: input.post.caption }),
  }).catch(async (error: unknown) => {
    if (stamped || waitingBefore) await revertApproval(input.service, input.post.id, input.actorUserId)
    throw error
  })
  if (!result.ok && result.submitted !== 'unknown' && result.refusal.code !== 'already_in_flight') {
    if (stamped || result.approvalStamped) await revertApproval(input.service, input.post.id, input.actorUserId)
    return settleVendorPost({
      submitted: 'refused',
      refusal: result.refusal.reason,
      // ENG-2492 — the two picture refusals named before the send are the media error they used to be.
      releasesPreview: ['media_error', 'media_not_own', 'media_unverified'].includes(result.refusal.code),
    })
  }
  if (!result.ok && result.submitted === 'unknown') {
    return settleVendorPost({ submitted: 'unknown' })
  }
  const row = await latestOutputPost(input.service, input.post.id)
  if (!result.ok) {
    return settleVendorPost({
      submitted: 'accepted',
      status: row?.status ?? 'queued',
      url: row?.url,
      error: row?.error_message,
      // Another try holds the slot: the row's id may be an earlier attempt's, so nobody may say Sent.
      handedOver: false,
    })
  }
  return settleVendorPost({
    submitted: 'accepted',
    status: row?.status ?? 'queued',
    url: row?.url,
    error: row?.error_message,
    handedOver: Boolean(row?.external_id),
  })
}

async function publishAd(input: {
  service: SupabaseClient
  post: ReadyPost
  workspaceId: string
  actorUserId: string
}): Promise<PostItSettle> {
  if (!isCreatorSocialPostingEnabled()) {
    return settleVendorPost({ submitted: 'refused', refusal: 'Social posting is not enabled.' })
  }
  const actor = await resolveWorkspaceActor(input.workspaceId, input.actorUserId, input.service)
  if (!actor.ok) {
    return settleVendorPost({ submitted: 'refused', refusal: 'Workspace not found or access denied.' })
  }
  const staff = await actor.client.rpc('is_staff', { uid: actor.workspace.created_by })
  const block = brandAdPosterBlock({
    via: actor.via,
    isPersonal: actor.workspace.is_personal === true,
    origin: actor.workspace.origin ?? null,
    creatorIsStaff: staff.data === true,
    staffLookupFailed: Boolean(staff.error),
    allowStaffCreated: true,
  })
  if (block) return settleVendorPost({ submitted: 'refused', refusal: block.error })
  try {
    const source = await loadBrandAdSource(input.service, input.post.id, input.workspaceId)
    const before = await getCreatorVideoSocialState(input.service, source)
    const existing = before.posts.find((post) => post.platform === INSTAGRAM)
    if (existing && existing.status !== 'failed') {
      return settleVendorPost({
        submitted: 'accepted',
        status: existing.status,
        url: existing.url,
        error: existing.error_message,
        handedOver: await adPostHandedOver(input.service, existing.attempt_id),
      })
    }
    const draft = {
      ...defaultCreatorVideoSocialDraft(),
      caption: input.post.caption,
      platforms: [INSTAGRAM],
    }
    const claimed = await claimCreatorVideoSocialPosts(
      input.service,
      source,
      draft,
      [INSTAGRAM],
      input.actorUserId,
    )
    const sent = claimed.length > 0
      ? await submitCreatorVideoSocialPosts(input.service, claimed)
      : { mediaRefusedAttemptIds: [] }
    const after = await getCreatorVideoSocialState(input.service, source)
    const row = after.posts.find((post) => post.platform === INSTAGRAM)
    return settleVendorPost({
      submitted: 'accepted',
      status: row?.status,
      url: row?.url,
      error: row?.error_message,
      handedOver: row ? await adPostHandedOver(input.service, row.attempt_id) : false,
      releasesPreview: row?.status === 'failed' && sent.mediaRefusedAttemptIds.length > 0,
    })
  } catch (error) {
    if (error instanceof CreatorSocialError) {
      return settleVendorPost({ submitted: 'refused', refusal: error.message })
    }
    throw error
  }
}

/** ENG-2317: whether the posting service gave its own id for this try. A lost answer leaves none. Never throws: unknown is no. */
async function adPostHandedOver(service: SupabaseClient, attemptId: string): Promise<boolean> {
  const { data, error } = await service
    .from('creator_video_social_posts')
    .select('provider_post_id')
    .eq('attempt_id', attemptId)
    .maybeSingle()
  return !error && Boolean((data as { provider_post_id?: string | null } | null)?.provider_post_id)
}

/** ENG-2489 — on only when set to exactly `true`. Unset or anything else keeps the stamp-first order. */
export function postItApprovesAfterChecks(): boolean {
  return process.env.POST_IT_APPROVE_AFTER_CHECKS === 'true'
}

async function picturesWait(service: SupabaseClient, postId: string): Promise<string | null> {
  const { data, error } = await service.from('content_outputs').select('hero_image').eq('id', postId).maybeSingle()
  if (error) throw new Error(error.message)
  return articlePicturesRefusal((data as { hero_image?: unknown } | null)?.hero_image, 'publish')
}

async function isWaiting(service: SupabaseClient, postId: string): Promise<boolean> {
  const { data, error } = await service.from('content_outputs').select('review_status').eq('id', postId).maybeSingle()
  if (error) throw new Error(error.message)
  const status = (data as { review_status?: string | null } | null)?.review_status
  return status === 'draft' || status === 'pending_review'
}

async function stampApproved(service: SupabaseClient, postId: string, actorUserId: string): Promise<boolean> {
  const { data, error } = await service
    .from('content_outputs')
    .update({
      review_status: 'approved',
      reviewed_by: actorUserId,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', postId)
    .in('review_status', ['draft', 'pending_review'])
    .select('id')
    .maybeSingle()
  if (error) throw new Error(error.message)
  return Boolean(data)
}

async function revertApproval(service: SupabaseClient, postId: string, actorUserId: string): Promise<void> {
  const { error } = await service
    .from('content_outputs')
    .update({ review_status: 'pending_review', reviewed_by: null, reviewed_at: null })
    .eq('id', postId)
    .eq('review_status', 'approved')
    .eq('reviewed_by', actorUserId)
  if (error) console.error('[post-it] could not put the draft back to waiting', error.message)
}

async function latestOutputPost(
  service: SupabaseClient,
  postId: string,
): Promise<{ status?: string; url?: string | null; error_message?: string | null; external_id?: string | null } | null> {
  const { data, error } = await service
    .from('content_output_posts')
    .select('status, url, error_message, external_id')
    .eq('content_output_id', postId)
    .eq('platform', 'instagram')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data
}
