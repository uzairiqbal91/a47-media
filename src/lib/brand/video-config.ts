/**
 * Brand Kit Video config — the per-workspace defaults that steer the agent's native video tool
 * (`generate_video`): which voice narrates, the house visual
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
import { isCarouselEnding, safeCarouselEndingLine, type CarouselEnding } from '@/lib/brand/carousel-ending-setting'

/** Quality / resolution tier for the render (feeds the model-aware credit cost). */
export const VIDEO_QUALITY_TIERS = ['720p', '1080p'] as const
export type VideoQualityTier = (typeof VIDEO_QUALITY_TIERS)[number]

/**
 * Which catalogue {@link VideoConfig.voiceSlug} names.
 *
 * There are two, they are maintained by different code, and their slugs are independent:
 * `video_voices` is the ElevenLabs narration list the video pipeline was built on;
 * `voice_samples` is the much larger studio catalogue (DashScope + ElevenLabs + ILMU), and it is
 * the one the Brand Setup voice picker offers because every row in it has a playable preview.
 *
 * They do not collide TODAY, which is exactly why storing a bare slug is a trap: the day someone
 * adds a `voice_samples` row named `liam`, every workspace reading a bare `liam` would silently
 * change voice. Storing the catalogue makes resolution a lookup rather than a search.
 */
export const VOICE_SOURCES = ['voice_samples'] as const
export type VoiceSource = (typeof VOICE_SOURCES)[number]

/**
 * What an absent `voiceSource` means. Every row written before ENG-481 PR 2 stored a
 * `video_voices` slug, so absence is that catalogue and NOT "unknown" — a stored voice must keep
 * resolving after this ships.
 */
export const LEGACY_VOICE_SOURCE: VoiceSource = 'voice_samples'

export interface VideoConfig {
  /** Which catalogue {@link voiceSlug} belongs to. Always resolved when `voiceSlug` is set,
   *  defaulting to {@link LEGACY_VOICE_SOURCE} for rows written before the catalogue was
   *  recorded. Meaningless — and omitted — when `voiceSlug` is null. */
  voiceSource: VoiceSource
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
  /**
   * ENG-2330 — how a product brand's carousel ends, when the brand chose ("on the product" or "on the last point"; the
   * follow card is `always_end_card`). Kept here because this is the kit's one settings object every writer reads back
   * and keeps; it changes only through the brand-kit route's `carousel_ending`, as the voice does. `null`: never chosen.
   */
  carouselEnding: Exclude<CarouselEnding, 'follow'> | null
  /** ENG-2330 — the brand's own short line under the product's name on the closing slide. */
  carouselEndingLine: string | null
}

/** The native-default video config: vertical, with everything else native. */
export function defaultVideoConfig(): VideoConfig {
  return {
    voiceSource: LEGACY_VOICE_SOURCE,
    voiceSlug: null,
    visualStyle: null,
    aspectRatio: DEFAULT_ASPECT_RATIO,
    preferredModel: null,
    qualityTier: null,
    carouselEnding: null,
    carouselEndingLine: null,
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

  let voiceSlug: string | null = null
  if (obj.voiceSlug != null) {
    const r = nonEmptyString.safeParse(obj.voiceSlug)
    if (r.success) voiceSlug = r.data
    else drop('voiceSlug', r.error)
  }
  // Read only beside a slug: a source without one names nothing, and letting it through would put
  // a value in the field that the serializer then drops, so a round trip would not be stable.
  if (voiceSlug && obj.voiceSource != null) {
    const r = z.enum(VOICE_SOURCES).safeParse(obj.voiceSource)
    if (r.success) {
      resolved.voiceSource = r.data
      resolved.voiceSlug = voiceSlug
    } else {
      drop('voiceSource', r.error)
    }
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

  if (isCarouselEnding(obj.carouselEnding) && obj.carouselEnding !== 'follow') resolved.carouselEnding = obj.carouselEnding
  resolved.carouselEndingLine = safeCarouselEndingLine(obj.carouselEndingLine)

  return resolved
}

/**
 * Serialize a {@link VideoConfig} back to the jsonb persisted on `brand_kits.video_config`.
 * Null / native-default fields are OMITTED so the stored object stays minimal and an unset field
 * is genuinely absent (not stored as an explicit null the reader must special-case).
 */
export function serializeVideoConfig(config: Partial<VideoConfig>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (config.voiceSlug) {
    out.voiceSlug = config.voiceSlug
    out.voiceSource = 'voice_samples'
  }
  if (config.visualStyle) out.visualStyle = config.visualStyle
  // aspectRatio is stored only when it diverges from the vertical default.
  if (config.aspectRatio && config.aspectRatio !== DEFAULT_ASPECT_RATIO) out.aspectRatio = config.aspectRatio
  if (config.preferredModel) out.preferredModel = config.preferredModel
  if (config.qualityTier) out.qualityTier = config.qualityTier
  if (config.carouselEnding) out.carouselEnding = config.carouselEnding
  if (config.carouselEndingLine) out.carouselEndingLine = config.carouselEndingLine
  return out
}
