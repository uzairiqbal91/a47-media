export interface Publisher {
  id: string
  publisher_id: string
  name: string | null
  display_name: string | null
  bio: string | null
  phone: string | null
  timezone: string | null
  avatar_url: string | null
  avatar_color_index: number
  default_lens_id: string | null
  default_format: string | null
  interests: string[]
  full_platform_access: boolean
  is_staff: boolean
  created_at: string
  updated_at: string
}

export interface UserPreferences {
  id: string
  publisher_id: string
  email_notifications: boolean
  content_alerts: boolean
  weekly_digest: boolean
  automation_rule: 'ask_everytime' | 'notify_everytime' | 'dont_ask'
  created_at: string
  updated_at: string
}

/**
 * A `social_connections` row.
 *
 * Client surfaces select only the public columns (see use-social-connections.ts
 * and IntegrationsTab.tsx), so the server-only fields are optional here rather
 * than forcing every browser query to over-select. `postforme_account_id` in
 * particular is a provider identifier that must not reach the browser.
 */
export interface SocialConnection {
  id: string
  publisher_id?: string
  platform: 'facebook' | 'x' | 'linkedin' | 'instagram' | 'youtube' | 'tiktok'
  connected: boolean
  platform_user_id: string | null
  platform_username: string | null
  /** Server-side only — never selected by a browser query. */
  postforme_account_id?: string | null
  connected_at: string | null
  expires_at?: string | null
  created_at?: string
  updated_at?: string
  /** NULL for a personal/self-serve connection; set for a per-client binding (ENG-89). */
  client_workspace_id?: string | null
}

export interface ContentOutputPost {
  id: string
  publisher_id: string
  content_output_id: string
  platform: 'youtube' | 'tiktok' | 'facebook' | 'x' | 'linkedin' | 'instagram' | string
  method: 'api' | 'manual' | 'copy' | string
  status: 'queued' | 'uploading' | 'completed' | 'failed' | string
  external_id: string | null
  url: string | null
  error_message: string | null
  payload: any
  created_at: string
  updated_at: string
}

export interface Credits {
  id: string
  publisher_id: string
  balance: number
  created_at: string
  updated_at: string
}

export interface CreditTransaction {
  id: string
  publisher_id: string
  type: 'purchase' | 'deduction' | 'bonus' | 'refund'
  amount: number
  description: string | null
  related_run_id: string | null
  stripe_payment_id: string | null
  balance_after: number
  created_at: string
}

export interface Lens {
  id: string
  publisher_id: string
  name: string
  created_at: string
  // ─── New (U4) ───
  // Links the lens to a client workspace in the Clients section pipeline.
  // NULL on legacy operator-scoped lenses; combined with `lens_type`
  // uniquely identifies the lens row for a client.
  client_workspace_id: string | null
  // One of 'sample' | 'qa' | 'master' for Clients pipeline; NULL on legacy
  // operator-scoped lenses. Mirrors lens_versions.lens_type so we don't
  // have to join just to know what kind of lens we're dealing with.
  lens_type: 'sample' | 'qa' | 'master' | null
}

export interface LensVersion {
  id: string
  lens_id?: string
  version_number: number
  json_payload: LensJson | any
  is_current: boolean
  is_definitive?: boolean
  created_at: string
  // ─── New (U2) ───
  created_by: string | null
  lens_type: 'sample' | 'qa' | 'master'
}

export interface LensJson {
  identity: {
    name: string
    tagline: string
    mission: string
    coreTopics: string[]
  }
  audience: {
    primary: string
    psychographics: string
    painPoints: string[]
    contentNeeds: string[]
  }
  voice: {
    tone: string[]
    personality: string
    languageStyle: string
    signaturePhrases: string[]
  }
  editorial: {
    perspectives: string[]
    approachToNews: string
    uniqueAngles: string[]
    avoidTopics: string[]
  }
  values: {
    coreBelief: string
    principles: string[]
    controversialStances: string[]
  }
  differentiation: {
    competitorGaps: string
    uniqueValue: string
    recognizableElements: string[]
  }
}

// ============================================
// CLIENTS SECTION (U2) — interview + audit log
// ============================================

export interface ClientInterview {
  id: string
  client_workspace_id: string
  am_user_id: string | null
  interview_date: string | null
  transcript: string | null
  interview_question_set: Record<string, unknown>
  captured_answers: Record<string, unknown>
  field_origin_flags: Record<string, boolean>
  created_at: string
  updated_at: string
  archived_at: string | null
}

export type ClientWorkspaceAuditField =
  | 'am_user_id'
  | 'editorial_owner_name'
  | 'next_refresh_due'
  | 'definitive_transition'
  // ─── New (editorial-guideline pipeline, U1) ───
  // Widened in lockstep with the DB CHECK extension migration
  // 20260511_extend_audit_log_for_editorial_guideline.sql.
  | 'editorial_guideline_generated'
  | 'editorial_guideline_approved'
  | 'editorial_guideline_rolled_back'

export interface ClientWorkspaceAuditEvent {
  id: string
  client_workspace_id: string
  field: ClientWorkspaceAuditField
  old_value: unknown
  new_value: unknown
  changed_by: string
  changed_at: string
}

// ============================================
// EDITORIAL GUIDELINES (U1)
// ============================================
//
// Parent + version log for the per-client editorial guideline. Mirrors the
// lenses → lens_versions shape used elsewhere in the Clients pipeline. See
// supabase/migrations/20260511_create_editorial_guidelines.sql and
// supabase/migrations/20260511_create_editorial_guideline_versions.sql for
// the schema and column semantics.

export interface EditorialGuideline {
  id: string
  client_workspace_id: string
  created_at: string
  // Nullable timestamp reserved for future soft-delete; unused in v1.
  archived_at: string | null
}

// The seven status markers governing how each field was populated and
// whether it has been confirmed.
//
// M7 (B6 review): the canonical declaration lives in
// `src/lib/clients/editorial-guideline-types.ts` next to the rest of the
// editorial-guideline detail types. This module re-exports it so older
// callers that import from `@/types/database` keep compiling. Prefer
// importing from `@/lib/clients/editorial-guideline-types` in new code.
export type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

// Top-level shape of the JSONB payload stored in
// editorial_guideline_versions.json_payload. Detail types — SectionValue,
// FieldValueWithMarker, OperationalQuestionSet — are declared in U2's
// schema-spec module (src/lib/clients/editorial-guideline-types.ts) and
// re-exported as needed. This row-type module only fixes the top-level
// shape so the persistence layer (U3) can type its JSONB reads/writes.
export interface EditorialGuidelinePayload {
  schema_version: 1
  // Keyed by SectionDescriptor.id (e.g. 'section_3', 'appendix_a'). Value
  // shape governed by U2's SectionValue type.
  sections: Record<string, unknown>
  // Populated by the Question Generator (U4). Null on freshly-seeded
  // guidelines.
  question_set: unknown | null
  // Debounced auto-saved transcript paste; null when no transcript draft
  // has been pasted in the current session.
  transcript_draft: string | null
  // ISO timestamp of the last successful extractor run; null on a
  // never-extracted guideline.
  last_extraction_at: string | null
}

export interface EditorialGuidelineVersion {
  id: string
  editorial_guideline_id: string
  // Human-facing monotonic counter. Increments only on generation /
  // extraction-merge / rollback.
  version_number: number
  json_payload: EditorialGuidelinePayload
  // The text the agent reads (loadBrandIdentity serves this, filtered on is_approved).
  // On an APPROVED row it is the approval-time SNAPSHOT and only re-approval may change it —
  // never an edit, or approval would stop gating what the agent sees. On a DRAFT it mirrors
  // json_payload (refreshed on save) so the Brand tab and pre-approval consumers read real
  // markdown instead of the NULL a fresh insert ships with. Null only before the first render.
  rendered_markdown: string | null
  is_current: boolean
  is_approved: boolean
  approved_by: string | null
  approved_at: string | null
  // Snapshot of approver display name at approval time.
  approved_by_name: string | null
  // Snapshot of `version` at the most recent approval; null until first
  // approval. Used to compute the "Edits since approval" indicator.
  version_at_approval: number | null
  // CAS optimistic-lock token, bumped on every in-place draft edit.
  version: number
  created_by: string | null
  created_at: string
  updated_at: string
  archived_at: string | null
}

export interface NewsArticle {
  id: number
  news_id: string
  title: string
  summary: string
  deep_research_article?: string
  category: string
  geo_region: string
  trending_velocity: 'high' | 'medium' | 'low'
  sources: any[]
  date: string
  editor_approved: boolean
  source_type?: 'editorial' | 'user_search' | 'user_topic'
  publisher_id?: string
  search_keyword?: string
  original_url?: string
  topic_tags?: string[] | null
}

export interface FormatSpec {
  id: string
  format: 'video' | 'audio' | 'text' | 'graphic'
  spec_name: string
  spec_details: any
  is_active: boolean
}

export interface Run {
  id: string
  publisher_id: string
  news_id: string | null // null for skipped runs with no matching article
  lens_version_id: string
  format_spec_id: string
  status: 'pending' | 'generating' | 'complete' | 'completed' | 'failed' | 'skipped'
  selected_angle_index?: number
  selected_style_index?: number
  automation_id?: string
  skip_reason?: string
  video_type_id?: string | null
  presenter_id?: string | null
  background_id?: string | null
  voice_name?: string | null
  created_at: string
  completed_at?: string
}

export interface Artifact {
  id: string
  run_id: string
  artifact_type: 'angles' | 'styles' | 'storyboard'
  content: any
  prompt_version_id?: string
  created_at: string
}

export interface ContentOutput {
  id: string
  run_id: string
  format: 'video' | 'audio' | 'text' | 'graphic'
  spec_name: string
  content: any
  regeneration_feedback?: string
  version_number: number
  is_current: boolean
  created_at: string
  infographic_image?: InfographicImageMetadata | null
  carousel_structure?: CarouselStructure | null
  carousel_copy?: CarouselCopy | null
  generated_image_urls?: string[] | null
  audio_file?: AudioFileMetadata | null
  hero_image?: HeroImageMetadata | null
  video_url?: string | null
  video_status?: 'processing' | 'completed' | 'failed' | null
  video_progress?: number | null
  video_stage?: string | null
}

// ============================================
// CLONED VOICE TYPE DEFINITIONS
// ============================================

export type ClonedVoiceStatus = 'registering' | 'ready' | 'failed'

export interface ClonedVoice {
  id: string
  publisher_id: string
  name: string
  dashscope_voice_id: string | null
  dashscope_model: string              // e.g. "qwen3-tts-vc-2026-01-22"
  preferred_name: string               // DashScope preferred_name (max 16 chars, alphanumeric + underscore)
  status: ClonedVoiceStatus
  ref_audio_path: string | null        // Supabase storage path
  ref_text: string | null              // Transcript of reference audio
  sample_duration_seconds: number | null
  error_message: string | null
  created_at: string
  updated_at: string
}

// ============================================
// STOCK VOICE (from voice_samples table)
// ============================================

export interface StockVoice {
  voice_id: string
  voice_label: string
  slug: string
  description: string
  gender: string
  public_url: string
  provider: 'dashscope' | 'elevenlabs'
  model: string
}

// ============================================
// AUDIO FILE TYPE DEFINITIONS (TTS output)
// ============================================

export interface AudioFileMetadata {
  file_url: string            // Signed URL for playback
  storage_path: string        // e.g. "user123/run456/v1/audio.wav"
  voice_id: string            // e.g. "Cherry" or ElevenLabs voice ID
  guest_voice_id?: string     // e.g. "Neil" — only for podcast (2-person) format
  provider: 'dashscope' | 'elevenlabs'  // TTS provider used
  model: string               // "qwen3-tts-instruct-flash" or "eleven_multilingual_v2"
  generated_at: string
  total_segments: number      // How many script segments were stitched
  news_id: string
  content_version: number     // Which content_outputs version this was synthesised from
  migrated?: boolean          // True for episodes migrated from podcast_episodes table
}

// ============================================
// VIDEO TYPE DEFINITIONS
// ============================================

export type VideoWorkerMode = 'presenter' | 'voiceover' | 'kinetic'

export interface VideoType {
  id: string
  slug: string
  name: string
  description: string | null
  icon: string | null
  worker_mode: VideoWorkerMode
  storyboard_rules: string | null
  expander_rules: string | null
  scene_config: Record<string, unknown> | null
  is_active: boolean
  sort_order: number
  created_at: string
  updated_at: string
}

// ============================================
// PRESENTER / VOICE / BACKGROUND DEFINITIONS
// ============================================

export interface Presenter {
  id: string
  publisher_id: string | null
  slug: string
  name: string
  gender: 'male' | 'female'
  default_voice: string
  video_prompt_base: string
  negative_prompt: string
  thumbnail_url: string | null
  heygen_image_key: string | null
  heygen_talking_photo_id: string | null
  is_active: boolean
  sort_order: number
  created_at: string
  updated_at: string
}

export interface PresenterBackground {
  id: string
  publisher_id: string | null
  slug: string
  name: string
  description: string | null
  thumbnail_url: string | null
  prompt_fragment: string
  is_active: boolean
  sort_order: number
  created_at: string
}

export interface PresenterComposite {
  id: string
  presenter_id: string
  background_id: string
  composite_url: string
  is_active: boolean
}

export interface TtsVoice {
  id: string
  name: string
  gender: 'male' | 'female'
  description: string | null
  sample_url: string | null
  is_active: boolean
}

// ============================================
// VIDEO VOICES (ElevenLabs voice registry)
// ============================================

export type ElevenLabsModel = 'eleven_multilingual_v2' | 'eleven_flash_v2_5'

export interface VideoVoice {
  id: string
  name: string
  slug: string
  elevenlabs_voice_id: string
  elevenlabs_model: ElevenLabsModel
  sample_url: string | null
  created_by: string | null
  is_default: boolean
  status: 'active' | 'inactive'
  created_at: string
  updated_at: string
}

// ============================================
// STORYBOARD TYPE DEFINITIONS
// ============================================

// Video Storyboard Types
export interface VideoBeat {
  beat_number: string
  timing: string
  shot_type: 'extreme close-up' | 'close-up' | 'medium' | 'wide' | 'establishing'
  visual_description: string
  narration: string
  audio_notes?: string
  on_screen_text?: string
  article_anchor?: string
}

export interface VideoAct {
  act_name: string
  timing: string
  beats: VideoBeat[]
}

export interface VideoStructure {
  acts: VideoAct[]
  retention_hooks: string[]
  b_roll_opportunities: string[]
}

// Audio Storyboard Types
export interface AudioSegment {
  segment_name: string
  timing: string
  duration_minutes: number
  script_or_points: string | string[] // String for word-for-word, array for bullet points
  pacing_cues?: string[]
  article_anchor?: string
}

export interface SoundDesignElement {
  timing: string
  element: string // e.g., "THEME MUSIC: upbeat, fade under"
}

export interface AudioStructure {
  segments: AudioSegment[]
  sound_design: SoundDesignElement[]
  segue_suggestions?: string[]
}

// Text Storyboard Types
export interface TextTitle {
  text: string
  character_count: number
  seo_keyword?: string
}

export interface TextIntroduction {
  hook: string
  stakes: string
  preview: string
  word_count_target: number
}

export interface TextSubsection {
  heading_level: 'H3' | 'H4'
  title: string
  content_outline: string[]
  word_count_target?: number
}

export interface TextSection {
  heading_level: 'H2' | 'H3'
  title: string
  subsections?: TextSubsection[]
  content_outline?: string[]
  word_count_target: number
  article_anchor?: string
}

export interface TextConclusion {
  summary: string
  cta: string
  word_count_target: number
}

export interface TextStructure {
  title: TextTitle
  introduction: TextIntroduction
  sections: TextSection[]
  conclusion: TextConclusion
  seo_notes?: string[]
}

// Graphic Storyboard Types
export interface VisualHierarchy {
  entry_point: string
  primary_focal_point: string
  flow_direction: string
}

export interface GraphicSlide {
  slide_number: number
  section_name: string
  headline: string
  visual_description: string
  body_text: string
  layout_notes?: string
  article_anchor?: string
}

export interface DesignSpecs {
  color_palette: string[]
  typography: string
  icon_style: string
  consistency_notes?: string
}

export interface GraphicStructure {
  visual_hierarchy: VisualHierarchy
  slides_or_sections: GraphicSlide[]
  design_specs: DesignSpecs
  /** ENG-179 R9: the social caption, asked for by the storyboard prompt in the same pass as the copy
   *  and read back by `resolveGraphicCaption`. Optional because every pre-ENG-179 storyboard was
   *  generated without it. */
  caption?: string | null
}

// Universal Storyboard Elements
export interface KeyFact {
  fact: string
  anchor: string
  used_in: string
}

export interface StoryboardGenerationMeta {
  mode: 'storyboard'
  format_type: 'video' | 'audio' | 'text' | 'graphic'
  output: {
    format: string
    spec: string
  }
  selected_angle_id: string
  selected_story_style?: string // Legacy field from old runs
  target_length: string
}

export interface StoryboardQualityChecks {
  detail_level: string
  angle_fidelity: string
  lens_alignment: string
  format_fit: string
  anchor_coverage: string
}

// Complete Storyboard Type (what gets stored in artifacts.content)
export interface NarrativeFramework {
  name: string
  rationale: string
}

export interface Storyboard {
  generation_meta: StoryboardGenerationMeta
  narrative_framework?: NarrativeFramework
  narrative_strategy: string[]
  audience_starting_point: string[]

  // Format-specific structures (only one will be populated)
  video_structure?: VideoStructure
  audio_structure?: AudioStructure
  text_structure?: TextStructure
  graphic_structure?: GraphicStructure

  key_facts: KeyFact[]
  pacing_notes: string[]
  quality_checks: StoryboardQualityChecks
}

// ============================================
// AUTOMATION TYPE DEFINITIONS
// ============================================

export type AutomationStatus = 'active' | 'paused'
export type ScheduleType = 'hourly' | 'daily' | 'weekly'
export type TrendingVelocityFilter = 'low' | 'medium' | 'high'
export type RecencyHours = 6 | 12 | 24 | 48

export interface SelectionCriteria {
  /**
   * Agent-driven automations (dashboard-consolidation Phase 2): the saved natural-language
   * instruction the workspace agent runs each scheduled tick, against the workspace's own brand
   * identity. This is the ONLY field the new engine reads; the article-selection fields below are
   * legacy (the retired pipeline) and are ignored by `runWorkspaceAgentTurn`.
   */
  instruction?: string
  categories?: string[]
  keywords?: string[]              // legacy — kept for backward compat
  topic_description?: string       // natural language topic input (replaces keywords)
  min_trending_velocity?: TrendingVelocityFilter
  recency_hours?: RecencyHours
  source_preferences?: string[]
}

export interface Automation {
  id: string
  publisher_id: string
  client_workspace_id: string | null
  name: string
  status: AutomationStatus
  schedule_type: ScheduleType
  schedule_time?: string // HH:MM:SS format for daily/weekly schedules
  schedule_days?: number[] // [0-6] where 0=Sunday (JS convention), for weekly schedules
  timezone: string
  selection_criteria: SelectionCriteria
  // Agent-driven automations (dashboard-consolidation Phase 2) create with both NULL — the
  // workspace's own approved brand identity is the lens, and the instruction rides in
  // `selection_criteria`. Legacy article-selection automations still carry non-null values.
  format_spec_id: string | null
  lens_id: string | null
  created_at: string
  updated_at: string
  last_run_at?: string
  next_run_at?: string
  run_count: number
}

export interface AutomationWithRelations extends Automation {
  format_specs?: FormatSpec
  lenses?: Lens
}

// ============================================
// NOTIFICATION TYPE DEFINITIONS
// ============================================

export type NotificationType = 'automation_complete' | 'automation_failed' | 'system'

export interface NotificationPreview {
  article_title?: string
  format?: string
  content_preview?: string
}

export interface Notification {
  id: string
  publisher_id: string
  type: NotificationType
  title: string
  message: string
  related_run_id?: string
  related_automation_id?: string
  preview_data: NotificationPreview
  is_read: boolean
  created_at: string
}

// ============================================
// INFOGRAPHIC TYPE DEFINITIONS
// ============================================

/**
 * ENG-179: the render is no longer a precondition of the row. A graphic's `content_outputs` row is
 * written the moment its copy exists, carrying `status: 'pending'` and NO image; the graphics-queue
 * worker fills the render fields in later.
 *
 * Absent on every pre-ENG-179 row, which is why the reading rule is "an image exists iff
 * `image_url` is set" — NEVER "the `infographic_image` object is present". The object is present
 * from the first instant now, and every truthiness check on it would answer yes for a graphic whose
 * picture does not exist yet.
 */
export type InfographicRenderStatus = 'pending' | 'rendering' | 'completed' | 'failed'

export interface InfographicImageMetadata {
  /** Set once the render lands. Absent while queued or after a terminal failure. */
  image_url?: string
  storage_path?: string
  prompt_used?: string
  model?: string
  /** #346: which reference population conditioned the render ('uploaded' | 'scraped' | 'none'). */
  ref_tier?: 'uploaded' | 'scraped' | 'none'
  /** #346: ACCUMULATED refine instructions (each refine renders fresh from the storyboard). */
  style_guidance?: string | null
  mime_type?: string
  generated_at?: string
  news_id: string
  artifact_id: string | null
  text_response?: string | null
  /** ENG-179 render lifecycle. Absent on a legacy row — read it as 'completed'. */
  status?: InfographicRenderStatus
  /** ENG-179 R9: the social caption, generated with the copy and clamped to the platform budget.
   *  It lives HERE and never in `content`, which stays the `'INFOGRAPHIC_FORMAT'` sentinel (KD5). */
  caption?: string | null
  /** Why the render failed, on `status: 'failed'` — shown on the feed card and in chat. */
  error?: string | null
  /** Render attempts spent so far, so a retry starts from a clean budget. */
  attempts?: number
}

// ============================================
// HERO IMAGE TYPE DEFINITIONS
// ============================================

export interface HeroImageMetadata {
  status: 'generating' | 'completed' | 'failed'
  image_url?: string
  storage_path?: string
  prompt_used?: string
  /** Set when the hero is the article's real photo (model `source-photo`): the source page URL the
   *  `image_scrape_url` came from. Absent for AI-generated heroes (which carry `prompt_used`). */
  source_url?: string
  model?: string
  mime_type?: string
  generated_at?: string
  error?: string
}

// ============================================
// CAROUSEL TYPE DEFINITIONS
// ============================================

export interface CarouselSlideStructure {
  position: number
  slide_type: 'intro' | 'content' | 'end_slide'
  template_id: string
  content: Record<string, string>
  requires_image: boolean
}

export interface CarouselStructure {
  graphic_format: string
  total_slides: number
  news_category: 'politics' | 'sports' | 'entertainment' | 'business' | 'weather' | 'science' | 'lifestyle'
  tone: 'breaking' | 'serious' | 'neutral' | 'positive'
  slides: CarouselSlideStructure[]
}

export interface SlideLayerOverride {
  x?: number
  y?: number
  width?: number
  height?: number
  fontSize?: number
  opacity?: number
  hidden?: boolean
  isCustom?: boolean
  contentKey?: string
  fontFamily?: string
  fontWeight?: string
  color?: string
  textAlign?: 'left' | 'center' | 'right'
  lineHeight?: number
}

export interface CarouselSlideCopy {
  position: number
  template_id: string
  content: Record<string, string>
  word_counts: Record<string, number>
  image_url?: string
  layer_overrides?: Record<string, SlideLayerOverride>
}

export interface CarouselCopy {
  story_summary: string
  slides: CarouselSlideCopy[]
}

// ============================================
// TEMPLATE TYPE DEFINITIONS
// ============================================

export type TemplateStatus = 'WORKING' | 'PARTIAL' | 'SKIPPED'
export type SlideType = 'intro' | 'content' | 'end_slide'
export type StoryTone = 'sad' | 'neutral' | 'positive' | 'breaking'
export type ContentSignal =
  | 'quote_personal'
  | 'quote_formal'
  | 'timeline'
  | 'explainer'
  | 'context'
  | 'background'
  | 'visual_story'
  | 'key_fact'
  | 'detailed_narrative'
  | 'long_form'

export interface TemplateSelectionCriteria {
  slide_types: SlideType[]
  tone?: StoryTone[]
  content_signals?: ContentSignal[]
  categories?: string[]
  priority?: number
}

export interface TemplateTextLimit {
  min: number
  max: number
  example?: string
  max_characters?: number
}

export interface TemplateInputField {
  name: string
  type: 'text' | 'image' | 'dynamic_image'
  layer: string
  node_id: string | null
}

export interface CarouselTemplate {
  id: string
  name: string
  category: string
  requires_image: boolean
  status: TemplateStatus
  usage_notes: string
  text_limits: Record<string, TemplateTextLimit>
  input_fields: TemplateInputField[]
  selection_criteria: TemplateSelectionCriteria | null
  figma_node_id?: string
  layout_config?: Record<string, any>
  layer_config?: Record<string, any>
  updated_at?: string
}
