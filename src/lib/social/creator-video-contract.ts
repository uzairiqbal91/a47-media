export const CREATOR_SOCIAL_PLATFORMS = ['youtube', 'instagram', 'tiktok'] as const
export type CreatorSocialPlatform = typeof CREATOR_SOCIAL_PLATFORMS[number]

export function isCreatorSocialPostingEnabled(): boolean {
  return process.env.NEXT_PUBLIC_CREATOR_SOCIAL_POSTING === 'true'
}

export interface CreatorVideoSocialSettings {
  youtube: { title: string; privacy: 'public' | 'private' | 'unlisted' }
  tiktok: {
    privacy: 'PUBLIC_TO_EVERYONE' | 'MUTUAL_FOLLOW_FRIENDS' | 'SELF_ONLY'
    is_ai_generated: true
    allow_comment: boolean
    allow_duet: boolean
    allow_stitch: boolean
  }
}

export interface CreatorVideoSocialDraftInput {
  caption: string
  platforms: CreatorSocialPlatform[]
  cover_seconds: number
  cover_path: string | null
  vertical_path: string | null
  settings: CreatorVideoSocialSettings
}

export interface CreatorVideoSocialDraft extends CreatorVideoSocialDraftInput {
  generation_id: string
  publisher_id: string
  updated_at: string
}

export interface CreatorVideoSocialPost {
  generation_id: string
  platform: CreatorSocialPlatform
  attempt_id: string
  status: 'uploading' | 'completed' | 'failed'
  provider_post_id?: string | null
  url: string | null
  error_message: string | null
  submitted_at: string
  updated_at: string
}

export interface CreatorVideoSocialResponse {
  draft: CreatorVideoSocialDraftInput | null
  posts: CreatorVideoSocialPost[]
  mediaUrl: string | null
  coverUrl: string | null
  verticalUrl: string | null
}

export function defaultCreatorVideoSocialDraft(title = ''): CreatorVideoSocialDraftInput {
  return {
    caption: '', platforms: [], cover_seconds: 0, cover_path: null, vertical_path: null,
    settings: {
      youtube: { title, privacy: 'public' },
      tiktok: { privacy: 'SELF_ONLY', is_ai_generated: true, allow_comment: false, allow_duet: false, allow_stitch: false },
    },
  }
}
