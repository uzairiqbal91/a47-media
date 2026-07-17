/**
 * Brand Kit Video config — the per-workspace defaults that steer the agent's native video tool
 * (`generate_video`): which presenter/avatar to front, which voice narrates, the house visual
 * style + aspect ratio, and the preferred model / quality tier.
 *
 * Stored as `brand_kits.video_config` (jsonb, default `{}`) and surfaced through
 * {@link loadBrandIdentity} as `identity.video`. Every field is OPTIONAL: an unset field resolves
 * to the native tooling default at read time, so a brand kit with no video config is indistinguishable
 * (to the agent) from one that only opts into aspect ratio.
 *
 * `resolveVideoConfig` is deliberately null-safe and NON-throwing — it mirrors `loadBrandIdentity`'s
 * contract (video generation and the agent prompt must never be blocked on branding). A malformed
 * field is DROPPED to its native default (and logged), never surfaced as an error.
 */

import { z } from 'zod'
import {
  STORY_VISUAL_STYLES,
  STORY_ASPECT_RATIOS,
  DEFAULT_ASPECT_RATIO,
  type VisualStyle,
  type StoryAspectRatio,
} from '@/types/story-studio'

/** Quality / resolution tier for the render (feeds the model-aware credit cost). */
export const VIDEO_QUALITY_TIERS = ['720p', '1080p'] as const
export type VideoQualityTier = (typeof VIDEO_QUALITY_TIERS)[number]

export interface VideoConfig {
  /** An AI-avatar preset id or a previously-generated portrait reference the agent fronts for a
   *  talking-head clip. `null` → no configured presenter (agent routes to scene-based). */
  presenterAvatarId: string | null
  /** The narration voice SLUG (a `video_voices.slug`) — NOT a resolved VoiceConfig. The raw
   *  `elevenlabs_voice_id`/dashscope id is server-only (voice-id security rule); the agent resolves
   *  the slug → VoiceConfig at render time. `null` → native TTS default. This is the
   *  workspace-scoped voice #343 later generalizes across formats. */
  voiceSlug: string | null
  /** House art-direction style for keyframes/scenes (Story Studio enum). `null` → native default. */
  visualStyle: VisualStyle | null
  /** Output orientation. ALWAYS resolved (defaults to `9:16`) — the default deliverable is vertical. */
  aspectRatio: StoryAspectRatio
  /** Preferred video model id (e.g. `seedance-2-0`). `null` → auto-route per shot. */
  preferredModel: string | null
  /** Preferred resolution/quality tier. `null` → native default (720p). */
  qualityTier: VideoQualityTier | null
}

/** The native-default video config: vertical, no presenter, everything else native. */
export function defaultVideoConfig(): VideoConfig {
  return {
    presenterAvatarId: null,
    voiceSlug: null,
    visualStyle: null,
    aspectRatio: DEFAULT_ASPECT_RATIO,
    preferredModel: null,
    qualityTier: null,
  }
}

const nonEmptyString = z.string().trim().min(1)

/**
 * Resolve a raw `brand_kits.video_config` jsonb value into a fully-defaulted {@link VideoConfig}.
 * Never throws: a non-object input, a missing field, or a malformed field each fall back to the
 * native default (bad fields are logged, not surfaced). This is the single place native-default
 * fallback happens, so callers can treat every field as present.
 */
export function resolveVideoConfig(raw: unknown): VideoConfig {
  const resolved = defaultVideoConfig()
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return resolved
  const obj = raw as Record<string, unknown>

  const drop = (field: string, err: unknown) =>
    console.warn(`[video-config] dropping malformed "${field}" to native default:`, err)

  if (obj.presenterAvatarId != null) {
    const r = nonEmptyString.safeParse(obj.presenterAvatarId)
    if (r.success) resolved.presenterAvatarId = r.data
    else drop('presenterAvatarId', r.error)
  }

  if (obj.voiceSlug != null) {
    const r = nonEmptyString.safeParse(obj.voiceSlug)
    if (r.success) resolved.voiceSlug = r.data
    else drop('voiceSlug', r.error)
  }

  if (obj.visualStyle != null) {
    const r = z.enum(STORY_VISUAL_STYLES).safeParse(obj.visualStyle)
    if (r.success) resolved.visualStyle = r.data
    else drop('visualStyle', r.error)
  }

  if (obj.aspectRatio != null) {
    const r = z.enum(STORY_ASPECT_RATIOS).safeParse(obj.aspectRatio)
    if (r.success) resolved.aspectRatio = r.data
    else drop('aspectRatio', r.error)
  }

  if (obj.preferredModel != null) {
    const r = nonEmptyString.safeParse(obj.preferredModel)
    if (r.success) resolved.preferredModel = r.data
    else drop('preferredModel', r.error)
  }

  if (obj.qualityTier != null) {
    const r = z.enum(VIDEO_QUALITY_TIERS).safeParse(obj.qualityTier)
    if (r.success) resolved.qualityTier = r.data
    else drop('qualityTier', r.error)
  }

  return resolved
}

/**
 * Serialize a {@link VideoConfig} back to the jsonb persisted on `brand_kits.video_config`.
 * Null / native-default fields are OMITTED so the stored object stays minimal and an unset field
 * is genuinely absent (not stored as an explicit null the reader must special-case).
 */
export function serializeVideoConfig(config: Partial<VideoConfig>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (config.presenterAvatarId) out.presenterAvatarId = config.presenterAvatarId
  if (config.voiceSlug) out.voiceSlug = config.voiceSlug
  if (config.visualStyle) out.visualStyle = config.visualStyle
  // aspectRatio is stored only when it diverges from the vertical default.
  if (config.aspectRatio && config.aspectRatio !== DEFAULT_ASPECT_RATIO) out.aspectRatio = config.aspectRatio
  if (config.preferredModel) out.preferredModel = config.preferredModel
  if (config.qualityTier) out.qualityTier = config.qualityTier
  return out
}
