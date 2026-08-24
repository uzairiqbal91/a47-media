/**
 * AI Avatar Studio — configuration, preset registry, and credit costing.
 *
 * One engine (HeyGen Avatar IV), one resolution (1080p), one aspect ratio (9:16).
 * Verified contract: the adjacent provider implementation and tests
 */

// ============================================================
// Engine / output (fixed for v1)
// ============================================================
export const AVATAR_RESOLUTION = '1080p' as const
export const AVATAR_ASPECT_RATIO = '9:16' as const

// ============================================================
// Limits & pricing (env-overridable)
// ============================================================
export const MAX_SCRIPT_CHARS = 900
/** Hard provider/billing safety ceiling for the synthesized WAV and resulting avatar video. */
export const MAX_AVATAR_DURATION_SECONDS = 300

/** User-facing credit rate. Avatar IV ≈ $0.067/s → 2 cr/s ≈ 79–86% margin. */
export const AVATAR_CREDITS_PER_SECOND =
  parseInt(process.env.AVATAR_CREDITS_PER_SECOND ?? '2', 10) || 2

/** Minimum balance (credits) required to start a render (pre-flight, advisory). */
export const AVATAR_MIN_CREDIT_FLOOR =
  parseInt(process.env.AVATAR_MIN_CREDIT_FLOOR ?? '2', 10) || 2

/** HeyGen's global API ceiling is 10 concurrent jobs (shared across ALL users). */
export const MAX_HEYGEN_CONCURRENT =
  parseInt(process.env.MAX_HEYGEN_CONCURRENT ?? '10', 10) || 10

/** Per-user hourly render cap (fairness against the scarce global pool). */
export const MAX_USER_HOURLY_AVATARS =
  parseInt(process.env.MAX_USER_HOURLY_AVATARS ?? '20', 10) || 20

/** Global kill-switch. Set AVATAR_STUDIO_ENABLED='false' to disable submits (fail-closed). */
export function isAvatarStudioEnabled(): boolean {
  return process.env.AVATAR_STUDIO_ENABLED !== 'false'
}

/** credits = ceil(audio seconds) × rate. Audio length determines video length. */
export function calculateAvatarCreditCost(audioDurationSec: number): number {
  return Math.max(1, Math.ceil(audioDurationSec)) * AVATAR_CREDITS_PER_SECOND
}

/** Fail closed before persistence, billing, upload, or provider submission. */
export function assertAvatarDurationWithinLimit(audioDurationSec: number): number {
  if (
    !Number.isFinite(audioDurationSec)
    || audioDurationSec <= 0
    || audioDurationSec > MAX_AVATAR_DURATION_SECONDS
  ) {
    throw new Error(`Avatar audio duration must be between 0 and ${MAX_AVATAR_DURATION_SECONDS} seconds`)
  }
  return audioDurationSec
}

/** Generating an avatar portrait (GPT Image 2, 9:16) costs this many credits. */
export const AVATAR_PORTRAIT_CREDITS =
  parseInt(process.env.AVATAR_PORTRAIT_CREDITS ?? '1', 10) || 1

export const MAX_PORTRAIT_PROMPT_CHARS = 1000

// ============================================================
// Scene controls — user-selectable framing / lighting / props that feed the
// portrait prompt. `icon` is a lucide icon name resolved in the UI.
// ============================================================
export interface SceneOption { id: string; label: string; icon: string; fragment: string }

export const AVATAR_FRAMING_OPTIONS: readonly SceneOption[] = [
  { id: 'front', label: 'Front', icon: 'User', fragment: 'facing the camera directly at eye level with a slight downward angle, looking into the lens' },
  { id: 'three_quarter', label: '3/4', icon: 'UserRound', fragment: 'turned about three-quarters toward the camera at eye level, eyes to the lens' },
  { id: 'profile', label: 'Side', icon: 'ScanFace', fragment: 'a near-side-profile view, face turned to the side but eyes glancing toward the camera' },
] as const

export const AVATAR_LIGHTING_OPTIONS: readonly SceneOption[] = [
  { id: 'soft', label: 'Soft studio', icon: 'Sun', fragment: 'soft, even three-point studio lighting (large softbox key at 45°, gentle fill, subtle rim/hair light), flattering with no harsh shadows' },
  { id: 'dramatic', label: 'Dramatic', icon: 'Contrast', fragment: 'dramatic moody low-key cinematic lighting, a strong directional key light and deep soft shadows' },
  { id: 'warm', label: 'Warm', icon: 'Flame', fragment: 'warm golden ambient lighting with a cozy tone' },
  { id: 'neon', label: 'Neon', icon: 'Zap', fragment: 'a modern creator studio lit with colourful neon RGB accent lights glowing in the blurred background' },
] as const

export const AVATAR_PROP_OPTIONS: readonly SceneOption[] = [
  { id: 'mic', label: 'Podcast mic', icon: 'Mic', fragment: 'a professional podcast microphone on a boom arm in the foreground' },
  { id: 'headphones', label: 'Headphones', icon: 'Headphones', fragment: 'wearing sleek over-ear studio headphones' },
  { id: 'bookshelf', label: 'Bookshelf', icon: 'Library', fragment: 'a tastefully styled bookshelf softly blurred in the background' },
] as const

export interface SceneSelection { framing?: string; lighting?: string; props?: string[] }

export function isValidFraming(id: string | undefined): boolean {
  return !!id && AVATAR_FRAMING_OPTIONS.some(o => o.id === id)
}
export function isValidLighting(id: string | undefined): boolean {
  return !!id && AVATAR_LIGHTING_OPTIONS.some(o => o.id === id)
}
export function filterValidProps(ids: string[] | undefined): string[] {
  return (ids ?? []).filter(id => AVATAR_PROP_OPTIONS.some(o => o.id === id))
}

/**
 * Build a professional PODCAST / STUDIO talking-head portrait prompt for GPT Image 2
 * (the source for HeyGen Avatar IV), composed from the user's description + their
 * scene selections (framing / lighting / props). Defaults: front + soft studio.
 */
export function buildPortraitPrompt(description: string, scene: SceneSelection = {}): string {
  const framing = AVATAR_FRAMING_OPTIONS.find(o => o.id === scene.framing) ?? AVATAR_FRAMING_OPTIONS[0]
  const lighting = AVATAR_LIGHTING_OPTIONS.find(o => o.id === scene.lighting) ?? AVATAR_LIGHTING_OPTIONS[0]
  const props = filterValidProps(scene.props).map(id => AVATAR_PROP_OPTIONS.find(o => o.id === id)!).filter(Boolean)
  const hasMic = props.some(p => p.id === 'mic')

  return [
    `Professional podcast studio portrait photograph of ${description.trim()}.`,
    `A single person, head and upper shoulders, centered and filling a vertical 9:16 frame with slight headroom, ${framing.fragment}, with a warm, confident expression.`,
    `Lighting: ${lighting.fragment}.`,
    'Modern podcast set background, tastefully blurred with shallow depth of field (85mm portrait lens, natural bokeh).',
    props.length ? `Also include: ${props.map(p => p.fragment).join(', ')}.` : '',
    'Photorealistic, natural skin texture and pores, crisp focus on the eyes, true-to-life colour, high detail, 4k.',
    `No text, no captions, no watermark, no logos${hasMic ? '' : ', no microphone in front of the face'}, no hands, single person only.`,
  ].filter(Boolean).join(' ')
}

// ============================================================
// Preset avatars (closed allowlist — client sends id, never an image_key)
// Populated by scripts/upload-avatar-presets.ts. heygenAssetId = the upload's
// data.id, passed to v3 as image.asset_id.
// ============================================================
export interface PresetAvatar {
  id: string         // stable client-facing id
  name: string       // display name
  angle: 'front' | 'side'
  previewUrl: string // picker thumbnail
  avatarId: string   // HeyGen stock avatar_id (rendered natively vertical via v2)
}

export const PRESET_AVATARS: readonly PresetAvatar[] = [
  // Seeded 2026-06-22 by scripts/upload-avatar-presets.mjs (HeyGen stock studio looks).
  // Rendered via v2 /v2/video/generate (avatar_id) → native full-bleed 9:16, no cropping.
  {
    id: 'abigail-upper-body',
    name: 'Abigail',
    angle: 'front',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/1ad51ab9fee24ae88af067206e14a1d8_44250/preview_target.webp',
    avatarId: 'Abigail_expressive_2024112501',
  },
  {
    id: 'aubrey-upper-body',
    name: 'Aubrey',
    angle: 'front',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/c1794f8106eb4f9391b3f7283473ca9c_44710/preview_talk_1.webp',
    avatarId: 'Aubrey_expressive_2024112701',
  },
  {
    id: 'jonas-upper-body',
    name: 'Jonas',
    angle: 'front',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/b87e55b560894b4190552fbb1fb5ef3c_44430/preview_talk_4.webp',
    avatarId: 'Jonas_expressive_2024112701',
  },
  {
    id: 'marcus-upper-body',
    name: 'Marcus',
    angle: 'front',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/5e3416381f2345569991010c35d5c8cb_45820/preview_target.webp',
    avatarId: 'Marcus_expressive_2024120201',
  },
  // Side / 3-quarter angle looks (HeyGen "_public" studio cutouts). Added 2026-06-23.
  {
    id: 'seema-business-side',
    name: 'Seema',
    angle: 'side',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/cbf1739a848e41cc92b7e888195fe9f0_47930/preview_target.webp',
    avatarId: 'Seema_Business_Side_public',
  },
  {
    id: 'yola-active-speaking-side',
    name: 'Yola',
    angle: 'side',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/9b69ce1846d2455abc4b055d621cb813_43210/preview_talk_5.webp',
    avatarId: 'Yola_Active_Speaking_Side_public',
  },
  {
    id: 'shawn-business-side',
    name: 'Shawn',
    angle: 'side',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/138a39cb5b794709a543f4ddb70f08f1_48280/preview_target.webp',
    avatarId: 'Shawn_Business_Side_public',
  },
  {
    id: 'armando-sweater-side',
    name: 'Armando',
    angle: 'side',
    previewUrl: 'https://files2.heygen.ai/avatar/v3/6aa7211edc3048538569da077618e256_43290/preview_talk_3.webp',
    avatarId: 'Armando_Sweater_Side_public',
  },
] as const

export function getPresetById(id: string): PresetAvatar | undefined {
  return PRESET_AVATARS.find(p => p.id === id)
}

// ============================================================
// DB row type — mirrors public.ai_avatar_generations
// ============================================================
export type AvatarStatus =
  | 'pending' | 'processing' | 'downloading' | 'completed' | 'failed' | 'cancelled'

export interface AiAvatarGeneration {
  id: string
  publisher_id: string
  avatar_source: 'preset' | 'upload' | 'generated'
  preset_id: string | null
  portrait_url: string | null
  heygen_image_key: string | null
  heygen_audio_asset_id: string | null
  voice_slug: string
  script: string
  audio_duration_sec: number | null
  final_duration_sec: number | null
  credits_charged: number
  credits_refunded: boolean
  status: AvatarStatus
  external_task_id: string | null
  storage_path: string | null
  video_url: string | null
  thumbnail_url: string | null
  reupload_status: string | null
  completed_via: 'poll' | 'webhook' | null
  error_code: 'retryable' | 'content_reject' | 'provider' | 'timeout' | null
  error_message: string | null
  consent_given_at: string | null
  processing_started_at: string | null
  created_at: string
  updated_at: string
  completed_at: string | null
}
