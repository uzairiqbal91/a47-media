/**
 * Map a prepared Newsroom post onto the Postiz Public API create shape.
 *
 * Media must be uploaded first (`/upload-from-url`). Signed Supabase URLs expire
 * and must not be passed straight into create.
 */

import type { PostType } from '@/lib/social/posting-registry'
import {
  findIntegration,
  uploadFromUrl,
  type PostizError,
  type PostizMediaFile,
} from '@/lib/social/postiz-client'
import type { SocialPlatform } from '@/lib/social/post-helpers'

export type PostizPublishInput = {
  placement?: 'reels' | 'stories' | 'timeline'
  payload?: Record<string, unknown> | null
}

export interface PreparedMediaItem {
  url: string
  thumbnail_timestamp_ms?: number
  thumbnail_url?: string
}

export async function uploadMediaForPostiz(
  items: PreparedMediaItem[],
): Promise<Array<{ id: string; path: string; thumbnailTimestamp?: number }>> {
  const uploaded: Array<{ id: string; path: string; thumbnailTimestamp?: number }> = []
  for (const item of items) {
    const file = await uploadFromUrl(item.url)
    uploaded.push({
      id: file.id,
      path: file.path,
      ...(typeof item.thumbnail_timestamp_ms === 'number'
        ? { thumbnailTimestamp: item.thumbnail_timestamp_ms }
        : {}),
    })
  }
  return uploaded
}

export async function uploadOptionalUrl(url: string | undefined): Promise<PostizMediaFile | null> {
  if (!url) return null
  try {
    return await uploadFromUrl(url)
  } catch {
    return null
  }
}

function youtubeTitle(caption: string, payload?: Record<string, unknown> | null): string {
  const fromPayload = typeof payload?.title === 'string' ? payload.title.trim() : ''
  const raw = (fromPayload || caption.trim() || 'Video').slice(0, 100)
  return raw.length >= 2 ? raw : `${raw} video`.slice(0, 100)
}

function youtubeVisibility(payload?: Record<string, unknown> | null): 'public' | 'private' | 'unlisted' {
  const value = payload?.privacy
  if (value === 'private' || value === 'unlisted' || value === 'public') return value
  return 'public'
}

function instagramPostType(
  _postType: PostType,
  input: PostizPublishInput,
): 'post' | 'story' {
  const fromPayload = input.payload?.placement
  if (fromPayload === 'stories' || input.placement === 'stories') return 'story'
  return 'post'
}

export function postizSettingsFor(
  platform: SocialPlatform,
  _providerType: string,
  postType: PostType,
  input: PostizPublishInput,
  caption: string,
  cover?: PostizMediaFile | null,
): Record<string, unknown> {
  switch (platform) {
    case 'instagram':
      return {
        post_type: instagramPostType(postType, input),
      }
    case 'youtube':
      return {
        title: youtubeTitle(caption, input.payload),
        type: youtubeVisibility(input.payload),
        selfDeclaredMadeForKids: 'no',
        ...(cover ? { thumbnail: { id: cover.id, path: cover.path } } : {}),
      }
    case 'tiktok':
      return {
        title: (typeof input.payload?.title === 'string' ? input.payload.title : caption).slice(0, 90),
        privacy_level: 'PUBLIC_TO_EVERYONE',
        duet: true,
        stitch: true,
        comment: true,
        autoAddMusic: postType === 'single_photo' || postType === 'multi_photo' ? 'yes' : 'no',
        brand_content_toggle: false,
        brand_organic_toggle: false,
        video_made_with_ai: true,
        content_posting_method: 'DIRECT_POST',
      }
    case 'x':
      return { who_can_reply_post: 'everyone' }
    default:
      return {}
  }
}

export async function preparePostizSubmission(args: {
  integrationId: string
  platform: SocialPlatform
  postType: PostType
  caption: string
  input: PostizPublishInput
  media: PreparedMediaItem[]
}): Promise<{
  integrationId: string
  providerType: string
  images: Array<{ id: string; path: string; thumbnailTimestamp?: number }>
  settings: Record<string, unknown>
}> {
  const integration = await findIntegration(args.integrationId)
  if (!integration) {
    const postizError: PostizError = {
      status: 409,
      message: 'This channel is not a Postiz connection. Connect the account again before posting.',
      isAuthError: false,
    }
    throw Object.assign(new Error(`Postiz API error: ${postizError.message}`), { postizError })
  }
  const providerType = integration.identifier

  const images = await uploadMediaForPostiz(args.media)
  const coverUrl = args.platform === 'youtube' ? args.media.find((item) => item.thumbnail_url)?.thumbnail_url : undefined
  const cover = await uploadOptionalUrl(coverUrl)
  return {
    integrationId: args.integrationId,
    providerType,
    images,
    settings: postizSettingsFor(
      args.platform,
      providerType,
      args.postType,
      args.input,
      args.caption,
      cover,
    ),
  }
}

