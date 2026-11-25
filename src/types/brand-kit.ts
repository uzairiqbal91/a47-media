// Brand Kit (Template) Type Definitions

import type { LogoPlacement } from '@/lib/brand/logo-placement'

// Template categories for Figma designs
export type TemplateCategory = 'carousel' | 'story' | 'post' | 'infographic' | 'other'

// Individual template object (Figma link)
export interface BrandKitTemplate {
  id: string           // UUID for unique identification
  name: string         // Display name (e.g., "Instagram Carousel v2")
  figma_url: string    // Publicly accessible Figma link
  category: TemplateCategory
  thumbnail_url?: string // Optional preview image
  created_at?: string
  figma_template_id?: string // Links to a Figma template for auto-rendering
}

// Brand color palette (5 colors)
export interface BrandColors {
  primary: string      // Hex code (e.g., "#3B82F6")
  secondary: string
  accent: string
  background: string
  text: string
}

/** Explicit operator corrections. Missing roles continue resolving from detected brand evidence. */
export type BrandColorOverrides = Partial<BrandColors>

// Default brand colors
export const DEFAULT_BRAND_COLORS: BrandColors = {
  primary: '#000000',
  secondary: '#666666',
  accent: '#3B82F6',
  background: '#FFFFFF',
  text: '#1F2937',
}

// Complete Brand Kit
export interface BrandKit {
  id: string
  publisher_id: string
  client_workspace_id: string | null
  colors: BrandColors
  color_overrides?: BrandColorOverrides | null
  /** ENG-803 — where the logo goes on carousel slides and Graphics; null = follow the reference. */
  logo_placement?: LogoPlacement | null
  templates: BrandKitTemplate[]
  guidelines?: string          // Optional brand guidelines text
  avatar_url?: string          // AI avatar image URL
  cloned_voice_id?: string | null  // FK to cloned_voices table
  /** Serialized agent-native video defaults (jsonb). Shape owned by src/lib/brand/video-config.ts —
   *  read through resolveVideoConfig(), which null-safely fills every field. */
  video_config?: Record<string, unknown>
  /** ENG-980 — "What we can say about ourselves": the brand's approved claims (jsonb array of strings). */
  brand_claims?: unknown
  /** ENG-980 — every claim about the brand stays checked (a regulated client); staff-only. */
  brand_claims_always_checked?: boolean
  /** ENG-997 — "End every carousel with a follow slide". */
  always_end_card?: boolean
  /** ENG-997 — the account the follow slide names, without the @; null = the brand's name. */
  end_card_handle?: string | null
  /** ENG-2227 — the brand's ad music: instruments, feel, tempo. Null = from the brand voice, else the style's. */
  ad_music?: string | null
  created_at: string
  updated_at: string
}

// Form state for editing (client-side)
export interface BrandKitFormState {
  colors: BrandColors
  templates: BrandKitTemplate[]
  guidelines: string
  avatar_url: string
  avatarFile?: File    // For upload handling
}

// API request/response types
export interface BrandKitUpdateRequest {
  colors?: BrandColors
  /** `null` clears every manual role and returns resolution to detected evidence. */
  color_overrides?: BrandColorOverrides | null
  /** ENG-803 — `{position, size}` to set, `null` to go back to following the style reference. */
  logo_placement?: LogoPlacement | null
  templates?: BrandKitTemplate[]
  guidelines?: string
  avatar_url?: string
  /** Raw video defaults; the route canonicalizes via resolveVideoConfig → serializeVideoConfig. */
  video_config?: unknown
  /**
   * The ONLY channel that may change the narration voice (ENG-481). `{slug, source}` sets it,
   * `null` clears it, absent leaves it alone. Deliberately not part of `video_config`, which is
   * written wholesale and therefore cannot distinguish intent from a stale client echo.
   */
  narration_voice?: { slug: string; source?: 'video_voices' | 'voice_samples' } | null
  /** Raw watermark settings; the route canonicalizes via serializeWatermarkSettings. */
  watermark?: unknown
  /** ENG-980 — "What we can say about ourselves": the brand's approved claims, one sentence each. */
  brand_claims?: string[]
  /** ENG-980 — "Always check brand claims (regulated client)". Staff only (403 otherwise). */
  brand_claims_always_checked?: boolean
  /** ENG-997 — "End every carousel with a follow slide". A non-boolean is refused. */
  always_end_card?: boolean
  /** ENG-997 — the handle the follow slide names ("@a47news" or "a47news"); `null` or "" clears it. */
  end_card_handle?: string | null
  /** ENG-2330 — a product brand: how its carousels end ("follow" is the follow switch); `null` = back to its default. */
  carousel_ending?: 'product' | 'last_point' | 'follow' | null
  /** ENG-2330 — the short line under the product's name on the closing slide; `null` or "" clears it. */
  carousel_ending_line?: string | null
  /** ENG-2227 — the brand's ad music: instruments, feel, tempo. Null = from the brand voice, else the style's. */
  ad_music?: string | null
  /** ENG-1036 — the reel style: 'headline_top' | 'headline_strip' | 'brand_frame'; `null` = template 1. */
  reel_template?: string | null
}

export interface BrandKitResponse {
  success: boolean
  brandKit?: BrandKit
  error?: string
}

// Template form state
export interface TemplateFormState {
  name: string
  figma_url: string
  category: TemplateCategory
  thumbnail_url: string
}

// Validation helpers
export const TEMPLATE_CATEGORIES: { value: TemplateCategory; label: string }[] = [
  { value: 'carousel', label: 'Carousel' },
  { value: 'story', label: 'Story' },
  { value: 'post', label: 'Post' },
  { value: 'infographic', label: 'Infographic' },
  { value: 'other', label: 'Other' },
]

export const MAX_TEMPLATES = 50
export const MAX_GUIDELINES_LENGTH = 5000
export const MAX_AVATAR_SIZE = 10 * 1024 * 1024 // 10MB
export const ALLOWED_AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
