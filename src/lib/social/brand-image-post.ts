/**
 * ENG-2202 — posting a brand picture from the brand's Ads page.
 *
 * The picture's piece (brand-image-piece.ts) goes through `preparePublish` / `submitPublish`, the
 * publisher every Mission Control post uses. The caller has already checked the person may post for
 * this brand (owner or staff, `brandPosterFromSession`); the publisher checks again from the piece's
 * own `client_workspace_id`. Pressing Post is the person's approval: it is recorded on the piece
 * (`reviewed_by`), then the approval gate reads it. A platform already posted or posting is refused by
 * the publisher's claim (`try_claim_post_upload`), so the same picture is never posted twice there.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { onContentEdited } from '@/lib/compliance/gate'
import { preparePublish, type PreparedPublish } from '@/lib/social/publish-headless'
import {
  BrandImagePostError,
  ensureBrandImagePiece,
  findBrandImagePiece,
  loadFiledBrandImage,
} from '@/lib/social/brand-image-piece'

/** Where the Ads page posts a picture: the brand-post platforms that take a single image (YouTube does not). */
export const BRAND_IMAGE_PLATFORMS = ['instagram', 'tiktok'] as const
export type BrandImagePlatform = (typeof BRAND_IMAGE_PLATFORMS)[number]

export const BRAND_IMAGE_CAPTION_MAX = 2200

export type BrandImagePost = {
  attempt_id: string
  platform: BrandImagePlatform
  status: 'uploading' | 'completed' | 'failed'
  url: string | null
  error_message: string | null
}

export type BrandImagePostState = { posts: BrandImagePost[]; caption: string }

const ALREADY = 'This picture is already posted there, or still posting.'

function isPlatform(value: unknown): value is BrandImagePlatform {
  return typeof value === 'string' && (BRAND_IMAGE_PLATFORMS as readonly string[]).includes(value)
}

/** The posts this picture's piece has, as the Ads page shows them. */
export async function brandImagePostState(service: SupabaseClient, workspaceId: string, imageId: string): Promise<BrandImagePostState> {
  const piece = await findBrandImagePiece(service, workspaceId, imageId)
  if (!piece) return { posts: [], caption: '' }
  const { data, error } = await service
    .from('content_output_posts')
    .select('id, platform, status, url, error_message')
    .eq('content_output_id', piece.id)
  if (error) throw new BrandImagePostError('Could not read this picture\'s posts. Please try again.', 503)
  const posts: BrandImagePost[] = []
  for (const row of (data ?? []) as Array<{ id: string; platform: string; status: string; url: string | null; error_message: string | null }>) {
    if (!isPlatform(row.platform)) continue
    const status = row.status === 'completed' || row.status === 'failed' ? row.status : 'uploading'
    posts.push({ attempt_id: row.id, platform: row.platform, status, url: row.url ?? null, error_message: row.error_message ?? null })
  }
  const text = piece.content?.text
  return { posts, caption: typeof text === 'string' ? text : '' }
}

export type BrandImagePostRequest = { caption: string; platforms: BrandImagePlatform[]; tiktokPublic: boolean }

/** Only the caption, the platforms and TikTok's who-sees-it choice can be sent. */
export function readBrandImagePostRequest(body: Record<string, unknown>): BrandImagePostRequest {
  if (Object.keys(body).some((key) => key !== 'caption' && key !== 'platforms' && key !== 'tiktokPublic')) {
    throw new BrandImagePostError('Only the caption and the chosen accounts can be sent.')
  }
  const caption = typeof body.caption === 'string' ? body.caption.trim() : ''
  if (!caption) throw new BrandImagePostError('Write a caption first.')
  if (Array.from(caption).length > BRAND_IMAGE_CAPTION_MAX) throw new BrandImagePostError(`Keep the caption under ${BRAND_IMAGE_CAPTION_MAX} characters.`)
  const platforms = Array.isArray(body.platforms) ? [...new Set(body.platforms)] : []
  if (platforms.length === 0 || !platforms.every(isPlatform)) throw new BrandImagePostError('Choose Instagram or TikTok.')
  if (body.tiktokPublic !== undefined && typeof body.tiktokPublic !== 'boolean') throw new BrandImagePostError('Choose who sees the TikTok post.')
  return { caption, platforms, tiktokPublic: body.tiktokPublic === true }
}

export type BrandImagePostOutcome = {
  accepted: PreparedPublish[]
  refused: Array<{ platform: BrandImagePlatform; error: string; status: number }>
}

export type BrandImagePostDeps = {
  prepare?: typeof preparePublish
  edited?: typeof onContentEdited
}

/**
 * Prepares the picture's post on each chosen platform. Every gate runs here; nothing is sent yet.
 * The caller hands `accepted` to `submitPublish` once it has answered.
 */
export async function prepareBrandImagePost(
  service: SupabaseClient,
  input: { workspaceId: string; imageId: string; userId: string } & BrandImagePostRequest,
  deps: BrandImagePostDeps = {},
): Promise<BrandImagePostOutcome> {
  const image = await loadFiledBrandImage(service, input.imageId, input.workspaceId)
  const piece = await ensureBrandImagePiece(service, image, input.workspaceId)

  // The caption the post goes out with, kept on the piece so Mission Control and post_it show it too.
  const content = { ...(piece.content ?? {}), text: input.caption }
  const { error: captionError } = await service.from('content_outputs').update({ content }).eq('id', piece.id)
  if (captionError) throw new BrandImagePostError('Could not save the caption. Please try again.', 503)
  try {
    await (deps.edited ?? onContentEdited)(service, piece.id, input.userId)
  } catch (editError) {
    console.error('[social/brand-image-post] compliance edit hook failed', editError instanceof Error ? editError.message : 'unknown')
  }

  // Pressing Post is this person's approval, recorded before the approval gate reads it.
  const { data: stamped, error: stampError } = await service
    .from('content_outputs')
    .update({ review_status: 'approved', reviewed_by: input.userId, reviewed_at: new Date().toISOString() })
    .eq('id', piece.id)
    .in('review_status', ['draft', 'pending_review'])
    .select('id')
  if (stampError) throw new BrandImagePostError('Could not post just now. Please try again.', 503)
  const approvedNow = (stamped ?? []).length > 0

  const prepare = deps.prepare ?? preparePublish
  const outcome: BrandImagePostOutcome = { accepted: [], refused: [] }
  for (const platform of input.platforms) {
    const prepared = await prepare(service, {
      contentOutputId: piece.id,
      workspaceId: input.workspaceId,
      platform,
      actorUserId: input.userId,
      publisherUserId: input.userId,
      captionOverride: input.caption,
      // TikTok asks who sees a post; it starts as only me, as the Ads page's video post does.
      payload: platform === 'tiktok' ? { privacy: input.tiktokPublic ? 'public' : 'private' } : null,
      reason: { kind: 'operator' },
    })
    if (prepared.ok) {
      outcome.accepted.push(prepared)
      continue
    }
    const already = prepared.refusal.code === 'already_in_flight'
    outcome.refused.push({
      platform,
      error: already ? ALREADY : prepared.refusal.reason,
      status: prepared.http?.status ?? (already ? 409 : 400),
    })
  }

  // Nothing will go out: the approval this call recorded is taken back.
  if (approvedNow && outcome.accepted.length === 0) {
    await service
      .from('content_outputs')
      .update({ review_status: piece.review_status ?? 'draft', reviewed_by: null, reviewed_at: null })
      .eq('id', piece.id)
      .eq('review_status', 'approved')
      .eq('reviewed_by', input.userId)
  }
  return outcome
}
