type MusicGenerationRow = {
  id: string
  publisher_id: string
  media_request_id: string
  track_type: 'song' | 'background'
  length: 'clip' | 'full'
  brief: string
  lyric_mode: 'generated' | 'provided' | null
  provided_lyrics: string | null
  generated_lyrics: string | null
  model: 'lyria-3-clip-preview' | 'lyria-3.5'
  interaction_id: string | null
  workflow_run_id: string | null
  status: 'queued' | 'generating' | 'completed' | 'failed' | 'indeterminate'
  output_path: string | null
  output_byte_size: number | null
  output_duration_sec: number | null
  credits_charged: number
  credits_refunded: boolean
  error_code: string | null
  reconciliation_resolution: 'completed-confirmed-delivery' | 'refund-confirmed-nondelivery' | null
  reconciliation_evidence: string | null
  reconciliation_operator: string | null
  reconciled_at: string | null
  indeterminate_alerted_at: string | null
  created_at: string
  updated_at: string
  started_at: string | null
  completed_at: string | null
}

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
 * and WorkspaceConnectors.tsx), so the server-only fields are optional here rather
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
  type: 'purchase' | 'deduction' | 'bonus' | 'refund' | 'reservation' | 'reservation_release'
  amount: number
  description: string | null
  related_run_id: string | null
  stripe_payment_id: string | null
  balance_after: number
  created_at: string
  media_request_id?: string | null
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
  // ─── New (ENG-171 U7 operator override) ───
  // Widened in lockstep with the DB CHECK extension migration
  // 20260726_extend_audit_log_for_claim_check_override.sql. Records an operator
  // publishing over a COMPLETED adverse publish-time claim-check verdict; a judge
  // FAILURE is never overridable, so no row of this kind can exist for an outage.
  | 'claim_check_override'
  // ─── New (ENG-266 client workspace rename) ───
  // Widened in lockstep with the DB CHECK extension migration
  // 20260809_extend_audit_log_for_workspace_rename.sql. Records a rename of a client workspace;
  // old_value / new_value carry the display names. Unlike `claim_check_override`, shipping this
  // value BEFORE its migration does not fail closed — `logProtectedFieldChanges` is best-effort, so
  // the rename would succeed while its audit row was silently rejected.
  | 'name'
  // ─── New (§15 U7 compliance clearance) ───
  // Widened in lockstep with the DB CHECK extension migration
  // 20260817_extend_audit_log_for_guideline_override.sql. Records A47 STAFF publishing a piece
  // whose Section-15 compliance verdict refuses. DISTINCT from `claim_check_override` on purpose:
  // the two gates diverge on the outage case (a §15 judge failure publishes, a claim-check judge
  // failure is not overridable by anyone), and the counts surface has to be able to say which gate
  // a human waved through. Like `claim_check_override` and unlike `name`, shipping this value
  // before its migration fails CLOSED — the clearance refuses when its audit write is rejected.
  | 'guideline_gate_override'
  // ─── New (onboarding board skip) ───
  // Widened in lockstep with the DB CHECK extension inside the migration
  // 20260828_01_skipped_brand_sources.sql. Records an operator deciding to build a client WITHOUT
  // an optional brand source, so an unreadable one cannot block go-live; old_value / new_value
  // carry the whole skipped set, which is what makes an un-skip legible as its own event.
  // Like `name` and unlike `claim_check_override`, shipping this before its migration fails OPEN:
  // the skip itself succeeds and only the audit row is rejected, which is the right trade for a
  // decision whose entire purpose is to unblock someone.
  | 'onboarding_source_skipped'
  // ─── New (ENG-436 U2 test-client switch) ───
  // Widened in lockstep with the DB CHECK extension migration
  // 20260828_03_extend_audit_log_for_test_flag.sql. Records staff flagging or
  // unflagging a workspace as a test client; old_value/new_value are booleans.
  | 'is_test'
  // ─── New (ENG-1144 billing account) ───
  // Widened in lockstep with 20261008_01_workspace_billing_account.sql. Records staff picking
  // (or clearing) the client account that pays for the workspace; values are publisher ids.
  | 'billing_publisher_id'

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
  // The FULL document render — the human-facing record (export endpoint, Brand tab) and the
  // agent's FALLBACK for approvals that predate U16. On an APPROVED row it is the approval-time
  // SNAPSHOT and only re-approval may change it — never an edit, or approval would stop gating
  // what the agent sees. On a DRAFT it mirrors json_payload (refreshed on save) so the Brand tab
  // and pre-approval consumers read real markdown instead of the NULL a fresh insert ships with.
  // Null only before the first render.
  rendered_markdown: string | null
  // U16 (ENG-258 · R46/KTD19): the text the agent reads. Approval-time snapshot of the
  // asserted business rules (GENERATION_VIEW_FIELD_KEYS), written by approveCurrentVersion in the
  // same CAS UPDATE as rendered_markdown; loadApprovedEditorialGuideline prefers it. NULL = a
  // pre-U16 approval (loader falls back to rendered_markdown; the repair arm or the next
  // re-approval fills it). Column ships in
  // supabase/migrations/20260807_guideline_rendered_generation_markdown.sql.
  rendered_generation_markdown: string | null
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
  research_posture?: 'evergreen' | 'current_news' | null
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

/**
 * ⚠ THIS ROW TYPE IS HAND-MAINTAINED AND HAS BEEN STALE BEFORE.
 *
 * `content_class` existed in the database and in live code for weeks without appearing here, and
 * nothing failed — reads of `content_outputs` go through hand-written selects behind a double cast
 * (`src/lib/social/verify-ownership.ts`), so an absent field is invisible to `tsc`. When you add a
 * column to `content_outputs`, add it here in the same change; a type that silently disagrees with
 * the table is worse than no type at all.
 */
export interface ContentOutput {
  id: string
  run_id: string
  format: 'video' | 'audio' | 'text' | 'graphic'
  spec_name: string
  content: any
  /** ENG-1256 — append-only version log. Server-managed. */
  content_log?: unknown
  regeneration_feedback?: string
  version_number: number
  is_current: boolean
  created_at: string
  /** Owning client workspace, or NULL for a self-serve piece. Server-owned. */
  client_workspace_id?: string | null
  /** Research provenance (#provenance) — server-managed, guarded by a BEFORE INSERT/UPDATE trigger. */
  sources?: unknown
  research_derived?: boolean | null
  /** What the piece EXPECTS of itself: creative | factual | factual_unverified | own_copy | own_copy_unsupported | pasted_video. Server-managed. */
  content_class?: string | null
  /** §15 compliance verdict. Server-managed; `violated`/`stale_after_violation` refuse at publish. */
  guideline_verdict?: string | null
  /** sha256 over `<id>\n<judged body>` — binds the verdict to the text it judged (KTD13). */
  guideline_verdict_body_hash?: string | null
  /** The diagnostic record behind the verdict: both judge passes, the repair, the unenforced list. */
  guideline_check?: unknown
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

export type ClonedVoiceStatus = 'registering' | 'ready' | 'failed' | 'deleting'

export interface ClonedVoice {
  id: string
  publisher_id: string
  name: string
  dashscope_voice_id: string | null
  dashscope_model: string              // e.g. "qwen3-tts-vc-2026-01-22"
  preferred_name: string               // DashScope preferred_name (max 16 chars, alphanumeric + underscore)
  status: ClonedVoiceStatus
  ref_audio_bucket: 'voice-samples' | 'voice-clone-samples'
  ref_audio_path: string | null        // Supabase storage path
  ref_text: string | null              // Transcript of reference audio
  sample_duration_seconds: number | null
  credits_charged: number
  credits_refunded: boolean
  voice_clone_billing_id: string | null
  error_code: 'validation' | 'provider' | 'timeout' | 'insufficient_credits' | 'credit_indeterminate' | null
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
  provider: 'dashscope' | 'elevenlabs' | 'ilmu'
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
  provider: 'dashscope' | 'elevenlabs' | 'ilmu'  // TTS provider used (ENG-1642: ILMU audio pieces)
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
  /** ENG-1359 — the automation is an evergreen beat (`src/lib/automation/evergreen-beat.ts`). */
  evergreen_beat?: boolean
  /** ENG-2396 — invent a fresh idea/episode each run; on by default for story videos. */
  variety?: boolean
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
  /** Missing on rows loaded before ENG-2082. Read it through `readAutomationOutput`, which treats that as a post. */
  output_type?: 'post' | 'ad' | 'story'
  ad_product_url?: string | null
  ad_template?: string | null
  ad_style?: string | null
  ad_duration_sec?: number | null
  confirmed_run_cents?: number | null
  last_result_id?: string | null
  /** ENG-2243: an ad run waiting for a free video slot — when it first tried (its run key) and when it tries next. */
  ad_wait_started_at?: string | null
  ad_wait_next_at?: string | null
  /** ENG-2243: why the last ad run did not run, in plain words. Null after a run starts. */
  last_run_note?: string | null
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

/**
 * ⚠ Mirrors the `notifications_type_check` CHECK constraint. The four `morning_card_*` /
 * `weekly_review_ready` types were added by `supabase/migrations/20260905_01_editorial_routines.sql`
 * (ENG-531); a type present here but absent from that constraint is rejected at insert with 23514,
 * and `notifyRoutine` is best-effort and swallows its own errors — so the notification would simply
 * never appear and nothing would say why.
 */
export type NotificationType =
  | 'automation_complete'
  | 'automation_failed'
  | 'system'
  /** ENG-529 U1: the morning card is live and answerable. Deep link in `preview_data.href`. */
  | 'morning_card_ready'
  /** The day's decisions are locked — by the client, or by the 11:00 silence sweep. */
  | 'morning_card_confirmed'
  /** At least one effective piece was HELD rather than queued (risk flag on silence, or the cap). */
  | 'morning_card_held'
  | 'weekly_review_ready'

export interface NotificationPreview {
  article_title?: string
  format?: string
  content_preview?: string
  /**
   * ENG-529 U1: the in-product deep link the notification bell renders — e.g. `/w/<ws>/today`.
   * Declared here rather than cast at the render site, because the bell is the ONLY delivery
   * channel the morning card has (D7: no WhatsApp, no email) and a link nothing can read is a card
   * nobody opens.
   */
  href?: string
  /** The `daily_plans` row this notification is about, so a surface need not parse `href`. */
  plan_id?: string | null
  /** The agent task this automation bell already covered, so a later finish does not write a second row. */
  agentTaskId?: string
  /** ENG-2217: the failed ad generation this bell already covered. */
  generationId?: string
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
  // ─── ENG-859 — the background picture job's own record (`src/lib/content/article-pictures.ts`) ───
  /** The job that owns this cover: a token its starter generated, never a vendor run id. */
  paint_claim?: string
  claimed_at?: string
  /** Stamped just before the paid cover call, so a re-run step never paints twice. */
  paint_started_at?: string
  /** Articles only. `pending` holds approval and publishing until the in-body pictures land. */
  body_images?: 'pending' | 'done' | 'failed'
  body_images_started_at?: string
  body_image_count?: number
  body_images_error?: string
  /** Set when the cron sweep settled a job that stopped moving. */
  swept_at?: string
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

// ============================================
// DAILY EDITORIAL ROUTINE (ENG-529 U1 / ENG-531)
// ============================================

/**
 * Hand-authored rather than generated: `supabase/migrations/20260905_01_editorial_routines.sql`
 * has not been applied yet, so the generated `Database` block below does not know these tables.
 * When it is applied and the types are regenerated these can be checked against it — the column
 * names and nullability here are taken from that migration line by line.
 *
 * The jsonb columns are typed as `Json` here and given their real shapes by the zod schemas in
 * `src/lib/editorial/types.ts`. Two reasons, not one: a structural type on a jsonb column is a
 * claim about data that was written months ago by an older version of the code, and — the sharper
 * one — a reader that declares a SUBSET shape and then hands the row to a consumer expecting the
 * whole thing fails at the consumer, not at the read. Parse at the boundary; do not annotate.
 *
 * Insert/Update follow the generated convention: optional means "the database has a default or the
 * column is nullable", required means the insert must carry it.
 */

export type RoutineStatusValue = 'active' | 'paused' | 'archived'
export type DailyPlanStatusValue =
  | 'planning'
  | 'proposed'
  | 'confirmed'
  | 'executing'
  | 'completed'
  | 'cancelled'
  | 'empty'
  | 'failed'
export type DailyPlanItemKindValue = 'pick' | 'backup' | 'rejected' | 'parked'
export type DailyPlanItemDecisionValue = 'keep' | 'swap' | 'drop'
export type DailyPlanItemExecutionStatusValue =
  | 'pending'
  | 'held'
  | 'queued'
  | 'making'
  | 'made'
  | 'scheduled'
  | 'publishing'
  | 'published'
  | 'failed'
  | 'cancelled'
export type DailyPlanItemBucketValue =
  | 'daily_brief'
  | 'gcc_hustle'
  | 'global_footprint'
  | 'local_flavor'
export type DailyPlanItemFormatValue = 'carousel' | 'single_card' | 'clip_reel' | 'video_brief'
export type DailyPlanEventActorKindValue = 'human' | 'system' | 'silence'

/**
 * ENG-560 — deliberately NOT `DailyPlanEventActorKindValue`.
 *
 * A routine's settings are never changed by the 11:00 silence sweep, so `silence` is not a value
 * this column can honestly hold. Reusing the plan-event union would make the impossible value
 * type-check.
 */
export type EditorialRoutineEventActorKindValue = 'human' | 'system'
export type DailyPlanConfirmationKindValue = 'human' | 'silence'
export type EditorialRoutineRunKindValue =
  | 'morning'
  | 'execution'
  | 'deadline_sweep'
  | 'publish'
  | 'weekly_review'
  | 'refresh'
export type EditorialRoutineRunStatusValue = 'running' | 'succeeded' | 'failed' | 'skipped'

/** `editorial_routines` — one per workspace (UNIQUE `client_workspace_id`). */
export interface EditorialRoutineRow {
  id: string
  client_workspace_id: string
  /** The workspace's `created_by` at creation. Attribution and the notification target; not authz. */
  owner_user_id: string
  status: RoutineStatusValue
  timezone: string
  /** Postgres `time`, read back as `HH:MM:SS`. */
  morning_time: string
  deadline_time: string
  slot_times: string[]
  max_pieces: number
  silence_cap: number
  /** ENG-1007 — `publish` | `hold`: what the deadline does with picks nobody approved. */
  deadline_silence_action: string
  publish_enabled: boolean
  platforms: string[]
  scan_platforms: string[]
  format_preferences: Json
  off_limits: Json
  cleared_footage_accounts: Json
  weekend_max_pieces: number
  /** ENG-641 — who the newsroom writes for, in the client's words. NULL: read the inference. */
  audience_label: string | null
  /** ENG-641 — where the audience is (`AUDIENCE_REGIONS`). NULL: read the inference. */
  audience_region: string | null
  paused_at: string | null
  paused_by: string | null
  pause_reason: string | null
  created_by: string | null
  updated_by: string | null
  created_at: string
  updated_at: string
  last_morning_run_date: string | null
  last_weekly_review_week: string | null
}

export interface EditorialRoutineInsert {
  id?: string
  client_workspace_id: string
  owner_user_id: string
  status?: RoutineStatusValue
  timezone?: string
  morning_time?: string
  deadline_time?: string
  slot_times?: string[]
  max_pieces?: number
  silence_cap?: number
  deadline_silence_action?: string
  publish_enabled?: boolean
  platforms?: string[]
  scan_platforms?: string[]
  format_preferences?: Json
  off_limits?: Json
  cleared_footage_accounts?: Json
  weekend_max_pieces?: number
  audience_label?: string | null
  audience_region?: string | null
  paused_at?: string | null
  paused_by?: string | null
  pause_reason?: string | null
  created_by?: string | null
  updated_by?: string | null
  created_at?: string
  updated_at?: string
  last_morning_run_date?: string | null
  last_weekly_review_week?: string | null
}

export type EditorialRoutineUpdate = Partial<EditorialRoutineInsert>

/** `daily_plans` — one per routine per local date. `(routine_id, plan_date)` UNIQUE is the claim. */
export interface DailyPlanRow {
  id: string
  routine_id: string
  client_workspace_id: string
  /** The LOCAL date in `timezone`, never a UTC date. */
  plan_date: string
  timezone: string
  status: DailyPlanStatusValue
  /** How many times a morning run has claimed this day. A crashed run is reclaimable up to 3. */
  attempt: number
  thin_day: boolean
  thin_day_reason: string | null
  confirmation_kind: DailyPlanConfirmationKindValue | null
  confirmed_by: string | null
  confirmed_at: string | null
  deadline_at: string
  /** ENG-1072 — set while a refresh of this card runs; stale after six minutes. */
  refreshing_since?: string | null
  proposed_at: string | null
  completed_at: string | null
  context: Json
  failure_reason: string | null
  created_at: string
  updated_at: string
}

export interface DailyPlanInsert {
  id?: string
  routine_id: string
  client_workspace_id: string
  plan_date: string
  timezone: string
  status?: DailyPlanStatusValue
  attempt?: number
  thin_day?: boolean
  thin_day_reason?: string | null
  confirmation_kind?: DailyPlanConfirmationKindValue | null
  confirmed_by?: string | null
  confirmed_at?: string | null
  deadline_at: string
  proposed_at?: string | null
  completed_at?: string | null
  context?: Json
  failure_reason?: string | null
  created_at?: string
  updated_at?: string
}

export type DailyPlanUpdate = Partial<DailyPlanInsert>

/** `daily_plan_items` — one line on the card: a pick, a backup, a rejection, or a parked story. */
export interface DailyPlanItemRow {
  id: string
  plan_id: string
  client_workspace_id: string
  kind: DailyPlanItemKindValue
  /** Ordering within a kind. NOT unique: a swapped-in backup inherits its pick's position. */
  position: number
  headline: string
  angle: string | null
  bucket: DailyPlanItemBucketValue | null
  format: DailyPlanItemFormatValue | null
  slide_count: number | null
  slot_time: string | null
  slot_at: string | null
  sources: Json
  reason: string
  scores: Json | null
  risk_flag: boolean
  risk_note: string | null
  material: Json
  rejection_gate: string | null
  rejection_reason: string | null
  /** NULL means "not answered"; confirmation treats it as `keep`. */
  decision: DailyPlanItemDecisionValue | null
  swapped_with_item_id: string | null
  swapped_from_item_id: string | null
  decided_by: string | null
  decided_at: string | null
  auto_approved: boolean
  execution_status: DailyPlanItemExecutionStatusValue
  held_reason: string | null
  content_output_id: string | null
  /** Not a foreign key: a pruned task row must not delete the plan item's history. */
  agent_task_id: string | null
  format_delivered: string | null
  made_at: string | null
  publish_scheduled_at: string | null
  published_at: string | null
  /**
   * `content_output_posts.id`. TEXT, not uuid: Post for Me's own identifiers are prefixed strings
   * (`sp_...`), and a uuid column would reject the settlement write outright.
   */
  post_id: string | null
  published_url: string | null
  failure_reason: string | null
  /** ENG-1039 — when a PERSON approved the finished video. NULL = held at confirmation (ENG-1030). */
  video_approved_at: string | null
  video_approved_by: string | null
  /** ENG-1862 — a person took back this story's approval: it never posts until a person approves it again. */
  approval_taken_back_at: string | null
  approval_taken_back_by: string | null
  created_at: string
  updated_at: string
}

export interface DailyPlanItemInsert {
  id?: string
  plan_id: string
  client_workspace_id: string
  kind: DailyPlanItemKindValue
  position: number
  headline: string
  angle?: string | null
  bucket?: DailyPlanItemBucketValue | null
  format?: DailyPlanItemFormatValue | null
  slide_count?: number | null
  slot_time?: string | null
  slot_at?: string | null
  sources?: Json
  reason: string
  scores?: Json | null
  risk_flag?: boolean
  risk_note?: string | null
  material?: Json
  rejection_gate?: string | null
  rejection_reason?: string | null
  decision?: DailyPlanItemDecisionValue | null
  swapped_with_item_id?: string | null
  swapped_from_item_id?: string | null
  decided_by?: string | null
  decided_at?: string | null
  auto_approved?: boolean
  execution_status?: DailyPlanItemExecutionStatusValue
  held_reason?: string | null
  content_output_id?: string | null
  agent_task_id?: string | null
  format_delivered?: string | null
  made_at?: string | null
  publish_scheduled_at?: string | null
  published_at?: string | null
  post_id?: string | null
  published_url?: string | null
  failure_reason?: string | null
  video_approved_at?: string | null
  video_approved_by?: string | null
  approval_taken_back_at?: string | null
  approval_taken_back_by?: string | null
  created_at?: string
  updated_at?: string
}

export type DailyPlanItemUpdate = Partial<DailyPlanItemInsert>

/** `daily_plan_events` — the append-only audit trail. */
export interface DailyPlanEventRow {
  id: string
  plan_id: string
  item_id: string | null
  client_workspace_id: string
  /** No CHECK on this column: later units add event kinds. The vocabulary is PLAN_EVENT_TYPES. */
  event_type: string
  /** `silence` is its own actor and must never be folded into `system`. */
  actor_kind: DailyPlanEventActorKindValue
  actor_user_id: string | null
  payload: Json
  created_at: string
}

export interface DailyPlanEventInsert {
  id?: string
  plan_id: string
  item_id?: string | null
  client_workspace_id: string
  event_type: string
  actor_kind: DailyPlanEventActorKindValue
  actor_user_id?: string | null
  payload?: Json
  created_at?: string
}

export type DailyPlanEventUpdate = Partial<DailyPlanEventInsert>

/** `editorial_routine_runs` — what each cron did, with its cost. */
export interface EditorialRoutineRunRow {
  id: string
  routine_id: string
  client_workspace_id: string
  plan_id: string | null
  kind: EditorialRoutineRunKindValue
  status: EditorialRoutineRunStatusValue
  started_at: string
  finished_at: string | null
  summary: Json
  error: string | null
  cost: Json | null
}

export interface EditorialRoutineRunInsert {
  id?: string
  routine_id: string
  client_workspace_id: string
  plan_id?: string | null
  kind: EditorialRoutineRunKindValue
  status?: EditorialRoutineRunStatusValue
  started_at?: string
  finished_at?: string | null
  summary?: Json
  error?: string | null
  cost?: Json | null
}

export type EditorialRoutineRunUpdate = Partial<EditorialRoutineRunInsert>

/** `editorial_weekly_reviews` — one cumulative report per routine per Monday-starting week. */
export interface EditorialWeeklyReviewRow {
  id: string
  routine_id: string
  client_workspace_id: string
  /** MONDAY. `weekStartFor` in `src/lib/editorial/time.ts` is the one place that derives it. */
  week_start: string
  generated_at: string
  report: Json
  created_at: string
}

export interface EditorialWeeklyReviewInsert {
  id?: string
  routine_id: string
  client_workspace_id: string
  week_start: string
  generated_at?: string
  report: Json
  created_at?: string
}

export type EditorialWeeklyReviewUpdate = Partial<EditorialWeeklyReviewInsert>

/**
 * `workspace_feed_add_refusals` — ENG-646. One row per pasted site the feeds route refused as
 * unreadable: the HOST (never the address) and the refusal code. Exists so the two-week count that
 * gates the front-page reader can be taken; written by `recordFeedAddRefusal`, read by hand.
 */
export interface WorkspaceFeedAddRefusalRow {
  id: string
  client_workspace_id: string
  host: string
  code: 'unreachable' | 'not_a_feed' | 'empty_feed' | 'frozen_feed'
  created_at: string
}

/**
 * `editorial_routine_events` — ENG-560. One row per SETTING changed, not per save.
 *
 * `before`/`after` are `Json` because the settings they hold are a number (`max_pieces`), a string
 * (`deadline_time`), an array (`slot_times`) and a boolean (one `off_limits` key). Parsed at the
 * boundary by zod in `src/lib/editorial/types.ts`, per this block's rule: do not annotate jsonb.
 */
export interface EditorialRoutineEventRow {
  id: string
  routine_id: string
  client_workspace_id: string
  /** No CHECK on this column, deliberately. The vocabulary is ROUTINE_EVENT_TYPES. */
  event_type: string
  /** The setting's name, dotted for a key inside a merged jsonb column. Null for a whole-row event. */
  field: string | null
  before: Json | null
  after: Json | null
  /** No `silence`: the 11:00 sweep confirms plans, it never edits a routine. */
  actor_kind: EditorialRoutineEventActorKindValue
  actor_user_id: string | null
  payload: Json
  created_at: string
}

export interface EditorialRoutineEventInsert {
  id?: string
  routine_id: string
  client_workspace_id: string
  event_type: string
  field?: string | null
  before?: Json | null
  after?: Json | null
  actor_kind: EditorialRoutineEventActorKindValue
  actor_user_id?: string | null
  payload?: Json
  created_at?: string
}

export type EditorialRoutineEventUpdate = Partial<EditorialRoutineEventInsert>


// Generated from the migrated a47_integration_test public schema via postgres-meta.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      agency_leads: {
        Row: {
          budget: string | null
          company: string | null
          created_at: string
          email: string
          id: string
          message: string | null
          name: string
          service_interest: string | null
          source: string
        }
        Insert: {
          budget?: string | null
          company?: string | null
          created_at?: string
          email: string
          id?: string
          message?: string | null
          name: string
          service_interest?: string | null
          source?: string
        }
        Update: {
          budget?: string | null
          company?: string | null
          created_at?: string
          email?: string
          id?: string
          message?: string | null
          name?: string
          service_interest?: string | null
          source?: string
        }
        Relationships: []
      }
      portfolio_suite_sync_skips: {
        Row: { attempts: number; intake_id: string; last_error: string; last_tried_at: string; video_url: string }
        Insert: { attempts?: number; intake_id: string; last_error?: string; last_tried_at?: string; video_url: string }
        Update: { attempts?: number; intake_id?: string; last_error?: string; last_tried_at?: string; video_url?: string }
        Relationships: []
      }
      portfolio_pieces: {
        Row: {
          created_at: string
          created_by: string | null
          description: string
          duration_seconds: number | null
          height: number
          id: string
          is_star: boolean
          is_visible: boolean
          kind: string
          loop_path: string | null
          media_path: string
          position: number
          poster_path: string
          slug: string
          source_intake_id: string | null
          source_video_url: string | null
          title: string
          updated_at: string
          width: number
          work_type: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string
          duration_seconds?: number | null
          height: number
          id?: string
          is_star?: boolean
          is_visible?: boolean
          kind: string
          loop_path?: string | null
          media_path: string
          position?: number
          poster_path: string
          slug: string
          source_intake_id?: string | null
          source_video_url?: string | null
          title: string
          updated_at?: string
          width: number
          work_type?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string
          duration_seconds?: number | null
          height?: number
          id?: string
          is_star?: boolean
          is_visible?: boolean
          kind?: string
          loop_path?: string | null
          media_path?: string
          position?: number
          poster_path?: string
          slug?: string
          source_intake_id?: string | null
          source_video_url?: string | null
          title?: string
          updated_at?: string
          width?: number
          work_type?: string
        }
        Relationships: []
      }
      agent_approval_requests: {
        Row: {
          account_id: string | null
          action_hash: string
          action_type: string
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_comment: string | null
          expires_at: string
          hook_resumed_at: string | null
          id: string
          last_resume_error: string | null
          platform: string | null
          quoted_max_credits: number
          requested_at: string
          requested_by: string
          resource_versions: Json
          resume_attempts: number
          safe_summary: string
          status: string
          task_id: string
          tool_call_id: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          account_id?: string | null
          action_hash: string
          action_type: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_comment?: string | null
          expires_at: string
          hook_resumed_at?: string | null
          id?: string
          last_resume_error?: string | null
          platform?: string | null
          quoted_max_credits?: number
          requested_at?: string
          requested_by: string
          resource_versions?: Json
          resume_attempts?: number
          safe_summary: string
          status?: string
          task_id: string
          tool_call_id: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          account_id?: string | null
          action_hash?: string
          action_type?: string
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_comment?: string | null
          expires_at?: string
          hook_resumed_at?: string | null
          id?: string
          last_resume_error?: string | null
          platform?: string | null
          quoted_max_credits?: number
          requested_at?: string
          requested_by?: string
          resource_versions?: Json
          resume_attempts?: number
          safe_summary?: string
          status?: string
          task_id?: string
          tool_call_id?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_approval_requests_task_id_fkey"
            columns: ["task_id"]
            referencedRelation: "agent_tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_approval_requests_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_conversations: {
        Row: {
          execution_profile: string
          preview_session_id: string | null
          preview_client_slug: string | null
          archived_at: string | null
          created_at: string | null
          id: string
          started_by: string | null
          title: string | null
          workspace_id: string
        }
        Insert: {
          execution_profile?: string
          preview_session_id?: string | null
          preview_client_slug?: string | null
          archived_at?: string | null
          created_at?: string | null
          id?: string
          started_by?: string | null
          title?: string | null
          workspace_id: string
        }
        Update: {
          execution_profile?: string
          preview_session_id?: string | null
          preview_client_slug?: string | null
          archived_at?: string | null
          created_at?: string | null
          id?: string
          started_by?: string | null
          title?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_conversations_preview_session_id_fkey"
            columns: ["preview_session_id"]
            referencedRelation: "mission_control_preview_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_conversations_started_by_fkey"
            columns: ["started_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_conversations_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_messages: {
        Row: {
          content: string
          conversation_id: string
          created_at: string | null
          event_key: string | null
          id: string
          message_type: string
          metadata: Json | null
          role: string
          sender_id: string | null
          task_id: string | null
          tool_call_id: string | null
          workspace_id: string
        }
        Insert: {
          content: string
          conversation_id: string
          created_at?: string | null
          event_key?: string | null
          id?: string
          message_type?: string
          metadata?: Json | null
          role: string
          sender_id?: string | null
          task_id?: string | null
          tool_call_id?: string | null
          workspace_id: string
        }
        Update: {
          content?: string
          conversation_id?: string
          created_at?: string | null
          event_key?: string | null
          id?: string
          message_type?: string
          metadata?: Json | null
          role?: string
          sender_id?: string | null
          task_id?: string | null
          tool_call_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_messages_conversation_id_fkey"
            columns: ["conversation_id"]
            referencedRelation: "agent_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_messages_sender_id_fkey"
            columns: ["sender_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_messages_task_id_fkey"
            columns: ["task_id"]
            referencedRelation: "agent_tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_messages_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_task_events: {
        Row: {
          approval_id: string | null
          created_at: string
          effect_id: string | null
          event_key: string
          event_type: string
          id: string
          metadata: Json
          provider_external_id: string | null
          task_id: string
          tool_call_id: string | null
          workspace_id: string
        }
        Insert: {
          approval_id?: string | null
          created_at?: string
          effect_id?: string | null
          event_key: string
          event_type: string
          id?: string
          metadata?: Json
          provider_external_id?: string | null
          task_id: string
          tool_call_id?: string | null
          workspace_id: string
        }
        Update: {
          approval_id?: string | null
          created_at?: string
          effect_id?: string | null
          event_key?: string
          event_type?: string
          id?: string
          metadata?: Json
          provider_external_id?: string | null
          task_id?: string
          tool_call_id?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_task_events_approval_id_fkey"
            columns: ["approval_id"]
            referencedRelation: "agent_approval_requests"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_task_events_task_id_fkey"
            columns: ["task_id"]
            referencedRelation: "agent_tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_task_events_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_task_inputs: {
        Row: {
          actor_user_id: string
          client_request_id: string
          content: Json
          created_at: string
          hook_resumed_at: string | null
          id: string
          last_resume_error: string | null
          resume_attempts: number
          task_id: string
          updated_at: string
          wait_sequence: number
          workspace_id: string
        }
        Insert: {
          actor_user_id: string
          client_request_id: string
          content: Json
          created_at?: string
          hook_resumed_at?: string | null
          id?: string
          last_resume_error?: string | null
          resume_attempts?: number
          task_id: string
          updated_at?: string
          wait_sequence: number
          workspace_id: string
        }
        Update: {
          actor_user_id?: string
          client_request_id?: string
          content?: Json
          created_at?: string
          hook_resumed_at?: string | null
          id?: string
          last_resume_error?: string | null
          resume_attempts?: number
          task_id?: string
          updated_at?: string
          wait_sequence?: number
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_task_inputs_task_id_fkey"
            columns: ["task_id"]
            referencedRelation: "agent_tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_task_inputs_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_tasks: {
        Row: {
          execution_profile: string
          preview_session_id: string | null
          preview_client_slug: string | null
          cancel_reason: string | null
          cancel_requested_at: string | null
          cancel_requested_by: string | null
          client_request_id: string | null
          conversation_id: string | null
          created_at: string | null
          current_stage: string | null
          error: string | null
          error_id: string | null
          external_run_id: string | null
          finished_at: string | null
          id: string
          input: Json
          last_error_code: string | null
          last_error_message: string | null
          last_reconciled_at: string | null
          origin_env: string | null
          output: Json | null
          reconciliation_reason: string | null
          runtime: string | null
          runtime_version: number | null
          started_at: string | null
          status: string
          status_reason: string | null
          steps: Json | null
          task_type: string
          trigger_type: string
          triggered_by: string
          updated_at: string | null
          wait_sequence: number
          waiting_at: string | null
          workflow_started_at: string | null
          workspace_id: string
        }
        Insert: {
          execution_profile?: string
          preview_session_id?: string | null
          preview_client_slug?: string | null
          cancel_reason?: string | null
          cancel_requested_at?: string | null
          cancel_requested_by?: string | null
          client_request_id?: string | null
          conversation_id?: string | null
          created_at?: string | null
          current_stage?: string | null
          error?: string | null
          error_id?: string | null
          external_run_id?: string | null
          finished_at?: string | null
          id?: string
          input?: Json
          last_error_code?: string | null
          last_error_message?: string | null
          last_reconciled_at?: string | null
          origin_env?: string | null
          output?: Json | null
          reconciliation_reason?: string | null
          runtime?: string | null
          runtime_version?: number | null
          started_at?: string | null
          status?: string
          status_reason?: string | null
          steps?: Json | null
          task_type: string
          trigger_type: string
          triggered_by: string
          updated_at?: string | null
          wait_sequence?: number
          waiting_at?: string | null
          workflow_started_at?: string | null
          workspace_id: string
        }
        Update: {
          execution_profile?: string
          preview_session_id?: string | null
          preview_client_slug?: string | null
          cancel_reason?: string | null
          cancel_requested_at?: string | null
          cancel_requested_by?: string | null
          client_request_id?: string | null
          conversation_id?: string | null
          created_at?: string | null
          current_stage?: string | null
          error?: string | null
          error_id?: string | null
          external_run_id?: string | null
          finished_at?: string | null
          id?: string
          input?: Json
          last_error_code?: string | null
          last_error_message?: string | null
          last_reconciled_at?: string | null
          origin_env?: string | null
          output?: Json | null
          reconciliation_reason?: string | null
          runtime?: string | null
          runtime_version?: number | null
          started_at?: string | null
          status?: string
          status_reason?: string | null
          steps?: Json | null
          task_type?: string
          trigger_type?: string
          triggered_by?: string
          updated_at?: string | null
          wait_sequence?: number
          waiting_at?: string | null
          workflow_started_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_tasks_preview_session_id_fkey"
            columns: ["preview_session_id"]
            referencedRelation: "mission_control_preview_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_tasks_conversation_id_fkey"
            columns: ["conversation_id"]
            referencedRelation: "agent_conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_tasks_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_workspace_compute_slots: {
        Row: {
          acquired_at: string
          claim_owner: string
          lease_expires_at: string
          task_id: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          acquired_at?: string
          claim_owner: string
          lease_expires_at: string
          task_id: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          acquired_at?: string
          claim_owner?: string
          lease_expires_at?: string
          task_id?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_workspace_compute_slots_task_id_fkey"
            columns: ["task_id"]
            referencedRelation: "agent_tasks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_workspace_compute_slots_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_avatar_generations: {
        Row: {
          audio_duration_sec: number | null
          avatar_source: string
          client_workspace_id: string | null
          completed_at: string | null
          completed_via: string | null
          consent_given_at: string | null
          created_at: string
          credits_charged: number
          credits_refunded: boolean
          error_code: string | null
          error_message: string | null
          external_task_id: string | null
          final_duration_sec: number | null
          heygen_audio_asset_id: string | null
          heygen_image_key: string | null
          id: string
          portrait_url: string | null
          preset_id: string | null
          processing_started_at: string | null
          publisher_id: string
          reupload_status: string | null
          script: string
          status: string
          storage_path: string | null
          thumbnail_url: string | null
          updated_at: string
          video_url: string | null
          voice_slug: string
        }
        Insert: {
          audio_duration_sec?: number | null
          avatar_source: string
          client_workspace_id?: string | null
          completed_at?: string | null
          completed_via?: string | null
          consent_given_at?: string | null
          created_at?: string
          credits_charged?: number
          credits_refunded?: boolean
          error_code?: string | null
          error_message?: string | null
          external_task_id?: string | null
          final_duration_sec?: number | null
          heygen_audio_asset_id?: string | null
          heygen_image_key?: string | null
          id?: string
          portrait_url?: string | null
          preset_id?: string | null
          processing_started_at?: string | null
          publisher_id: string
          reupload_status?: string | null
          script: string
          status?: string
          storage_path?: string | null
          thumbnail_url?: string | null
          updated_at?: string
          video_url?: string | null
          voice_slug: string
        }
        Update: {
          audio_duration_sec?: number | null
          avatar_source?: string
          client_workspace_id?: string | null
          completed_at?: string | null
          completed_via?: string | null
          consent_given_at?: string | null
          created_at?: string
          credits_charged?: number
          credits_refunded?: boolean
          error_code?: string | null
          error_message?: string | null
          external_task_id?: string | null
          final_duration_sec?: number | null
          heygen_audio_asset_id?: string | null
          heygen_image_key?: string | null
          id?: string
          portrait_url?: string | null
          preset_id?: string | null
          processing_started_at?: string | null
          publisher_id?: string
          reupload_status?: string | null
          script?: string
          status?: string
          storage_path?: string | null
          thumbnail_url?: string | null
          updated_at?: string
          video_url?: string | null
          voice_slug?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_avatar_generations_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_image_generations: {
        Row: {
          batch_id: string | null
          client_workspace_id: string | null
          created_at: string
          deleted_at: string | null
          error_message: string | null
          id: string
          image_url: string | null
          storage_path: string | null
          model: string
          media_request_id: string | null
          negative_prompt: string | null
          prompt: string
          publisher_id: string
          quality: string | null
          reference_image_url: string | null
          size: string
          source: string | null
          status: string
          updated_at: string
        }
        Insert: {
          batch_id?: string | null
          client_workspace_id?: string | null
          created_at?: string
          deleted_at?: string | null
          error_message?: string | null
          id?: string
          image_url?: string | null
          storage_path?: string | null
          model?: string
          media_request_id?: string | null
          negative_prompt?: string | null
          prompt: string
          publisher_id: string
          quality?: string | null
          reference_image_url?: string | null
          size?: string
          source?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          batch_id?: string | null
          client_workspace_id?: string | null
          created_at?: string
          deleted_at?: string | null
          error_message?: string | null
          id?: string
          image_url?: string | null
          storage_path?: string | null
          model?: string
          media_request_id?: string | null
          negative_prompt?: string | null
          prompt?: string
          publisher_id?: string
          quality?: string | null
          reference_image_url?: string | null
          size?: string
          source?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_image_generations_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      media_asset_metadata: {
        Row: {
          id: string
          publisher_id: string
          media_type: string
          generation_id: string
          display_name: string | null
          is_favorite: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          publisher_id: string
          media_type: string
          generation_id: string
          display_name?: string | null
          is_favorite?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          publisher_id?: string
          media_type?: string
          generation_id?: string
          display_name?: string | null
          is_favorite?: boolean
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      audio_scene_assets: {
        Row: {
          id: string
          publisher_id: string
          kind: 'audio' | 'image'
          display_name: string
          storage_path: string
          mime_type: string
          byte_size: number
          duration_sec: number | null
          audio_consent_at: string | null
          created_at: string
          deleted_at: string | null
        }
        Insert: {
          id?: string
          publisher_id: string
          kind: 'audio' | 'image'
          display_name: string
          storage_path: string
          mime_type: string
          byte_size: number
          duration_sec?: number | null
          audio_consent_at?: string | null
          created_at?: string
          deleted_at?: string | null
        }
        Update: {
          id?: string
          publisher_id?: string
          kind?: 'audio' | 'image'
          display_name?: string
          storage_path?: string
          mime_type?: string
          byte_size?: number
          duration_sec?: number | null
          audio_consent_at?: string | null
          created_at?: string
          deleted_at?: string | null
        }
        Relationships: []
      }
      audio_scene_generations: {
        Row: {
          id: string
          publisher_id: string
          media_request_id: string
          source_mode: 'text' | 'image'
          prompt: string
          prompt_parts: Json
          requested_duration_sec: number
          reference_manifest: Json
          output_config: Json
          model: string
          provider_request_id: string
          workflow_run_id: string | null
          status: 'queued' | 'generating' | 'completed' | 'failed' | 'indeterminate' | 'cancelled'
          output_path: string | null
          output_mime_type: string | null
          output_byte_size: number | null
          output_duration_sec: number | null
          original_duration_sec: number | null
          credits_charged: number
          credits_refunded: boolean
          error_code: string | null
          error_message: string | null
          reconciliation_resolution: 'retry-confirmed-not-accepted' | 'refund-confirmed-nondelivery' | null
          reconciliation_evidence: string | null
          reconciliation_operator: string | null
          reconciled_at: string | null
          indeterminate_alerted_at: string | null
          created_at: string
          updated_at: string
          started_at: string | null
          completed_at: string | null
        }
        Insert: {
          id: string
          publisher_id: string
          media_request_id: string
          source_mode: 'text' | 'image'
          prompt: string
          prompt_parts: Json
          requested_duration_sec: number
          reference_manifest: Json
          output_config: Json
          model: string
          provider_request_id: string
          workflow_run_id?: string | null
          status?: 'queued' | 'generating' | 'completed' | 'failed' | 'indeterminate' | 'cancelled'
          output_path?: string | null
          output_mime_type?: string | null
          output_byte_size?: number | null
          output_duration_sec?: number | null
          original_duration_sec?: number | null
          credits_charged: number
          credits_refunded?: boolean
          error_code?: string | null
          error_message?: string | null
          reconciliation_resolution?: 'retry-confirmed-not-accepted' | 'refund-confirmed-nondelivery' | null
          reconciliation_evidence?: string | null
          reconciliation_operator?: string | null
          reconciled_at?: string | null
          indeterminate_alerted_at?: string | null
          created_at?: string
          updated_at?: string
          started_at?: string | null
          completed_at?: string | null
        }
        Update: {
          id?: string
          publisher_id?: string
          media_request_id?: string
          source_mode?: 'text' | 'image'
          prompt?: string
          prompt_parts?: Json
          requested_duration_sec?: number
          reference_manifest?: Json
          output_config?: Json
          model?: string
          provider_request_id?: string
          workflow_run_id?: string | null
          status?: 'queued' | 'generating' | 'completed' | 'failed' | 'indeterminate' | 'cancelled'
          output_path?: string | null
          output_mime_type?: string | null
          output_byte_size?: number | null
          output_duration_sec?: number | null
          original_duration_sec?: number | null
          credits_charged?: number
          credits_refunded?: boolean
          error_code?: string | null
          error_message?: string | null
          reconciliation_resolution?: 'retry-confirmed-not-accepted' | 'refund-confirmed-nondelivery' | null
          reconciliation_evidence?: string | null
          reconciliation_operator?: string | null
          reconciled_at?: string | null
          indeterminate_alerted_at?: string | null
          created_at?: string
          updated_at?: string
          started_at?: string | null
          completed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audio_scene_media_request_owner_fk"
            columns: ["media_request_id", "publisher_id"]
            isOneToOne: false
            referencedRelation: "media_generation_requests"
            referencedColumns: ["id", "publisher_id"]
          },
        ]
      }
      music_generations: {
        Row: MusicGenerationRow
        Insert: Pick<MusicGenerationRow, 'id' | 'publisher_id' | 'media_request_id' | 'track_type' |
          'length' | 'brief' | 'lyric_mode' | 'provided_lyrics' | 'model' | 'credits_charged'> &
          Partial<Omit<MusicGenerationRow, 'id' | 'publisher_id' | 'media_request_id' | 'track_type' |
            'length' | 'brief' | 'lyric_mode' | 'provided_lyrics' | 'model' | 'credits_charged'>>
        Update: Partial<MusicGenerationRow>
        Relationships: [
          {
            foreignKeyName: "music_media_request_owner_fk"
            columns: ["media_request_id", "publisher_id"]
            isOneToOne: false
            referencedRelation: "media_generation_requests"
            referencedColumns: ["id", "publisher_id"]
          },
        ]
      }
      media_generation_requests: {
        Row: {
          claimed_slots: number
          created_at: string
          id: string
          idempotency_key: string | null
          kind: 'image' | 'video' | 'audio_scene' | 'music'
          negative_prompt: string | null
          prompt: string
          publisher_id: string
          settings: Json
        }
        Insert: {
          claimed_slots?: number
          created_at?: string
          id?: string
          idempotency_key?: string | null
          kind: 'image' | 'video' | 'audio_scene' | 'music'
          negative_prompt?: string | null
          prompt: string
          publisher_id: string
          settings?: Json
        }
        Update: {
          claimed_slots?: number
          created_at?: string
          id?: string
          idempotency_key?: string | null
          kind?: 'image' | 'video' | 'audio_scene' | 'music'
          negative_prompt?: string | null
          prompt?: string
          publisher_id?: string
          settings?: Json
        }
        Relationships: []
      }
      ai_video_generations: {
        Row: {
          account_index: number | null
          client_workspace_id: string | null
          completed_at: string | null
          completed_via: string | null
          created_at: string
          credit_cost: number
          credits_refunded: boolean
          duration_sec: number | null
          error_message: string | null
          external_task_id: string | null
          fallback_stage: number
          gen_retry_count: number
          id: string
          model: string
          media_request_id: string | null
          negative_prompt: string | null
          options: Json
          parent_video_id: string | null
          processing_started_at: string | null
          prompt: string
          provider: string
          provider_video_url: string | null
          publisher_id: string
          reupload_claim_token: string | null
          reupload_completed_at: string | null
          reupload_status: string | null
          source: string | null
          status: string
          storage_path: string | null
          storage_provider: string
          story_shot_id: string | null
          updated_at: string
          video_url: string | null
        }
        Insert: {
          account_index?: number | null
          client_workspace_id?: string | null
          completed_at?: string | null
          completed_via?: string | null
          created_at?: string
          credit_cost?: number
          credits_refunded?: boolean
          duration_sec?: number | null
          error_message?: string | null
          external_task_id?: string | null
          fallback_stage?: number
          gen_retry_count?: number
          id?: string
          model: string
          media_request_id?: string | null
          negative_prompt?: string | null
          options?: Json
          parent_video_id?: string | null
          processing_started_at?: string | null
          prompt: string
          provider?: string
          provider_video_url?: string | null
          publisher_id: string
          reupload_claim_token?: string | null
          reupload_completed_at?: string | null
          reupload_status?: string | null
          source?: string | null
          status?: string
          storage_path?: string | null
          storage_provider?: string
          story_shot_id?: string | null
          updated_at?: string
          video_url?: string | null
        }
        Update: {
          account_index?: number | null
          client_workspace_id?: string | null
          completed_at?: string | null
          completed_via?: string | null
          created_at?: string
          credit_cost?: number
          credits_refunded?: boolean
          duration_sec?: number | null
          error_message?: string | null
          external_task_id?: string | null
          fallback_stage?: number
          gen_retry_count?: number
          id?: string
          model?: string
          media_request_id?: string | null
          negative_prompt?: string | null
          options?: Json
          parent_video_id?: string | null
          processing_started_at?: string | null
          prompt?: string
          provider?: string
          provider_video_url?: string | null
          publisher_id?: string
          reupload_claim_token?: string | null
          reupload_completed_at?: string | null
          reupload_status?: string | null
          source?: string | null
          status?: string
          storage_path?: string | null
          storage_provider?: string
          story_shot_id?: string | null
          updated_at?: string
          video_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_video_generations_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_video_generations_parent_video_id_fkey"
            columns: ["parent_video_id"]
            referencedRelation: "ai_video_generations"
            referencedColumns: ["id"]
          },
        ]
      }
      api_keys: {
        Row: {
          created_at: string
          id: string
          key_hash: string
          last_used_at: string | null
          name: string
          prefix: string
          publisher_id: string
          revoked_at: string | null
          scopes: string[]
        }
        Insert: {
          created_at?: string
          id?: string
          key_hash: string
          last_used_at?: string | null
          name: string
          prefix: string
          publisher_id: string
          revoked_at?: string | null
          scopes?: string[]
        }
        Update: {
          created_at?: string
          id?: string
          key_hash?: string
          last_used_at?: string | null
          name?: string
          prefix?: string
          publisher_id?: string
          revoked_at?: string | null
          scopes?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "api_keys_publisher_id_fkey"
            columns: ["publisher_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      api_lease_locks: {
        Row: {
          acquired_at: string
          scope: string
        }
        Insert: {
          acquired_at?: string
          scope: string
        }
        Update: {
          acquired_at?: string
          scope?: string
        }
        Relationships: []
      }
      artifacts: {
        Row: {
          artifact_type: string
          content: Json
          created_at: string | null
          id: string
          is_active: boolean
          prompt_version_id: string | null
          run_id: string
          superseded_at: string | null
          version_number: number
        }
        Insert: {
          artifact_type: string
          content: Json
          created_at?: string | null
          id?: string
          is_active?: boolean
          prompt_version_id?: string | null
          run_id: string
          superseded_at?: string | null
          version_number?: number
        }
        Update: {
          artifact_type?: string
          content?: Json
          created_at?: string | null
          id?: string
          is_active?: boolean
          prompt_version_id?: string | null
          run_id?: string
          superseded_at?: string | null
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "artifacts_prompt_version_id_fkey"
            columns: ["prompt_version_id"]
            referencedRelation: "prompt_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "artifacts_run_id_fkey"
            columns: ["run_id"]
            referencedRelation: "runs"
            referencedColumns: ["id"]
          },
        ]
      }
      automations: {
        Row: {
          client_workspace_id: string | null
          created_at: string | null
          format_spec_id: string
          id: string
          last_run_at: string | null
          lens_id: string | null
          name: string
          next_run_at: string | null
          publisher_id: string
          run_count: number | null
          schedule_days: number[] | null
          schedule_time: string | null
          schedule_type: string
          selection_criteria: Json
          status: string
          timezone: string | null
          updated_at: string | null
          video_type_id: string | null
          output_type: string
          ad_product_url: string | null
          ad_template: string | null
          ad_style: string | null
          ad_duration_sec: number | null
          confirmed_run_cents: number | null
          last_result_id: string | null
          ad_wait_started_at: string | null
          ad_wait_next_at: string | null
          last_run_note: string | null
        }
        Insert: {
          client_workspace_id?: string | null
          created_at?: string | null
          format_spec_id: string
          id?: string
          last_run_at?: string | null
          lens_id?: string | null
          name: string
          next_run_at?: string | null
          publisher_id: string
          run_count?: number | null
          schedule_days?: number[] | null
          schedule_time?: string | null
          schedule_type: string
          selection_criteria?: Json
          status?: string
          timezone?: string | null
          updated_at?: string | null
          video_type_id?: string | null
          output_type?: string
          ad_product_url?: string | null
          ad_template?: string | null
          ad_style?: string | null
          ad_duration_sec?: number | null
          confirmed_run_cents?: number | null
          last_result_id?: string | null
          ad_wait_started_at?: string | null
          ad_wait_next_at?: string | null
          last_run_note?: string | null
        }
        Update: {
          client_workspace_id?: string | null
          created_at?: string | null
          format_spec_id?: string
          id?: string
          last_run_at?: string | null
          lens_id?: string | null
          name?: string
          next_run_at?: string | null
          publisher_id?: string
          run_count?: number | null
          schedule_days?: number[] | null
          schedule_time?: string | null
          schedule_type?: string
          selection_criteria?: Json
          status?: string
          timezone?: string | null
          updated_at?: string | null
          video_type_id?: string | null
          output_type?: string
          ad_product_url?: string | null
          ad_template?: string | null
          ad_style?: string | null
          ad_duration_sec?: number | null
          confirmed_run_cents?: number | null
          last_result_id?: string | null
          ad_wait_started_at?: string | null
          ad_wait_next_at?: string | null
          last_run_note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "automations_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automations_format_spec_id_fkey"
            columns: ["format_spec_id"]
            referencedRelation: "format_specs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automations_lens_id_fkey"
            columns: ["lens_id"]
            referencedRelation: "lenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "automations_video_type_id_fkey"
            columns: ["video_type_id"]
            referencedRelation: "video_types"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_documents: {
        Row: {
          chunk_count: number | null
          client_workspace_id: string | null
          created_at: string | null
          error_message: string | null
          file_name: string
          file_size: number | null
          file_type: string
          id: string
          metadata: Json | null
          source_url: string | null
          status: string
          storage_path: string | null
          updated_at: string | null
          user_id: string
        }
        Insert: {
          chunk_count?: number | null
          client_workspace_id?: string | null
          created_at?: string | null
          error_message?: string | null
          file_name: string
          file_size?: number | null
          file_type: string
          id?: string
          metadata?: Json | null
          source_url?: string | null
          status?: string
          storage_path?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          chunk_count?: number | null
          client_workspace_id?: string | null
          created_at?: string | null
          error_message?: string | null
          file_name?: string
          file_size?: number | null
          file_type?: string
          id?: string
          metadata?: Json | null
          source_url?: string | null
          status?: string
          storage_path?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_documents_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_kit_assets: {
        Row: {
          brand_kit_id: string
          caption: string | null
          client_workspace_id: string | null
          created_at: string
          height: number | null
          id: string
          ingest_run_id: string | null
          is_usable: boolean | null
          kind: string
          sha1: string
          source_url: string | null
          storage_path: string
          text_density: number | null
          text_density_checked_at: string | null
          width: number | null
        }
        Insert: {
          brand_kit_id: string
          caption?: string | null
          client_workspace_id?: string | null
          created_at?: string
          height?: number | null
          id?: string
          ingest_run_id?: string | null
          is_usable?: boolean | null
          kind?: string
          sha1: string
          source_url?: string | null
          storage_path: string
          text_density?: number | null
          text_density_checked_at?: string | null
          width?: number | null
        }
        Update: {
          brand_kit_id?: string
          caption?: string | null
          client_workspace_id?: string | null
          created_at?: string
          height?: number | null
          id?: string
          ingest_run_id?: string | null
          is_usable?: boolean | null
          kind?: string
          sha1?: string
          source_url?: string | null
          storage_path?: string
          text_density?: number | null
          text_density_checked_at?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "brand_kit_assets_brand_kit_id_fkey"
            columns: ["brand_kit_id"]
            referencedRelation: "brand_kits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brand_kit_assets_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brand_kit_assets_ingest_run_id_fkey"
            columns: ["ingest_run_id"]
            referencedRelation: "brand_kit_ingest_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_kit_ingest_runs: {
        Row: {
          actor_id: string | null
          actor_user_id: string | null
          brand_kit_id: string
          client_workspace_id: string | null
          cost_usd: number | null
          created_at: string
          external_run_id: string | null
          failure_reason: string | null
          id: string
          item_count: number
          source_ref: string
          source_type: string
          status: string
          updated_at: string
          waitpoint_token_id: string | null
        }
        Insert: {
          actor_id?: string | null
          actor_user_id?: string | null
          brand_kit_id: string
          client_workspace_id?: string | null
          cost_usd?: number | null
          created_at?: string
          external_run_id?: string | null
          failure_reason?: string | null
          id?: string
          item_count?: number
          source_ref: string
          source_type: string
          status?: string
          updated_at?: string
          waitpoint_token_id?: string | null
        }
        Update: {
          actor_id?: string | null
          actor_user_id?: string | null
          brand_kit_id?: string
          client_workspace_id?: string | null
          cost_usd?: number | null
          created_at?: string
          external_run_id?: string | null
          failure_reason?: string | null
          id?: string
          item_count?: number
          source_ref?: string
          source_type?: string
          status?: string
          updated_at?: string
          waitpoint_token_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "brand_kit_ingest_runs_brand_kit_id_fkey"
            columns: ["brand_kit_id"]
            referencedRelation: "brand_kits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brand_kit_ingest_runs_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_kits: {
        Row: {
          avatar_url: string | null
          client_workspace_id: string | null
          cloned_voice_id: string | null
          colors: Json | null
          created_at: string | null
          guidelines: string | null
          id: string
          publisher_id: string | null
          templates: Json | null
          updated_at: string | null
          video_config: Json
          visual_identity: Json | null
        }
        Insert: {
          avatar_url?: string | null
          client_workspace_id?: string | null
          cloned_voice_id?: string | null
          colors?: Json | null
          created_at?: string | null
          guidelines?: string | null
          id?: string
          publisher_id?: string | null
          templates?: Json | null
          updated_at?: string | null
          video_config?: Json
          visual_identity?: Json | null
        }
        Update: {
          avatar_url?: string | null
          client_workspace_id?: string | null
          cloned_voice_id?: string | null
          colors?: Json | null
          created_at?: string | null
          guidelines?: string | null
          id?: string
          publisher_id?: string | null
          templates?: Json | null
          updated_at?: string | null
          video_config?: Json
          visual_identity?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "brand_kits_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "brand_kits_cloned_voice_id_fkey"
            columns: ["cloned_voice_id"]
            referencedRelation: "cloned_voices"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_memory: {
        Row: {
          category: string | null
          created_at: string | null
          id: string
          key: string
          source_document_id: string | null
          updated_at: string | null
          user_id: string
          value: string
        }
        Insert: {
          category?: string | null
          created_at?: string | null
          id?: string
          key: string
          source_document_id?: string | null
          updated_at?: string | null
          user_id: string
          value: string
        }
        Update: {
          category?: string | null
          created_at?: string | null
          id?: string
          key?: string
          source_document_id?: string | null
          updated_at?: string | null
          user_id?: string
          value?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_memory_source_document_id_fkey"
            columns: ["source_document_id"]
            referencedRelation: "brand_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_research_runs: {
        Row: {
          actor_user_id: string | null
          client_workspace_id: string
          completed_at: string | null
          cost_usd: number | null
          created_at: string
          error: string | null
          id: string
          sources: Json
          status: string
        }
        Insert: {
          actor_user_id?: string | null
          client_workspace_id: string
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          error?: string | null
          id?: string
          sources?: Json
          status?: string
        }
        Update: {
          actor_user_id?: string | null
          client_workspace_id?: string
          completed_at?: string | null
          cost_usd?: number | null
          created_at?: string
          error?: string | null
          id?: string
          sources?: Json
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_research_runs_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      client_interviews: {
        Row: {
          am_user_id: string | null
          archived_at: string | null
          captured_answers: Json
          client_workspace_id: string
          created_at: string
          field_origin_flags: Json
          id: string
          interview_date: string | null
          interview_question_set: Json
          transcript: string | null
          updated_at: string
        }
        Insert: {
          am_user_id?: string | null
          archived_at?: string | null
          captured_answers?: Json
          client_workspace_id: string
          created_at?: string
          field_origin_flags?: Json
          id?: string
          interview_date?: string | null
          interview_question_set?: Json
          transcript?: string | null
          updated_at?: string
        }
        Update: {
          am_user_id?: string | null
          archived_at?: string | null
          captured_answers?: Json
          client_workspace_id?: string
          created_at?: string
          field_origin_flags?: Json
          id?: string
          interview_date?: string | null
          interview_question_set?: Json
          transcript?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_interviews_am_user_id_fkey"
            columns: ["am_user_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_interviews_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      client_workspace_audit_log: {
        Row: {
          changed_at: string
          changed_by: string
          client_workspace_id: string
          field: string
          id: string
          new_value: Json | null
          old_value: Json | null
        }
        Insert: {
          changed_at?: string
          changed_by: string
          client_workspace_id: string
          field: string
          id?: string
          new_value?: Json | null
          old_value?: Json | null
        }
        Update: {
          changed_at?: string
          changed_by?: string
          client_workspace_id?: string
          field?: string
          id?: string
          new_value?: Json | null
          old_value?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "client_workspace_audit_log_changed_by_fkey"
            columns: ["changed_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_workspace_audit_log_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      client_workspaces: {
        Row: {
          agent_config: Json | null
          am_user_id: string | null
          archived_at: string | null
          billing_publisher_id: string | null
          billing_set_at: string | null
          billing_set_by: string | null
          brand_kit_id: string | null
          content_language: string | null
          content_languages: string[] | null
          created_at: string | null
          created_by: string
          editorial_owner_name: string | null
          id: string
          interview_date: string | null
          is_personal: boolean
          is_test: boolean
          lens_id: string | null
          name: string
          next_refresh_due: string | null
          onboarded_at: string | null
          onboarded_by: string | null
          onboarding_status: string
          primary_beats: string[]
          sample_inputs: Json
          slug: string
          updated_at: string | null
          updated_by: string | null
          version: number
          website_url: string | null
          workspace_kind: string
        }
        Insert: {
          agent_config?: Json | null
          am_user_id?: string | null
          archived_at?: string | null
          billing_publisher_id?: string | null
          billing_set_at?: string | null
          billing_set_by?: string | null
          brand_kit_id?: string | null
          content_language?: string | null
          content_languages?: string[] | null
          created_at?: string | null
          created_by: string
          editorial_owner_name?: string | null
          id?: string
          interview_date?: string | null
          is_personal?: boolean
          is_test?: boolean
          lens_id?: string | null
          name: string
          next_refresh_due?: string | null
          onboarded_at?: string | null
          onboarded_by?: string | null
          onboarding_status?: string
          primary_beats?: string[]
          sample_inputs?: Json
          slug: string
          updated_at?: string | null
          updated_by?: string | null
          version?: number
          website_url?: string | null
          workspace_kind?: string
        }
        Update: {
          agent_config?: Json | null
          am_user_id?: string | null
          archived_at?: string | null
          billing_publisher_id?: string | null
          billing_set_at?: string | null
          billing_set_by?: string | null
          brand_kit_id?: string | null
          content_language?: string | null
          content_languages?: string[] | null
          created_at?: string | null
          created_by?: string
          editorial_owner_name?: string | null
          id?: string
          interview_date?: string | null
          is_personal?: boolean
          is_test?: boolean
          lens_id?: string | null
          name?: string
          next_refresh_due?: string | null
          onboarded_at?: string | null
          onboarded_by?: string | null
          onboarding_status?: string
          primary_beats?: string[]
          sample_inputs?: Json
          slug?: string
          updated_at?: string | null
          updated_by?: string | null
          version?: number
          website_url?: string | null
          workspace_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_workspaces_am_user_id_fkey"
            columns: ["am_user_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_workspaces_brand_kit_id_fkey"
            columns: ["brand_kit_id"]
            referencedRelation: "brand_kits"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_workspaces_lens_id_fkey"
            columns: ["lens_id"]
            referencedRelation: "lenses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_workspaces_updated_by_fkey"
            columns: ["updated_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      cloned_voices: {
        Row: {
          created_at: string
          credits_charged: number
          credits_refunded: boolean
          dashscope_model: string
          dashscope_voice_id: string | null
          error_code: string | null
          error_message: string | null
          id: string
          name: string
          preferred_name: string
          publisher_id: string
          provider_adapter: string
          provider_status: string | null
          ref_audio_bucket: string
          ref_audio_path: string | null
          ref_text: string | null
          sample_duration_seconds: number | null
          status: string
          updated_at: string
          voice_clone_billing_id: string | null
        }
        Insert: {
          created_at?: string
          credits_charged?: number
          credits_refunded?: boolean
          dashscope_model?: string
          dashscope_voice_id?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          name: string
          preferred_name: string
          publisher_id: string
          provider_adapter?: string
          provider_status?: string | null
          ref_audio_bucket?: string
          ref_audio_path?: string | null
          ref_text?: string | null
          sample_duration_seconds?: number | null
          status?: string
          updated_at?: string
          voice_clone_billing_id?: string | null
        }
        Update: {
          created_at?: string
          credits_charged?: number
          credits_refunded?: boolean
          dashscope_model?: string
          dashscope_voice_id?: string | null
          error_code?: string | null
          error_message?: string | null
          id?: string
          name?: string
          preferred_name?: string
          publisher_id?: string
          provider_adapter?: string
          provider_status?: string | null
          ref_audio_bucket?: string
          ref_audio_path?: string | null
          ref_text?: string | null
          sample_duration_seconds?: number | null
          status?: string
          updated_at?: string
          voice_clone_billing_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "cloned_voices_voice_clone_billing_id_fkey"
            columns: ["voice_clone_billing_id"]
            referencedRelation: "voice_clone_billing"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_approvals: {
        Row: {
          approved_artifact_hash: string
          approver_id: string
          approver_name: string
          client_workspace_id: string
          compliance_piece_id: string
          created_at: string
          id: string
          ruleset_snapshot_id: string
          superseded_at: string | null
          superseded_reason: string | null
        }
        Insert: {
          approved_artifact_hash: string
          approver_id: string
          approver_name: string
          client_workspace_id: string
          compliance_piece_id: string
          created_at?: string
          id?: string
          ruleset_snapshot_id: string
          superseded_at?: string | null
          superseded_reason?: string | null
        }
        Update: {
          approved_artifact_hash?: string
          approver_id?: string
          approver_name?: string
          client_workspace_id?: string
          compliance_piece_id?: string
          created_at?: string
          id?: string
          ruleset_snapshot_id?: string
          superseded_at?: string | null
          superseded_reason?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "compliance_approvals_approver_id_fkey"
            columns: ["approver_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_approvals_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_approvals_compliance_piece_id_fkey"
            columns: ["compliance_piece_id"]
            referencedRelation: "compliance_pieces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_approvals_ruleset_snapshot_id_fkey"
            columns: ["ruleset_snapshot_id"]
            referencedRelation: "compliance_ruleset_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_audit_chain_head: {
        Row: {
          checkpoint_at: string | null
          checkpoint_entry_hash: string | null
          checkpoint_seq: number
          client_workspace_id: string
          full_verified_at: string | null
          last_entry_hash: string | null
          last_seq: number
          updated_at: string
        }
        Insert: {
          checkpoint_at?: string | null
          checkpoint_entry_hash?: string | null
          checkpoint_seq?: number
          client_workspace_id: string
          full_verified_at?: string | null
          last_entry_hash?: string | null
          last_seq?: number
          updated_at?: string
        }
        Update: {
          checkpoint_at?: string | null
          checkpoint_entry_hash?: string | null
          checkpoint_seq?: number
          client_workspace_id?: string
          full_verified_at?: string | null
          last_entry_hash?: string | null
          last_seq?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_audit_chain_head_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_audit_log: {
        Row: {
          action: string
          actor_id: string | null
          client_workspace_id: string
          compliance_piece_id: string | null
          content: Json
          content_canonical: string
          created_at: string
          decision: string | null
          entry_hash: string
          hmac_key_version: number
          hmac_schema_version: number
          id: string
          payload_hmac: string
          prev_hash: string
          rendered_output_hash: string | null
          ruleset_snapshot_id: string | null
          seq: number
        }
        Insert: {
          action: string
          actor_id?: string | null
          client_workspace_id: string
          compliance_piece_id?: string | null
          content: Json
          content_canonical: string
          created_at?: string
          decision?: string | null
          entry_hash: string
          hmac_key_version: number
          hmac_schema_version: number
          id?: string
          payload_hmac: string
          prev_hash: string
          rendered_output_hash?: string | null
          ruleset_snapshot_id?: string | null
          seq: number
        }
        Update: {
          action?: string
          actor_id?: string | null
          client_workspace_id?: string
          compliance_piece_id?: string | null
          content?: Json
          content_canonical?: string
          created_at?: string
          decision?: string | null
          entry_hash?: string
          hmac_key_version?: number
          hmac_schema_version?: number
          id?: string
          payload_hmac?: string
          prev_hash?: string
          rendered_output_hash?: string | null
          ruleset_snapshot_id?: string | null
          seq?: number
        }
        Relationships: [
          {
            foreignKeyName: "compliance_audit_log_actor_id_fkey"
            columns: ["actor_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_audit_log_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_audit_log_compliance_piece_id_fkey"
            columns: ["compliance_piece_id"]
            referencedRelation: "compliance_pieces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_audit_log_ruleset_snapshot_id_fkey"
            columns: ["ruleset_snapshot_id"]
            referencedRelation: "compliance_ruleset_snapshots"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_pieces: {
        Row: {
          approved_artifact_hash: string | null
          client_workspace_id: string
          content_output_id: string | null
          created_at: string
          created_by: string
          current_approval_id: string | null
          id: string
          language: string
          last_editor_id: string | null
          ruleset_snapshot_id: string | null
          status: string
          updated_at: string
          version: number
        }
        Insert: {
          approved_artifact_hash?: string | null
          client_workspace_id: string
          content_output_id?: string | null
          created_at?: string
          created_by: string
          current_approval_id?: string | null
          id?: string
          language?: string
          last_editor_id?: string | null
          ruleset_snapshot_id?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Update: {
          approved_artifact_hash?: string | null
          client_workspace_id?: string
          content_output_id?: string | null
          created_at?: string
          created_by?: string
          current_approval_id?: string | null
          id?: string
          language?: string
          last_editor_id?: string | null
          ruleset_snapshot_id?: string | null
          status?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "compliance_pieces_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_pieces_content_output_id_fkey"
            columns: ["content_output_id"]
            referencedRelation: "content_outputs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_pieces_created_by_fkey"
            columns: ["created_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_pieces_last_editor_id_fkey"
            columns: ["last_editor_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_pieces_ruleset_snapshot_id_fkey"
            columns: ["ruleset_snapshot_id"]
            referencedRelation: "compliance_ruleset_snapshots"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "fk_compliance_pieces_current_approval"
            columns: ["current_approval_id"]
            referencedRelation: "compliance_approvals"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_rules: {
        Row: {
          category: string | null
          created_at: string
          disclaimer_text: string | null
          format: string | null
          id: string
          jurisdiction: string
          overridable: boolean
          pattern: string | null
          rule_type: string
          ruleset_id: string
          severity: string
        }
        Insert: {
          category?: string | null
          created_at?: string
          disclaimer_text?: string | null
          format?: string | null
          id?: string
          jurisdiction: string
          overridable?: boolean
          pattern?: string | null
          rule_type: string
          ruleset_id: string
          severity?: string
        }
        Update: {
          category?: string | null
          created_at?: string
          disclaimer_text?: string | null
          format?: string | null
          id?: string
          jurisdiction?: string
          overridable?: boolean
          pattern?: string | null
          rule_type?: string
          ruleset_id?: string
          severity?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_rules_ruleset_id_fkey"
            columns: ["ruleset_id"]
            referencedRelation: "compliance_rulesets"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_ruleset_snapshots: {
        Row: {
          baseline_ruleset_id: string | null
          client_workspace_id: string
          content_hash: string
          created_at: string
          id: string
          jurisdiction: string
          override_ruleset_id: string | null
          resolved_rules: Json
        }
        Insert: {
          baseline_ruleset_id?: string | null
          client_workspace_id: string
          content_hash: string
          created_at?: string
          id?: string
          jurisdiction: string
          override_ruleset_id?: string | null
          resolved_rules: Json
        }
        Update: {
          baseline_ruleset_id?: string | null
          client_workspace_id?: string
          content_hash?: string
          created_at?: string
          id?: string
          jurisdiction?: string
          override_ruleset_id?: string | null
          resolved_rules?: Json
        }
        Relationships: [
          {
            foreignKeyName: "compliance_ruleset_snapshots_baseline_ruleset_id_fkey"
            columns: ["baseline_ruleset_id"]
            referencedRelation: "compliance_rulesets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_ruleset_snapshots_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_ruleset_snapshots_override_ruleset_id_fkey"
            columns: ["override_ruleset_id"]
            referencedRelation: "compliance_rulesets"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_rulesets: {
        Row: {
          client_workspace_id: string | null
          created_at: string
          created_by: string | null
          id: string
          is_current: boolean
          jurisdiction: string
          label: string | null
          version: number
        }
        Insert: {
          client_workspace_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_current?: boolean
          jurisdiction: string
          label?: string | null
          version?: number
        }
        Update: {
          client_workspace_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_current?: boolean
          jurisdiction?: string
          label?: string | null
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "compliance_rulesets_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_rulesets_created_by_fkey"
            columns: ["created_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_workspace_approvers: {
        Row: {
          approver_id: string
          client_workspace_id: string
          granted_at: string
          granted_by: string | null
          id: string
          revoked_at: string | null
          role: string
        }
        Insert: {
          approver_id: string
          client_workspace_id: string
          granted_at?: string
          granted_by?: string | null
          id?: string
          revoked_at?: string | null
          role?: string
        }
        Update: {
          approver_id?: string
          client_workspace_id?: string
          granted_at?: string
          granted_by?: string | null
          id?: string
          revoked_at?: string | null
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_workspace_approvers_approver_id_fkey"
            columns: ["approver_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_workspace_approvers_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "compliance_workspace_approvers_granted_by_fkey"
            columns: ["granted_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      compliance_workspace_config: {
        Row: {
          brand_pack_ready: boolean
          client_workspace_id: string
          created_at: string
          data_residency_region: string | null
          jurisdiction: string | null
          regulator: string | null
          settings: Json
          updated_at: string
        }
        Insert: {
          brand_pack_ready?: boolean
          client_workspace_id: string
          created_at?: string
          data_residency_region?: string | null
          jurisdiction?: string | null
          regulator?: string | null
          settings?: Json
          updated_at?: string
        }
        Update: {
          brand_pack_ready?: boolean
          client_workspace_id?: string
          created_at?: string
          data_residency_region?: string | null
          jurisdiction?: string | null
          regulator?: string | null
          settings?: Json
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "compliance_workspace_config_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      content_output_posts: {
        Row: {
          content_output_id: string
          created_at: string
          error_message: string | null
          external_id: string | null
          id: string
          method: string
          payload: Json | null
          platform: string
          post_type: string | null
          publisher_id: string
          status: string
          updated_at: string
          url: string | null
        }
        Insert: {
          content_output_id: string
          created_at?: string
          error_message?: string | null
          external_id?: string | null
          id?: string
          method?: string
          payload?: Json | null
          platform: string
          post_type?: string | null
          publisher_id: string
          status: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          content_output_id?: string
          created_at?: string
          error_message?: string | null
          external_id?: string | null
          id?: string
          method?: string
          payload?: Json | null
          platform?: string
          post_type?: string | null
          publisher_id?: string
          status?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_output_posts_content_output_id_fkey"
            columns: ["content_output_id"]
            referencedRelation: "content_outputs"
            referencedColumns: ["id"]
          },
        ]
      }
      content_outputs: {
        Row: {
          audio_file: Json | null
          carousel_copy: Json | null
          carousel_structure: Json | null
          client_workspace_id: string | null
          confidence_score: number | null
          content: Json
          content_log: Json
          created_at: string | null
          generated_image_urls: Json | null
          hero_image: Json | null
          id: string
          is_current: boolean
          language: string
          regeneration_feedback: string | null
          rejection_reason: string | null
          research_derived: boolean
          review_status: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          run_id: string
          sources: Json
          status: string | null
          stitch_heartbeat_at: string | null
          stitch_job_id: string | null
          version_number: number
          video_progress: number | null
          video_stage: string | null
          video_status: string | null
          video_url: string | null
        }
        Insert: {
          audio_file?: Json | null
          carousel_copy?: Json | null
          carousel_structure?: Json | null
          client_workspace_id?: string | null
          confidence_score?: number | null
          content: Json
          content_log?: Json
          created_at?: string | null
          generated_image_urls?: Json | null
          hero_image?: Json | null
          id?: string
          is_current?: boolean
          language?: string
          regeneration_feedback?: string | null
          rejection_reason?: string | null
          research_derived?: boolean
          review_status?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id: string
          sources?: Json
          status?: string | null
          stitch_heartbeat_at?: string | null
          stitch_job_id?: string | null
          version_number?: number
          video_progress?: number | null
          video_stage?: string | null
          video_status?: string | null
          video_url?: string | null
        }
        Update: {
          audio_file?: Json | null
          carousel_copy?: Json | null
          carousel_structure?: Json | null
          client_workspace_id?: string | null
          confidence_score?: number | null
          content?: Json
          content_log?: Json
          created_at?: string | null
          generated_image_urls?: Json | null
          hero_image?: Json | null
          id?: string
          is_current?: boolean
          language?: string
          regeneration_feedback?: string | null
          rejection_reason?: string | null
          research_derived?: boolean
          review_status?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          run_id?: string
          sources?: Json
          status?: string | null
          stitch_heartbeat_at?: string | null
          stitch_job_id?: string | null
          version_number?: number
          video_progress?: number | null
          video_stage?: string | null
          video_status?: string | null
          video_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "content_outputs_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_outputs_run_id_fkey"
            columns: ["run_id"]
            referencedRelation: "runs"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_transactions: {
        Row: {
          amount: number
          balance_after: number
          created_at: string | null
          dedupe_id: string | null
          description: string | null
          id: string
          media_request_id: string | null
          publisher_id: string
          related_run_id: string | null
          stripe_payment_id: string | null
          type: string
          workspace_id: string | null
        }
        Insert: {
          amount: number
          balance_after: number
          created_at?: string | null
          dedupe_id?: string | null
          description?: string | null
          id?: string
          media_request_id?: string | null
          publisher_id: string
          related_run_id?: string | null
          stripe_payment_id?: string | null
          type: string
          workspace_id?: string | null
        }
        Update: {
          amount?: number
          balance_after?: number
          created_at?: string | null
          dedupe_id?: string | null
          description?: string | null
          id?: string
          media_request_id?: string | null
          publisher_id?: string
          related_run_id?: string | null
          stripe_payment_id?: string | null
          type?: string
          workspace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "credit_transactions_related_run_id_fkey"
            columns: ["related_run_id"]
            referencedRelation: "runs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_transactions_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      credits: {
        Row: {
          balance: number
          created_at: string | null
          id: string
          publisher_id: string
          updated_at: string | null
          user_email: string | null
          user_name: string | null
        }
        Insert: {
          balance?: number
          created_at?: string | null
          id?: string
          publisher_id: string
          updated_at?: string | null
          user_email?: string | null
          user_name?: string | null
        }
        Update: {
          balance?: number
          created_at?: string | null
          id?: string
          publisher_id?: string
          updated_at?: string | null
          user_email?: string | null
          user_name?: string | null
        }
        Relationships: []
      }
      usage_conversions: {
        Row: {
          converted_cents: number
          converted_publishers: number
          id: string
          note: string | null
          ran_at: string
        }
        Insert: {
          converted_cents?: number
          converted_publishers?: number
          id: string
          note?: string | null
          ran_at?: string
        }
        Update: {
          converted_cents?: number
          converted_publishers?: number
          id?: string
          note?: string | null
          ran_at?: string
        }
        Relationships: []
      }
      usage_allowances: {
        Row: {
          anchor_at: string
          created_at: string
          limit_email_sent_for_period: string | null
          limit_reached_at: string | null
          period_start: string
          plan: string
          publisher_id: string
          updated_at: string
          used_cents: number
          weekly_limit_cents: number
        }
        Insert: {
          anchor_at?: string
          created_at?: string
          limit_email_sent_for_period?: string | null
          limit_reached_at?: string | null
          period_start?: string
          plan?: string
          publisher_id: string
          updated_at?: string
          used_cents?: number
          weekly_limit_cents?: number
        }
        Update: {
          anchor_at?: string
          created_at?: string
          limit_email_sent_for_period?: string | null
          limit_reached_at?: string | null
          period_start?: string
          plan?: string
          publisher_id?: string
          updated_at?: string
          used_cents?: number
          weekly_limit_cents?: number
        }
        Relationships: []
      }
      workspace_usage_events: {
        Row: {
          a47_reason: string | null
          actor_user_id: string | null
          billing_publisher_id: string | null
          cents: number
          cost_usd: number | null
          created_at: string
          dedupe_key: string
          id: string
          kind: string
          paid_by: string
          reversed_at: string | null
          workspace_id: string
        }
        Insert: {
          a47_reason?: string | null
          actor_user_id?: string | null
          billing_publisher_id?: string | null
          cents: number
          cost_usd?: number | null
          created_at?: string
          dedupe_key: string
          id?: string
          kind: string
          paid_by: string
          reversed_at?: string | null
          workspace_id: string
        }
        Update: {
          a47_reason?: string | null
          actor_user_id?: string | null
          billing_publisher_id?: string | null
          cents?: number
          cost_usd?: number | null
          created_at?: string
          dedupe_key?: string
          id?: string
          kind?: string
          paid_by?: string
          reversed_at?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      workspace_usage_notices: {
        Row: {
          billing_publisher_id: string
          created_at: string
          kind: string
          period_start: string
          recipients: string[]
          workspace_id: string
        }
        Insert: {
          billing_publisher_id: string
          created_at?: string
          kind: string
          period_start: string
          recipients?: string[]
          workspace_id: string
        }
        Update: {
          billing_publisher_id?: string
          created_at?: string
          kind?: string
          period_start?: string
          recipients?: string[]
          workspace_id?: string
        }
        Relationships: []
      }
      editorial_guideline_versions: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          approved_by_name: string | null
          archived_at: string | null
          created_at: string
          created_by: string | null
          editorial_guideline_id: string
          id: string
          is_approved: boolean
          is_current: boolean
          json_payload: Json
          rendered_generation_markdown: string | null
          rendered_markdown: string | null
          updated_at: string
          version: number
          version_at_approval: number | null
          version_number: number
        }
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          approved_by_name?: string | null
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          editorial_guideline_id: string
          id?: string
          is_approved?: boolean
          is_current?: boolean
          json_payload: Json
          rendered_generation_markdown?: string | null
          rendered_markdown?: string | null
          updated_at?: string
          version?: number
          version_at_approval?: number | null
          version_number: number
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          approved_by_name?: string | null
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          editorial_guideline_id?: string
          id?: string
          is_approved?: boolean
          is_current?: boolean
          json_payload?: Json
          rendered_generation_markdown?: string | null
          rendered_markdown?: string | null
          updated_at?: string
          version?: number
          version_at_approval?: number | null
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "editorial_guideline_versions_approved_by_fkey"
            columns: ["approved_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "editorial_guideline_versions_created_by_fkey"
            columns: ["created_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "editorial_guideline_versions_editorial_guideline_id_fkey"
            columns: ["editorial_guideline_id"]
            referencedRelation: "editorial_guidelines"
            referencedColumns: ["id"]
          },
        ]
      }
      editorial_guidelines: {
        Row: {
          archived_at: string | null
          client_workspace_id: string
          created_at: string
          id: string
        }
        Insert: {
          archived_at?: string | null
          client_workspace_id: string
          created_at?: string
          id?: string
        }
        Update: {
          archived_at?: string | null
          client_workspace_id?: string
          created_at?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "editorial_guidelines_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_articles: {
        Row: {
          cluster_id: string | null
          cluster_status: string
          created_at: string
          credibility: number
          embed_status: string
          embedding: string | null
          id: string
          jurisdiction: string | null
          published_at: string | null
          source: string | null
          source_url: string | null
          summary: string | null
          title: string | null
          velocity: number
        }
        Insert: {
          cluster_id?: string | null
          cluster_status?: string
          created_at?: string
          credibility?: number
          embed_status?: string
          embedding?: string | null
          id?: string
          jurisdiction?: string | null
          published_at?: string | null
          source?: string | null
          source_url?: string | null
          summary?: string | null
          title?: string | null
          velocity?: number
        }
        Update: {
          cluster_id?: string | null
          cluster_status?: string
          created_at?: string
          credibility?: number
          embed_status?: string
          embedding?: string | null
          id?: string
          jurisdiction?: string | null
          published_at?: string | null
          source?: string | null
          source_url?: string | null
          summary?: string | null
          title?: string | null
          velocity?: number
        }
        Relationships: [
          {
            foreignKeyName: "feed_articles_cluster_id_fkey"
            columns: ["cluster_id"]
            referencedRelation: "feed_cluster_centroids"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_cluster_centroids: {
        Row: {
          centroid: string | null
          created_at: string
          id: string
          jurisdiction: string | null
          label: string | null
          last_updated: string
          member_count: number
          window_start: string | null
        }
        Insert: {
          centroid?: string | null
          created_at?: string
          id?: string
          jurisdiction?: string | null
          label?: string | null
          last_updated?: string
          member_count?: number
          window_start?: string | null
        }
        Update: {
          centroid?: string | null
          created_at?: string
          id?: string
          jurisdiction?: string | null
          label?: string | null
          last_updated?: string
          member_count?: number
          window_start?: string | null
        }
        Relationships: []
      }
      feed_idea_cards: {
        Row: {
          client_workspace_id: string
          cluster_id: string
          compliance_flag: string | null
          created_at: string
          credibility: number | null
          for_date: string | null
          id: string
          lane: string | null
          localized_angle: string | null
          relevance_reasoning: string | null
          score: number | null
          trend_signal: string | null
        }
        Insert: {
          client_workspace_id: string
          cluster_id: string
          compliance_flag?: string | null
          created_at?: string
          credibility?: number | null
          for_date?: string | null
          id?: string
          lane?: string | null
          localized_angle?: string | null
          relevance_reasoning?: string | null
          score?: number | null
          trend_signal?: string | null
        }
        Update: {
          client_workspace_id?: string
          cluster_id?: string
          compliance_flag?: string | null
          created_at?: string
          credibility?: number | null
          for_date?: string | null
          id?: string
          lane?: string | null
          localized_angle?: string | null
          relevance_reasoning?: string | null
          score?: number | null
          trend_signal?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "feed_idea_cards_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_idea_cards_cluster_id_fkey"
            columns: ["cluster_id"]
            referencedRelation: "feed_cluster_centroids"
            referencedColumns: ["id"]
          },
        ]
      }
      format_specs: {
        Row: {
          format: string
          id: string
          is_active: boolean | null
          spec_details: Json | null
          spec_name: string
        }
        Insert: {
          format: string
          id?: string
          is_active?: boolean | null
          spec_details?: Json | null
          spec_name: string
        }
        Update: {
          format?: string
          id?: string
          is_active?: boolean | null
          spec_details?: Json | null
          spec_name?: string
        }
        Relationships: []
      }
      investor_inquiries: {
        Row: {
          created_at: string
          email: string
          firm: string | null
          id: string
          message: string | null
          name: string
          role: string | null
          source: string
        }
        Insert: {
          created_at?: string
          email: string
          firm?: string | null
          id?: string
          message?: string | null
          name: string
          role?: string | null
          source?: string
        }
        Update: {
          created_at?: string
          email?: string
          firm?: string | null
          id?: string
          message?: string | null
          name?: string
          role?: string | null
          source?: string
        }
        Relationships: []
      }
      lens_versions: {
        Row: {
          created_at: string | null
          created_by: string | null
          id: string
          is_current: boolean | null
          is_definitive: boolean | null
          client_confirmed_at: string | null
          client_confirmed_by_name: string | null
          client_confirmation_recorded_by: string | null
          client_confirmation_recorded_by_name: string | null
          client_confirmation_note: string | null
          writer_target_article_words: number | null
          writer_article_min_words: number | null
          writer_article_max_words: number | null
          writer_max_sentence_words: number | null
          writer_max_paragraph_sentences: number | null
          writer_max_paragraph_words: number | null
          writer_forbid_body_questions: boolean | null
          writer_forbid_body_exclamations: boolean | null
          writer_opening_summary_enabled: boolean | null
          writer_opening_summary_bullet_count: number | null
          writer_opening_summary_max_words_per_bullet: number | null
          writer_research_posture: string | null
          writer_constraints_confirmed_at: string | null
          writer_constraints_confirmed_by: string | null
          writer_constraints_confirmed_by_name: string | null
          json_payload: Json | null
          lens_id: string
          lens_type: string
          version_number: number
        }
        Insert: {
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_current?: boolean | null
          is_definitive?: boolean | null
          client_confirmed_at?: string | null
          client_confirmed_by_name?: string | null
          client_confirmation_recorded_by?: string | null
          client_confirmation_recorded_by_name?: string | null
          client_confirmation_note?: string | null
          writer_target_article_words?: number | null
          writer_article_min_words?: number | null
          writer_article_max_words?: number | null
          writer_max_sentence_words?: number | null
          writer_max_paragraph_sentences?: number | null
          writer_max_paragraph_words?: number | null
          writer_forbid_body_questions?: boolean | null
          writer_forbid_body_exclamations?: boolean | null
          writer_opening_summary_enabled?: boolean | null
          writer_opening_summary_bullet_count?: number | null
          writer_opening_summary_max_words_per_bullet?: number | null
          writer_research_posture?: string | null
          writer_constraints_confirmed_at?: string | null
          writer_constraints_confirmed_by?: string | null
          writer_constraints_confirmed_by_name?: string | null
          json_payload?: Json | null
          lens_id: string
          lens_type?: string
          version_number?: number
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          id?: string
          is_current?: boolean | null
          is_definitive?: boolean | null
          client_confirmed_at?: string | null
          client_confirmed_by_name?: string | null
          client_confirmation_recorded_by?: string | null
          client_confirmation_recorded_by_name?: string | null
          client_confirmation_note?: string | null
          writer_target_article_words?: number | null
          writer_article_min_words?: number | null
          writer_article_max_words?: number | null
          writer_max_sentence_words?: number | null
          writer_max_paragraph_sentences?: number | null
          writer_max_paragraph_words?: number | null
          writer_forbid_body_questions?: boolean | null
          writer_forbid_body_exclamations?: boolean | null
          writer_opening_summary_enabled?: boolean | null
          writer_opening_summary_bullet_count?: number | null
          writer_opening_summary_max_words_per_bullet?: number | null
          writer_research_posture?: string | null
          writer_constraints_confirmed_at?: string | null
          writer_constraints_confirmed_by?: string | null
          writer_constraints_confirmed_by_name?: string | null
          json_payload?: Json | null
          lens_id?: string
          lens_type?: string
          version_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "lens_versions_created_by_fkey"
            columns: ["created_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lens_versions_lens_id_fkey"
            columns: ["lens_id"]
            referencedRelation: "lenses"
            referencedColumns: ["id"]
          },
        ]
      }
      lenses: {
        Row: {
          archived_at: string | null
          client_workspace_id: string | null
          created_at: string | null
          id: string
          lens_type: string | null
          name: string
          publisher_id: string
        }
        Insert: {
          archived_at?: string | null
          client_workspace_id?: string | null
          created_at?: string | null
          id?: string
          lens_type?: string | null
          name?: string
          publisher_id: string
        }
        Update: {
          archived_at?: string | null
          client_workspace_id?: string | null
          created_at?: string | null
          id?: string
          lens_type?: string | null
          name?: string
          publisher_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lenses_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "lenses_publisher_id_fkey"
            columns: ["publisher_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      mission_control_preview_daily_usage: {
        Row: {
          actor_user_id: string
          usage_date: string
          accepted_messages: number
          created_at: string
          updated_at: string
        }
        Insert: {
          actor_user_id: string
          usage_date: string
          accepted_messages?: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          actor_user_id?: string
          usage_date?: string
          accepted_messages?: number
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      mission_control_preview_mutations: {
        Row: {
          committed_revision: number
          created_at: string
          mutation_key: string
          patch: Json
          session_id: string
        }
        Insert: {
          committed_revision: number
          created_at?: string
          mutation_key: string
          patch: Json
          session_id: string
        }
        Update: {
          committed_revision?: number
          created_at?: string
          mutation_key?: string
          patch?: Json
          session_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mission_control_preview_mutations_session_id_fkey"
            columns: ["session_id"]
            referencedRelation: "mission_control_preview_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      mission_control_preview_sessions: {
        Row: {
          actor_user_id: string
          created_at: string
          expires_at: string
          id: string
          revision: number
          seed_version: string
          state: Json
          updated_at: string
          workspace_id: string
        }
        Insert: {
          actor_user_id: string
          created_at?: string
          expires_at: string
          id?: string
          revision?: number
          seed_version: string
          state: Json
          updated_at?: string
          workspace_id: string
        }
        Update: {
          actor_user_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          revision?: number
          seed_version?: string
          state?: Json
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mission_control_preview_sessions_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      news: {
        Row: {
          article_detail_json: Json | null
          blurb: string | null
          category: string | null
          context: string | null
          created_at: string | null
          date: string | null
          deep_research_article: string | null
          editor_approved: boolean | null
          explainer: string | null
          "Geo region": string | null
          grok_check: string | null
          id: number | null
          image_scrape_url: string | null
          news_id: string
          news_origin: string | null
          original_url: string | null
          podcast_text: string | null
          publisher_id: string | null
          research_posture: string | null
          research_recency: Json | null
          search_keyword: string | null
          search_tsv: unknown
          signal: string | null
          sonar_pro_check: string | null
          sonar_vs_grok: string | null
          source_type: string | null
          sources: Json | null
          specific_time: string | null
          summary: string | null
          title: string
          topic_tags: string[] | null
          trending_velocity: string | null
          updated_at: string | null
        }
        Insert: {
          article_detail_json?: Json | null
          blurb?: string | null
          category?: string | null
          context?: string | null
          created_at?: string | null
          date?: string | null
          deep_research_article?: string | null
          editor_approved?: boolean | null
          explainer?: string | null
          "Geo region"?: string | null
          grok_check?: string | null
          id?: number | null
          image_scrape_url?: string | null
          news_id?: string
          news_origin?: string | null
          original_url?: string | null
          podcast_text?: string | null
          publisher_id?: string | null
          research_posture?: string | null
          research_recency?: Json | null
          search_keyword?: string | null
          search_tsv?: unknown
          signal?: string | null
          sonar_pro_check?: string | null
          sonar_vs_grok?: string | null
          source_type?: string | null
          sources?: Json | null
          specific_time?: string | null
          summary?: string | null
          title: string
          topic_tags?: string[] | null
          trending_velocity?: string | null
          updated_at?: string | null
        }
        Update: {
          article_detail_json?: Json | null
          blurb?: string | null
          category?: string | null
          context?: string | null
          created_at?: string | null
          date?: string | null
          deep_research_article?: string | null
          editor_approved?: boolean | null
          explainer?: string | null
          "Geo region"?: string | null
          grok_check?: string | null
          id?: number | null
          image_scrape_url?: string | null
          news_id?: string
          news_origin?: string | null
          original_url?: string | null
          podcast_text?: string | null
          publisher_id?: string | null
          research_posture?: string | null
          research_recency?: Json | null
          search_keyword?: string | null
          search_tsv?: unknown
          signal?: string | null
          sonar_pro_check?: string | null
          sonar_vs_grok?: string | null
          source_type?: string | null
          sources?: Json | null
          specific_time?: string | null
          summary?: string | null
          title?: string
          topic_tags?: string[] | null
          trending_velocity?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      notifications: {
        Row: {
          created_at: string | null
          id: string
          is_read: boolean | null
          message: string
          preview_data: Json | null
          publisher_id: string
          related_automation_id: string | null
          related_run_id: string | null
          title: string
          type: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message: string
          preview_data?: Json | null
          publisher_id: string
          related_automation_id?: string | null
          related_run_id?: string | null
          title: string
          type: string
        }
        Update: {
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message?: string
          preview_data?: Json | null
          publisher_id?: string
          related_automation_id?: string | null
          related_run_id?: string | null
          title?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_related_automation_id_fkey"
            columns: ["related_automation_id"]
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_related_run_id_fkey"
            columns: ["related_run_id"]
            referencedRelation: "runs"
            referencedColumns: ["id"]
          },
        ]
      }
      ops_alerts: {
        Row: {
          context: Json
          dedupe_key: string
          first_seen_at: string
          id: string
          kind: string
          last_seen_at: string
          message: string
          occurrence_count: number
          resolved_at: string | null
          resolved_by: string | null
          status: string
        }
        Insert: {
          context?: Json
          dedupe_key: string
          first_seen_at?: string
          id?: string
          kind: string
          last_seen_at?: string
          message: string
          occurrence_count?: number
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
        }
        Update: {
          context?: Json
          dedupe_key?: string
          first_seen_at?: string
          id?: string
          kind?: string
          last_seen_at?: string
          message?: string
          occurrence_count?: number
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
        }
        Relationships: []
      }
      podcast_episode_articles: {
        Row: {
          display_order: number
          episode_id: string
          id: string
          news_id: string
        }
        Insert: {
          display_order?: number
          episode_id: string
          id?: string
          news_id: string
        }
        Update: {
          display_order?: number
          episode_id?: string
          id?: string
          news_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "podcast_episode_articles_episode_id_fkey"
            columns: ["episode_id"]
            referencedRelation: "podcast_episodes"
            referencedColumns: ["id"]
          },
        ]
      }
      podcast_episodes: {
        Row: {
          category: string
          completed_at: string | null
          created_at: string
          error_message: string | null
          estimated_duration_seconds: number | null
          guest_voice: string
          host_voice: string
          id: string
          lens_version_id: string | null
          publisher_id: string
          script_json: Json | null
          status: string
          storage_path: string | null
          tts_provider: string
          word_count: number | null
        }
        Insert: {
          category: string
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          estimated_duration_seconds?: number | null
          guest_voice?: string
          host_voice?: string
          id?: string
          lens_version_id?: string | null
          publisher_id: string
          script_json?: Json | null
          status?: string
          storage_path?: string | null
          tts_provider?: string
          word_count?: number | null
        }
        Update: {
          category?: string
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          estimated_duration_seconds?: number | null
          guest_voice?: string
          host_voice?: string
          id?: string
          lens_version_id?: string | null
          publisher_id?: string
          script_json?: Json | null
          status?: string
          storage_path?: string | null
          tts_provider?: string
          word_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "podcast_episodes_lens_version_id_fkey"
            columns: ["lens_version_id"]
            referencedRelation: "lens_versions"
            referencedColumns: ["id"]
          },
        ]
      }
      power_studio_projects: {
        Row: {
          id: string
          publisher_id: string
          name: string
          template_id: string | null
          graph_state: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          publisher_id: string
          name: string
          template_id?: string | null
          graph_state?: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          id?: string
          publisher_id?: string
          name?: string
          template_id?: string | null
          graph_state?: Json
          created_at?: string
          updated_at?: string
        }
        Relationships: []
      }
      presenter_backgrounds: {
        Row: {
          created_at: string | null
          description: string | null
          id: string
          is_active: boolean | null
          name: string
          prompt_fragment: string
          publisher_id: string | null
          slug: string
          sort_order: number | null
          thumbnail_url: string | null
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          prompt_fragment: string
          publisher_id?: string | null
          slug: string
          sort_order?: number | null
          thumbnail_url?: string | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          prompt_fragment?: string
          publisher_id?: string | null
          slug?: string
          sort_order?: number | null
          thumbnail_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "presenter_backgrounds_publisher_id_fkey"
            columns: ["publisher_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      presenter_composites: {
        Row: {
          background_id: string
          composite_url: string
          id: string
          is_active: boolean | null
          presenter_id: string
        }
        Insert: {
          background_id: string
          composite_url: string
          id?: string
          is_active?: boolean | null
          presenter_id: string
        }
        Update: {
          background_id?: string
          composite_url?: string
          id?: string
          is_active?: boolean | null
          presenter_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "presenter_composites_background_id_fkey"
            columns: ["background_id"]
            referencedRelation: "presenter_backgrounds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "presenter_composites_presenter_id_fkey"
            columns: ["presenter_id"]
            referencedRelation: "presenters"
            referencedColumns: ["id"]
          },
        ]
      }
      presenters: {
        Row: {
          created_at: string | null
          default_voice: string
          gender: string
          heygen_image_key: string | null
          heygen_talking_photo_id: string | null
          id: string
          is_active: boolean | null
          name: string
          negative_prompt: string
          publisher_id: string | null
          slug: string
          sort_order: number | null
          thumbnail_url: string | null
          updated_at: string | null
          video_prompt_base: string
        }
        Insert: {
          created_at?: string | null
          default_voice: string
          gender: string
          heygen_image_key?: string | null
          heygen_talking_photo_id?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          negative_prompt?: string
          publisher_id?: string | null
          slug: string
          sort_order?: number | null
          thumbnail_url?: string | null
          updated_at?: string | null
          video_prompt_base: string
        }
        Update: {
          created_at?: string | null
          default_voice?: string
          gender?: string
          heygen_image_key?: string | null
          heygen_talking_photo_id?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          negative_prompt?: string
          publisher_id?: string | null
          slug?: string
          sort_order?: number | null
          thumbnail_url?: string | null
          updated_at?: string | null
          video_prompt_base?: string
        }
        Relationships: [
          {
            foreignKeyName: "presenters_publisher_id_fkey"
            columns: ["publisher_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      prompt_versions: {
        Row: {
          created_at: string | null
          id: string
          is_current: boolean | null
          prompt_name: string
          template: string
          version_number: number
        }
        Insert: {
          created_at?: string | null
          id?: string
          is_current?: boolean | null
          prompt_name: string
          template: string
          version_number?: number
        }
        Update: {
          created_at?: string | null
          id?: string
          is_current?: boolean | null
          prompt_name?: string
          template?: string
          version_number?: number
        }
        Relationships: []
      }
      publishers: {
        Row: {
          avatar_color_index: number | null
          avatar_url: string | null
          bio: string | null
          brand_synthesis: Json | null
          created_at: string | null
          creator_onboarding_completed_at: string | null
          dashboard_how_it_works_dismissed_at: string | null
          default_format: string | null
          default_lens_id: string | null
          display_name: string | null
          full_platform_access: boolean
          id: string
          interested_in_mission_control: boolean
          interests: Json | null
          is_staff: boolean
          name: string | null
          phone: string | null
          preferred_creation_mode: string | null
          timezone: string | null
          updated_at: string | null
        }
        Insert: {
          avatar_color_index?: number | null
          avatar_url?: string | null
          bio?: string | null
          brand_synthesis?: Json | null
          created_at?: string | null
          creator_onboarding_completed_at?: string | null
          dashboard_how_it_works_dismissed_at?: string | null
          default_format?: string | null
          default_lens_id?: string | null
          display_name?: string | null
          full_platform_access?: boolean
          id: string
          interested_in_mission_control?: boolean
          interests?: Json | null
          is_staff?: boolean
          name?: string | null
          phone?: string | null
          preferred_creation_mode?: string | null
          timezone?: string | null
          updated_at?: string | null
        }
        Update: {
          avatar_color_index?: number | null
          avatar_url?: string | null
          bio?: string | null
          brand_synthesis?: Json | null
          created_at?: string | null
          creator_onboarding_completed_at?: string | null
          dashboard_how_it_works_dismissed_at?: string | null
          default_format?: string | null
          default_lens_id?: string | null
          display_name?: string | null
          full_platform_access?: boolean
          id?: string
          interested_in_mission_control?: boolean
          interests?: Json | null
          is_staff?: boolean
          name?: string | null
          phone?: string | null
          preferred_creation_mode?: string | null
          timezone?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "publishers_default_lens_id_fkey"
            columns: ["default_lens_id"]
            referencedRelation: "lenses"
            referencedColumns: ["id"]
          },
        ]
      }
      rag_query_logs: {
        Row: {
          created_at: string | null
          id: string
          metadata: Json | null
          query_text: string
          results_count: number | null
          run_id: string | null
          top_similarity: number | null
          user_id: string
        }
        Insert: {
          created_at?: string | null
          id?: string
          metadata?: Json | null
          query_text: string
          results_count?: number | null
          run_id?: string | null
          top_similarity?: number | null
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          metadata?: Json | null
          query_text?: string
          results_count?: number | null
          run_id?: string | null
          top_similarity?: number | null
          user_id?: string
        }
        Relationships: []
      }
      runs: {
        Row: {
          automation_id: string | null
          background_id: string | null
          brand_context_cache: string | null
          client_workspace_id: string | null
          completed_at: string | null
          created_at: string | null
          format_spec_id: string
          id: string
          lens_version_id: string
          metadata: Json | null
          news_id: string | null
          presenter_id: string | null
          publisher_id: string
          selected_angle_index: number | null
          selected_style_index: number | null
          skip_reason: string | null
          status: string
          storyboard: Json | null
          video_type_id: string | null
          voice_name: string | null
        }
        Insert: {
          automation_id?: string | null
          background_id?: string | null
          brand_context_cache?: string | null
          client_workspace_id?: string | null
          completed_at?: string | null
          created_at?: string | null
          format_spec_id: string
          id?: string
          lens_version_id: string
          metadata?: Json | null
          news_id?: string | null
          presenter_id?: string | null
          publisher_id: string
          selected_angle_index?: number | null
          selected_style_index?: number | null
          skip_reason?: string | null
          status?: string
          storyboard?: Json | null
          video_type_id?: string | null
          voice_name?: string | null
        }
        Update: {
          automation_id?: string | null
          background_id?: string | null
          brand_context_cache?: string | null
          client_workspace_id?: string | null
          completed_at?: string | null
          created_at?: string | null
          format_spec_id?: string
          id?: string
          lens_version_id?: string
          metadata?: Json | null
          news_id?: string | null
          presenter_id?: string | null
          publisher_id?: string
          selected_angle_index?: number | null
          selected_style_index?: number | null
          skip_reason?: string | null
          status?: string
          storyboard?: Json | null
          video_type_id?: string | null
          voice_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "runs_automation_id_fkey"
            columns: ["automation_id"]
            referencedRelation: "automations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_background_id_fkey"
            columns: ["background_id"]
            referencedRelation: "presenter_backgrounds"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_format_spec_id_fkey"
            columns: ["format_spec_id"]
            referencedRelation: "format_specs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_lens_version_id_fkey"
            columns: ["lens_version_id"]
            referencedRelation: "lens_versions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_news_id_fkey"
            columns: ["news_id"]
            referencedRelation: "news"
            referencedColumns: ["news_id"]
          },
          {
            foreignKeyName: "runs_presenter_id_fkey"
            columns: ["presenter_id"]
            referencedRelation: "presenters"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_publisher_id_fkey"
            columns: ["publisher_id"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "runs_video_type_id_fkey"
            columns: ["video_type_id"]
            referencedRelation: "video_types"
            referencedColumns: ["id"]
          },
        ]
      }
      saved_articles: {
        Row: {
          article_id: string
          id: string
          saved_at: string
          user_id: string
        }
        Insert: {
          article_id: string
          id?: string
          saved_at?: string
          user_id: string
        }
        Update: {
          article_id?: string
          id?: string
          saved_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saved_articles_article_id_fkey"
            columns: ["article_id"]
            referencedRelation: "news"
            referencedColumns: ["news_id"]
          },
        ]
      }
      social_connections: {
        Row: {
          client_workspace_id: string | null
          connected: boolean | null
          connected_at: string | null
          created_at: string | null
          expires_at: string | null
          id: string
          platform: string
          platform_user_id: string | null
          platform_username: string | null
          postforme_account_id: string | null
          publisher_id: string
          updated_at: string | null
        }
        Insert: {
          client_workspace_id?: string | null
          connected?: boolean | null
          connected_at?: string | null
          created_at?: string | null
          expires_at?: string | null
          id?: string
          platform: string
          platform_user_id?: string | null
          platform_username?: string | null
          postforme_account_id?: string | null
          publisher_id: string
          updated_at?: string | null
        }
        Update: {
          client_workspace_id?: string | null
          connected?: boolean | null
          connected_at?: string | null
          created_at?: string | null
          expires_at?: string | null
          id?: string
          platform?: string
          platform_user_id?: string | null
          platform_username?: string | null
          postforme_account_id?: string | null
          publisher_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "social_connections_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      story_episodes: {
        Row: {
          beat_sheet: Json | null
          brief: Json | null
          created_at: string
          current_step: string
          episode_number: number
          id: string
          motion_board_path: string | null
          motion_board_url: string | null
          positions: Json | null
          project_id: string
          publisher_id: string
          updated_at: string
        }
        Insert: {
          beat_sheet?: Json | null
          brief?: Json | null
          created_at?: string
          current_step?: string
          episode_number?: number
          id?: string
          motion_board_path?: string | null
          motion_board_url?: string | null
          positions?: Json | null
          project_id: string
          publisher_id: string
          updated_at?: string
        }
        Update: {
          beat_sheet?: Json | null
          brief?: Json | null
          created_at?: string
          current_step?: string
          episode_number?: number
          id?: string
          motion_board_path?: string | null
          motion_board_url?: string | null
          positions?: Json | null
          project_id?: string
          publisher_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_episodes_project_id_publisher_id_fkey"
            columns: ["project_id", "publisher_id"]
            referencedRelation: "story_projects"
            referencedColumns: ["id", "publisher_id"]
          },
        ]
      }
      story_projects: {
        Row: {
          aspect_ratio: string
          created_at: string
          generate_audio: boolean
          genre: string
          id: string
          idea_text: string
          language: string | null
          name: string
          narration_voice: Json | null
          publisher_id: string
          sub_genre: string | null
          sub_genre_guidance: string | null
          updated_at: string
          visual_style: string | null
        }
        Insert: {
          aspect_ratio?: string
          created_at?: string
          generate_audio?: boolean
          genre: string
          id?: string
          idea_text: string
          language?: string | null
          name: string
          narration_voice?: Json | null
          publisher_id: string
          sub_genre?: string | null
          sub_genre_guidance?: string | null
          updated_at?: string
          visual_style?: string | null
        }
        Update: {
          aspect_ratio?: string
          created_at?: string
          generate_audio?: boolean
          genre?: string
          id?: string
          idea_text?: string
          language?: string | null
          name?: string
          narration_voice?: Json | null
          publisher_id?: string
          sub_genre?: string | null
          sub_genre_guidance?: string | null
          updated_at?: string
          visual_style?: string | null
        }
        Relationships: []
      }
      story_reference_assets: {
        Row: {
          created_at: string
          description: string
          id: string
          image_url: string | null
          kind: string
          name: string
          project_id: string
          publisher_id: string
          status: string
          storage_path: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          description: string
          id?: string
          image_url?: string | null
          kind: string
          name: string
          project_id: string
          publisher_id: string
          status?: string
          storage_path?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          image_url?: string | null
          kind?: string
          name?: string
          project_id?: string
          publisher_id?: string
          status?: string
          storage_path?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_reference_assets_project_id_publisher_id_fkey"
            columns: ["project_id", "publisher_id"]
            referencedRelation: "story_projects"
            referencedColumns: ["id", "publisher_id"]
          },
        ]
      }
      story_scenes: {
        Row: {
          created_at: string
          description: string | null
          episode_id: string
          id: string
          narration_audio_url: string | null
          narration_status: string
          narration_storage_path: string | null
          publisher_id: string
          scene_number: number
          script_text: string | null
          stale: boolean
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          episode_id: string
          id?: string
          narration_audio_url?: string | null
          narration_status?: string
          narration_storage_path?: string | null
          publisher_id: string
          scene_number: number
          script_text?: string | null
          stale?: boolean
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          episode_id?: string
          id?: string
          narration_audio_url?: string | null
          narration_status?: string
          narration_storage_path?: string | null
          publisher_id?: string
          scene_number?: number
          script_text?: string | null
          stale?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_scenes_episode_id_publisher_id_fkey"
            columns: ["episode_id", "publisher_id"]
            referencedRelation: "story_episodes"
            referencedColumns: ["id", "publisher_id"]
          },
        ]
      }
      story_shot_references: {
        Row: {
          position: number
          reference_asset_id: string
          shot_id: string
        }
        Insert: {
          position: number
          reference_asset_id: string
          shot_id: string
        }
        Update: {
          position?: number
          reference_asset_id?: string
          shot_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_shot_references_reference_asset_id_fkey"
            columns: ["reference_asset_id"]
            referencedRelation: "story_reference_assets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "story_shot_references_shot_id_fkey"
            columns: ["shot_id"]
            referencedRelation: "story_shots"
            referencedColumns: ["id"]
          },
        ]
      }
      story_shots: {
        Row: {
          camera_move: string | null
          continuity_anchor: boolean
          copyright_refined: boolean
          created_at: string
          duration_sec: number
          end_image_prompt: string | null
          end_keyframe_status: string
          end_keyframe_storage_path: string | null
          end_keyframe_url: string | null
          episode_id: string
          error_message: string | null
          id: string
          image_prompt: string | null
          keyframe_status: string
          keyframe_storage_path: string | null
          keyframe_url: string | null
          motion_board_path: string | null
          motion_board_status: string
          motion_board_url: string | null
          publisher_id: string
          render_model: string | null
          scene_id: string
          shot_number: number
          stale: boolean
          transition: string
          updated_at: string
          video_generation_id: string | null
          video_prompt: string | null
          video_status: string
          video_storage_path: string | null
          video_url: string | null
          vin_role: string | null
        }
        Insert: {
          camera_move?: string | null
          continuity_anchor?: boolean
          copyright_refined?: boolean
          created_at?: string
          duration_sec?: number
          end_image_prompt?: string | null
          end_keyframe_status?: string
          end_keyframe_storage_path?: string | null
          end_keyframe_url?: string | null
          episode_id: string
          error_message?: string | null
          id?: string
          image_prompt?: string | null
          keyframe_status?: string
          keyframe_storage_path?: string | null
          keyframe_url?: string | null
          motion_board_path?: string | null
          motion_board_status?: string
          motion_board_url?: string | null
          publisher_id: string
          render_model?: string | null
          scene_id: string
          shot_number: number
          stale?: boolean
          transition?: string
          updated_at?: string
          video_generation_id?: string | null
          video_prompt?: string | null
          video_status?: string
          video_storage_path?: string | null
          video_url?: string | null
          vin_role?: string | null
        }
        Update: {
          camera_move?: string | null
          continuity_anchor?: boolean
          copyright_refined?: boolean
          created_at?: string
          duration_sec?: number
          end_image_prompt?: string | null
          end_keyframe_status?: string
          end_keyframe_storage_path?: string | null
          end_keyframe_url?: string | null
          episode_id?: string
          error_message?: string | null
          id?: string
          image_prompt?: string | null
          keyframe_status?: string
          keyframe_storage_path?: string | null
          keyframe_url?: string | null
          motion_board_path?: string | null
          motion_board_status?: string
          motion_board_url?: string | null
          publisher_id?: string
          render_model?: string | null
          scene_id?: string
          shot_number?: number
          stale?: boolean
          transition?: string
          updated_at?: string
          video_generation_id?: string | null
          video_prompt?: string | null
          video_status?: string
          video_storage_path?: string | null
          video_url?: string | null
          vin_role?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "story_shots_episode_id_publisher_id_fkey"
            columns: ["episode_id", "publisher_id"]
            referencedRelation: "story_episodes"
            referencedColumns: ["id", "publisher_id"]
          },
          {
            foreignKeyName: "story_shots_scene_id_episode_id_fkey"
            columns: ["scene_id", "episode_id"]
            referencedRelation: "story_scenes"
            referencedColumns: ["id", "episode_id"]
          },
          {
            foreignKeyName: "story_shots_video_generation_id_fkey"
            columns: ["video_generation_id"]
            referencedRelation: "ai_video_generations"
            referencedColumns: ["id"]
          },
        ]
      }
      studio_assets: {
        Row: {
          bytes: number | null
          created_at: string
          created_by: string
          duration_seconds: number | null
          generation_id: string | null
          height: number | null
          id: string
          kind: string
          link_meta: Json | null
          mime_type: string
          provider_url: string | null
          source: string
          storage_path: string
          thumbnail_path: string | null
          width: number | null
        }
        Insert: {
          bytes?: number | null
          created_at?: string
          created_by: string
          duration_seconds?: number | null
          generation_id?: string | null
          height?: number | null
          id?: string
          kind: string
          link_meta?: Json | null
          mime_type: string
          provider_url?: string | null
          source: string
          storage_path: string
          thumbnail_path?: string | null
          width?: number | null
        }
        Update: {
          bytes?: number | null
          created_at?: string
          created_by?: string
          duration_seconds?: number | null
          generation_id?: string | null
          height?: number | null
          id?: string
          kind?: string
          link_meta?: Json | null
          mime_type?: string
          provider_url?: string | null
          source?: string
          storage_path?: string
          thumbnail_path?: string | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "studio_assets_generation_id_fkey"
            columns: ["generation_id"]
            referencedRelation: "studio_generations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "studio_assets_created_by_fkey"
            columns: ["created_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      studio_generations: {
        Row: {
          adopted_at: string | null
          cancel_url: string | null
          client_request_id: string | null
          completed_at: string | null
          completed_via: string | null
          cost_actual_usd: number | null
          cost_estimate_usd: number
          created_at: string
          created_by: string
          endpoint: string
          error_message: string | null
          higgsfield_request_id: string | null
          id: string
          inputs: Json
          kind: string
          model_id: string
          options: Json
          prompt: string
          prompt_original: string | null
          status: string
          status_url: string | null
          submitted_at: string | null
          updated_at: string
          viewed_at: string | null
          webhook_secret: string
        }
        Insert: {
          adopted_at?: string | null
          cancel_url?: string | null
          client_request_id?: string | null
          completed_at?: string | null
          completed_via?: string | null
          cost_actual_usd?: number | null
          cost_estimate_usd?: number
          created_at?: string
          created_by: string
          endpoint: string
          error_message?: string | null
          higgsfield_request_id?: string | null
          id?: string
          inputs?: Json
          kind: string
          model_id: string
          options?: Json
          prompt: string
          prompt_original?: string | null
          status?: string
          status_url?: string | null
          submitted_at?: string | null
          updated_at?: string
          viewed_at?: string | null
          webhook_secret?: string
        }
        Update: {
          adopted_at?: string | null
          cancel_url?: string | null
          client_request_id?: string | null
          completed_at?: string | null
          completed_via?: string | null
          cost_actual_usd?: number | null
          cost_estimate_usd?: number
          created_at?: string
          created_by?: string
          endpoint?: string
          error_message?: string | null
          higgsfield_request_id?: string | null
          id?: string
          inputs?: Json
          kind?: string
          model_id?: string
          options?: Json
          prompt?: string
          prompt_original?: string | null
          status?: string
          status_url?: string | null
          submitted_at?: string | null
          updated_at?: string
          viewed_at?: string | null
          webhook_secret?: string
        }
        Relationships: [
          {
            foreignKeyName: "studio_generations_created_by_fkey"
            columns: ["created_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      studio_settings: {
        Row: {
          daily_cap_usd: number
          drain_lease_token: string | null
          drain_lease_until: string | null
          higgsfield_balance_confirmed_at: string | null
          higgsfield_balance_usd: number | null
          id: number
          max_concurrent: number
          per_person_max_active: number
          submit_paused_until: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          daily_cap_usd?: number
          drain_lease_token?: string | null
          drain_lease_until?: string | null
          higgsfield_balance_confirmed_at?: string | null
          higgsfield_balance_usd?: number | null
          id?: number
          max_concurrent?: number
          per_person_max_active?: number
          submit_paused_until?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          daily_cap_usd?: number
          drain_lease_token?: string | null
          drain_lease_until?: string | null
          higgsfield_balance_confirmed_at?: string | null
          higgsfield_balance_usd?: number | null
          id?: number
          max_concurrent?: number
          per_person_max_active?: number
          submit_paused_until?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "studio_settings_updated_by_fkey"
            columns: ["updated_by"]
            referencedRelation: "publishers"
            referencedColumns: ["id"]
          },
        ]
      }
      tts_voices: {
        Row: {
          description: string | null
          gender: string
          id: string
          is_active: boolean | null
          name: string
          sample_url: string | null
        }
        Insert: {
          description?: string | null
          gender: string
          id?: string
          is_active?: boolean | null
          name: string
          sample_url?: string | null
        }
        Update: {
          description?: string | null
          gender?: string
          id?: string
          is_active?: boolean | null
          name?: string
          sample_url?: string | null
        }
        Relationships: []
      }
      ugc_reels: {
        Row: {
          aspect_ratio: string
          avatar_generation_id: string | null
          broll_generation_ids: string[]
          completed_at: string | null
          created_at: string
          error_message: string | null
          id: string
          music_track_id: string | null
          product_image_url: string | null
          publisher_id: string
          reel_format: string
          reel_spec: Json | null
          script: string
          source_url: string | null
          status: string
          updated_at: string
          voice_audio_path: string | null
          warnings: Json
        }
        Insert: {
          aspect_ratio?: string
          avatar_generation_id?: string | null
          broll_generation_ids?: string[]
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          music_track_id?: string | null
          product_image_url?: string | null
          publisher_id: string
          reel_format: string
          reel_spec?: Json | null
          script: string
          source_url?: string | null
          status?: string
          updated_at?: string
          voice_audio_path?: string | null
          warnings?: Json
        }
        Update: {
          aspect_ratio?: string
          avatar_generation_id?: string | null
          broll_generation_ids?: string[]
          completed_at?: string | null
          created_at?: string
          error_message?: string | null
          id?: string
          music_track_id?: string | null
          product_image_url?: string | null
          publisher_id?: string
          reel_format?: string
          reel_spec?: Json | null
          script?: string
          source_url?: string | null
          status?: string
          updated_at?: string
          voice_audio_path?: string | null
          warnings?: Json
        }
        Relationships: [
          {
            foreignKeyName: "ugc_reels_avatar_generation_id_fkey"
            columns: ["avatar_generation_id"]
            referencedRelation: "ai_avatar_generations"
            referencedColumns: ["id"]
          },
        ]
      }
      user_preferences: {
        Row: {
          automation_rule: string | null
          content_alerts: boolean | null
          created_at: string | null
          email_notifications: boolean | null
          id: string
          publisher_id: string
          updated_at: string | null
          weekly_digest: boolean | null
        }
        Insert: {
          automation_rule?: string | null
          content_alerts?: boolean | null
          created_at?: string | null
          email_notifications?: boolean | null
          id?: string
          publisher_id: string
          updated_at?: string | null
          weekly_digest?: boolean | null
        }
        Update: {
          automation_rule?: string | null
          content_alerts?: boolean | null
          created_at?: string | null
          email_notifications?: boolean | null
          id?: string
          publisher_id?: string
          updated_at?: string | null
          weekly_digest?: boolean | null
        }
        Relationships: []
      }
      user_templates: {
        Row: {
          client_workspace_id: string | null
          created_at: string | null
          figma_template_id: string
          id: string
          name: string | null
          preview_url: string | null
          publisher_id: string
          storage_bucket: string | null
        }
        Insert: {
          client_workspace_id?: string | null
          created_at?: string | null
          figma_template_id: string
          id?: string
          name?: string | null
          preview_url?: string | null
          publisher_id: string
          storage_bucket?: string | null
        }
        Update: {
          client_workspace_id?: string | null
          created_at?: string | null
          figma_template_id?: string
          id?: string
          name?: string | null
          preview_url?: string | null
          publisher_id?: string
          storage_bucket?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "user_templates_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      vid_skill_brand_pack_audit: {
        Row: {
          action: string
          actor: string
          brand_id: string
          brand_version: string | null
          id: number
          meta: Json | null
          meta_hash: string | null
          ts: string
        }
        Insert: {
          action: string
          actor: string
          brand_id: string
          brand_version?: string | null
          id?: number
          meta?: Json | null
          meta_hash?: string | null
          ts?: string
        }
        Update: {
          action?: string
          actor?: string
          brand_id?: string
          brand_version?: string | null
          id?: number
          meta?: Json | null
          meta_hash?: string | null
          ts?: string
        }
        Relationships: []
      }
      video_ae_snapshots: {
        Row: {
          created_at: string | null
          diff_summary: string | null
          editor_name: string
          id: string
          layer_count: number | null
          layers_data: Json
          session_id: string | null
          snapshot_type: string
          template_name: string | null
          video_slug: string
        }
        Insert: {
          created_at?: string | null
          diff_summary?: string | null
          editor_name: string
          id?: string
          layer_count?: number | null
          layers_data: Json
          session_id?: string | null
          snapshot_type: string
          template_name?: string | null
          video_slug: string
        }
        Update: {
          created_at?: string | null
          diff_summary?: string | null
          editor_name?: string
          id?: string
          layer_count?: number | null
          layers_data?: Json
          session_id?: string | null
          snapshot_type?: string
          template_name?: string | null
          video_slug?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_ae_snapshots_session_id_fkey"
            columns: ["session_id"]
            referencedRelation: "video_session_feedback"
            referencedColumns: ["id"]
          },
        ]
      }
      video_checkpoint_decisions: {
        Row: {
          created_at: string | null
          decision: string
          edit_description: string | null
          edited_value: string | null
          editor_name: string
          id: string
          proposed_value: string | null
          session_id: string | null
          step_name: string
        }
        Insert: {
          created_at?: string | null
          decision: string
          edit_description?: string | null
          edited_value?: string | null
          editor_name: string
          id?: string
          proposed_value?: string | null
          session_id?: string | null
          step_name: string
        }
        Update: {
          created_at?: string | null
          decision?: string
          edit_description?: string | null
          edited_value?: string | null
          editor_name?: string
          id?: string
          proposed_value?: string | null
          session_id?: string | null
          step_name?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_checkpoint_decisions_session_id_fkey"
            columns: ["session_id"]
            referencedRelation: "video_session_feedback"
            referencedColumns: ["id"]
          },
        ]
      }
      video_engagement: {
        Row: {
          composite_score: number | null
          created_at: string | null
          dead_spots: number | null
          duration_seconds: number | null
          error_message: string | null
          id: string
          peak_score: number | null
          scored_at: string | null
          status: string | null
          updated_at: string | null
          video_path: string
        }
        Insert: {
          composite_score?: number | null
          created_at?: string | null
          dead_spots?: number | null
          duration_seconds?: number | null
          error_message?: string | null
          id?: string
          peak_score?: number | null
          scored_at?: string | null
          status?: string | null
          updated_at?: string | null
          video_path: string
        }
        Update: {
          composite_score?: number | null
          created_at?: string | null
          dead_spots?: number | null
          duration_seconds?: number | null
          error_message?: string | null
          id?: string
          peak_score?: number | null
          scored_at?: string | null
          status?: string | null
          updated_at?: string | null
          video_path?: string
        }
        Relationships: []
      }
      video_overlay_templates: {
        Row: {
          aep_bucket_path: string
          category: string
          content_hash: string | null
          created_at: string
          description: string | null
          dimensions: Json
          duration: number | null
          fields: Json | null
          file_size_bytes: number | null
          fonts_required: string[] | null
          fps: number | null
          id: string
          name: string
          preview_url: string | null
          preview_video_url: string | null
          schema_version: number | null
          source: string | null
          status: string
          tags: string[] | null
          thumbnail_url: string | null
          updated_at: string
        }
        Insert: {
          aep_bucket_path: string
          category?: string
          content_hash?: string | null
          created_at?: string
          description?: string | null
          dimensions?: Json
          duration?: number | null
          fields?: Json | null
          file_size_bytes?: number | null
          fonts_required?: string[] | null
          fps?: number | null
          id: string
          name: string
          preview_url?: string | null
          preview_video_url?: string | null
          schema_version?: number | null
          source?: string | null
          status?: string
          tags?: string[] | null
          thumbnail_url?: string | null
          updated_at?: string
        }
        Update: {
          aep_bucket_path?: string
          category?: string
          content_hash?: string | null
          created_at?: string
          description?: string | null
          dimensions?: Json
          duration?: number | null
          fields?: Json | null
          file_size_bytes?: number | null
          fonts_required?: string[] | null
          fps?: number | null
          id?: string
          name?: string
          preview_url?: string | null
          preview_video_url?: string | null
          schema_version?: number | null
          source?: string | null
          status?: string
          tags?: string[] | null
          thumbnail_url?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      video_post_pipeline_edits: {
        Row: {
          clips_added: string[] | null
          clips_removed: string[] | null
          clips_reordered: boolean | null
          created_at: string | null
          current_clip_count: number | null
          current_duration_seconds: number | null
          edit_summary: string | null
          editor_name: string
          id: string
          original_clip_count: number | null
          original_duration_seconds: number | null
          session_id: string | null
          track_changes: Json | null
        }
        Insert: {
          clips_added?: string[] | null
          clips_removed?: string[] | null
          clips_reordered?: boolean | null
          created_at?: string | null
          current_clip_count?: number | null
          current_duration_seconds?: number | null
          edit_summary?: string | null
          editor_name: string
          id?: string
          original_clip_count?: number | null
          original_duration_seconds?: number | null
          session_id?: string | null
          track_changes?: Json | null
        }
        Update: {
          clips_added?: string[] | null
          clips_removed?: string[] | null
          clips_reordered?: boolean | null
          created_at?: string | null
          current_clip_count?: number | null
          current_duration_seconds?: number | null
          edit_summary?: string | null
          editor_name?: string
          id?: string
          original_clip_count?: number | null
          original_duration_seconds?: number | null
          session_id?: string | null
          track_changes?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "video_post_pipeline_edits_session_id_fkey"
            columns: ["session_id"]
            referencedRelation: "video_session_feedback"
            referencedColumns: ["id"]
          },
        ]
      }
      video_session_feedback: {
        Row: {
          article_url: string | null
          completed: boolean | null
          created_at: string | null
          duration_minutes: number | null
          ease_of_use: number | null
          editor_name: string
          errors_encountered: string[] | null
          format_preset: string | null
          heygen_cost_estimate: number | null
          id: string
          mode_used: string | null
          output_quality: number | null
          presenter_name: string | null
          session_date: string | null
          steps_completed: string[] | null
          template_used: string | null
          video_slug: string | null
          video_topic: string | null
          what_broke: string | null
          what_they_wanted: string | null
        }
        Insert: {
          article_url?: string | null
          completed?: boolean | null
          created_at?: string | null
          duration_minutes?: number | null
          ease_of_use?: number | null
          editor_name: string
          errors_encountered?: string[] | null
          format_preset?: string | null
          heygen_cost_estimate?: number | null
          id?: string
          mode_used?: string | null
          output_quality?: number | null
          presenter_name?: string | null
          session_date?: string | null
          steps_completed?: string[] | null
          template_used?: string | null
          video_slug?: string | null
          video_topic?: string | null
          what_broke?: string | null
          what_they_wanted?: string | null
        }
        Update: {
          article_url?: string | null
          completed?: boolean | null
          created_at?: string | null
          duration_minutes?: number | null
          ease_of_use?: number | null
          editor_name?: string
          errors_encountered?: string[] | null
          format_preset?: string | null
          heygen_cost_estimate?: number | null
          id?: string
          mode_used?: string | null
          output_quality?: number | null
          presenter_name?: string | null
          session_date?: string | null
          steps_completed?: string[] | null
          template_used?: string | null
          video_slug?: string | null
          video_topic?: string | null
          what_broke?: string | null
          what_they_wanted?: string | null
        }
        Relationships: []
      }
      video_templates: {
        Row: {
          command: string
          created_at: string | null
          default_flags: Json | null
          description: string | null
          id: string
          name: string
          preview_image_url: string | null
          preview_video_url: string | null
          slug: string
          sort_order: number | null
          status: string | null
          supports_presenter: boolean | null
          supports_voice: boolean | null
        }
        Insert: {
          command: string
          created_at?: string | null
          default_flags?: Json | null
          description?: string | null
          id?: string
          name: string
          preview_image_url?: string | null
          preview_video_url?: string | null
          slug: string
          sort_order?: number | null
          status?: string | null
          supports_presenter?: boolean | null
          supports_voice?: boolean | null
        }
        Update: {
          command?: string
          created_at?: string | null
          default_flags?: Json | null
          description?: string | null
          id?: string
          name?: string
          preview_image_url?: string | null
          preview_video_url?: string | null
          slug?: string
          sort_order?: number | null
          status?: string | null
          supports_presenter?: boolean | null
          supports_voice?: boolean | null
        }
        Relationships: []
      }
      video_types: {
        Row: {
          created_at: string | null
          description: string | null
          expander_rules: string
          icon: string | null
          id: string
          is_active: boolean | null
          name: string
          scene_config: Json | null
          slug: string
          sort_order: number | null
          storyboard_rules: string
          updated_at: string | null
          worker_mode: string
        }
        Insert: {
          created_at?: string | null
          description?: string | null
          expander_rules: string
          icon?: string | null
          id?: string
          is_active?: boolean | null
          name: string
          scene_config?: Json | null
          slug: string
          sort_order?: number | null
          storyboard_rules: string
          updated_at?: string | null
          worker_mode: string
        }
        Update: {
          created_at?: string | null
          description?: string | null
          expander_rules?: string
          icon?: string | null
          id?: string
          is_active?: boolean | null
          name?: string
          scene_config?: Json | null
          slug?: string
          sort_order?: number | null
          storyboard_rules?: string
          updated_at?: string | null
          worker_mode?: string
        }
        Relationships: []
      }
      video_voices: {
        Row: {
          created_at: string | null
          created_by: string | null
          elevenlabs_model: string | null
          elevenlabs_voice_id: string
          id: string
          is_default: boolean | null
          name: string
          sample_url: string | null
          slug: string
          status: string | null
          updated_at: string | null
          verified: boolean | null
        }
        Insert: {
          created_at?: string | null
          created_by?: string | null
          elevenlabs_model?: string | null
          elevenlabs_voice_id: string
          id?: string
          is_default?: boolean | null
          name: string
          sample_url?: string | null
          slug: string
          status?: string | null
          updated_at?: string | null
          verified?: boolean | null
        }
        Update: {
          created_at?: string | null
          created_by?: string | null
          elevenlabs_model?: string | null
          elevenlabs_voice_id?: string
          id?: string
          is_default?: boolean | null
          name?: string
          sample_url?: string | null
          slug?: string
          status?: string | null
          updated_at?: string | null
          verified?: boolean | null
        }
        Relationships: []
      }
      videos: {
        Row: {
          aspect_ratio: string | null
          avatar: string | null
          created_at: string
          heygen_video_id: string | null
          id: string
          language: string | null
          news_id: string | null
          platform: string | null
          script_text: string | null
          status: string | null
          thumbnail_url: string | null
          title: string | null
          user_id: string | null
          video_url: string
          voice_id: string | null
        }
        Insert: {
          aspect_ratio?: string | null
          avatar?: string | null
          created_at?: string
          heygen_video_id?: string | null
          id: string
          language?: string | null
          news_id?: string | null
          platform?: string | null
          script_text?: string | null
          status?: string | null
          thumbnail_url?: string | null
          title?: string | null
          user_id?: string | null
          video_url: string
          voice_id?: string | null
        }
        Update: {
          aspect_ratio?: string | null
          avatar?: string | null
          created_at?: string
          heygen_video_id?: string | null
          id?: string
          language?: string | null
          news_id?: string | null
          platform?: string | null
          script_text?: string | null
          status?: string | null
          thumbnail_url?: string | null
          title?: string | null
          user_id?: string | null
          video_url?: string
          voice_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "videos_news_id_fkey"
            columns: ["news_id"]
            referencedRelation: "news"
            referencedColumns: ["news_id"]
          },
        ]
      }
      voice_clone_billing: {
        Row: {
          amount: number
          charged_at: string | null
          clone_id: string
          created_at: string
          id: string
          preferred_name: string
          provider_outcome: string | null
          publisher_id: string | null
          reconciliation_attempts: number
          reconciliation_claim_token: string | null
          reconciliation_claimed_at: string | null
          reconciliation_delivery_state: string
          resolution_attempts: number
          resolution_claim_token: string | null
          resolution_claimed_at: string | null
          recovery_claim_token: string | null
          recovery_claimed_at: string | null
          refund_transaction_id: string | null
          refunded_at: string | null
          release_transaction_id: string | null
          released_at: string | null
          reservation_transaction_id: string | null
          status: string
          updated_at: string
        }
        Insert: {
          amount?: number
          charged_at?: string | null
          clone_id: string
          created_at?: string
          id?: string
          preferred_name: string
          provider_outcome?: string | null
          publisher_id: string | null
          reconciliation_attempts?: number
          reconciliation_claim_token?: string | null
          reconciliation_claimed_at?: string | null
          reconciliation_delivery_state?: string
          resolution_attempts?: number
          resolution_claim_token?: string | null
          resolution_claimed_at?: string | null
          recovery_claim_token?: string | null
          recovery_claimed_at?: string | null
          refund_transaction_id?: string | null
          refunded_at?: string | null
          release_transaction_id?: string | null
          released_at?: string | null
          reservation_transaction_id?: string | null
          status: string
          updated_at?: string
        }
        Update: {
          amount?: number
          charged_at?: string | null
          clone_id?: string
          created_at?: string
          id?: string
          preferred_name?: string
          provider_outcome?: string | null
          publisher_id?: string | null
          reconciliation_attempts?: number
          reconciliation_claim_token?: string | null
          reconciliation_claimed_at?: string | null
          reconciliation_delivery_state?: string
          resolution_attempts?: number
          resolution_claim_token?: string | null
          resolution_claimed_at?: string | null
          recovery_claim_token?: string | null
          recovery_claimed_at?: string | null
          refund_transaction_id?: string | null
          refunded_at?: string | null
          release_transaction_id?: string | null
          released_at?: string | null
          reservation_transaction_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_clone_billing_refund_transaction_id_fkey"
            columns: ["refund_transaction_id"]
            referencedRelation: "credit_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voice_clone_billing_release_transaction_id_fkey"
            columns: ["release_transaction_id"]
            referencedRelation: "credit_transactions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "voice_clone_billing_reservation_transaction_id_fkey"
            columns: ["reservation_transaction_id"]
            referencedRelation: "credit_transactions"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_clone_billing_events: {
        Row: {
          billing_id: string
          created_at: string
          details: Json
          event_type: string
          id: string
        }
        Insert: {
          billing_id: string
          created_at?: string
          details?: Json
          event_type: string
          id?: string
        }
        Update: {
          billing_id?: string
          created_at?: string
          details?: Json
          event_type?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "voice_clone_billing_events_billing_id_fkey"
            columns: ["billing_id"]
            referencedRelation: "voice_clone_billing"
            referencedColumns: ["id"]
          },
        ]
      }
      voice_samples: {
        Row: {
          description: string
          gender: string
          generated_at: string
          id: string
          instructions_prompt: string
          model: string
          provider: string
          public_url: string
          sample_text: string
          slug: string
          storage_bucket: string
          storage_path: string
          updated_at: string
          voice_id: string
          voice_label: string
        }
        Insert: {
          description: string
          gender: string
          generated_at?: string
          id?: string
          instructions_prompt: string
          model: string
          provider?: string
          public_url: string
          sample_text: string
          slug: string
          storage_bucket?: string
          storage_path: string
          updated_at?: string
          voice_id: string
          voice_label: string
        }
        Update: {
          description?: string
          gender?: string
          generated_at?: string
          id?: string
          instructions_prompt?: string
          model?: string
          provider?: string
          public_url?: string
          sample_text?: string
          slug?: string
          storage_bucket?: string
          storage_path?: string
          updated_at?: string
          voice_id?: string
          voice_label?: string
        }
        Relationships: []
      }
      workspace_content_stats: {
        Row: {
          approved_count: number | null
          draft_count: number | null
          pending_review_count: number | null
          published_count: number | null
          updated_at: string | null
          workspace_id: string
        }
        Insert: {
          approved_count?: number | null
          draft_count?: number | null
          pending_review_count?: number | null
          published_count?: number | null
          updated_at?: string | null
          workspace_id: string
        }
        Update: {
          approved_count?: number | null
          draft_count?: number | null
          pending_review_count?: number | null
          published_count?: number | null
          updated_at?: string | null
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_content_stats_workspace_id_fkey"
            columns: ["workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_cost_ledger: {
        Row: {
          actor_user_id: string | null
          basis: string | null
          client_workspace_id: string | null
          cost_usd: number
          created_at: string
          external_id: string | null
          id: string
          operation: string
          plan_item_id: string | null
          provider: string
          run_id: string | null
          task_id: string | null
          units: Json | null
        }
        Insert: {
          actor_user_id?: string | null
          basis?: string | null
          client_workspace_id?: string | null
          cost_usd: number
          created_at?: string
          external_id?: string | null
          id?: string
          operation: string
          plan_item_id?: string | null
          provider: string
          run_id?: string | null
          task_id?: string | null
          units?: Json | null
        }
        Update: {
          actor_user_id?: string | null
          basis?: string | null
          client_workspace_id?: string | null
          cost_usd?: number
          created_at?: string
          external_id?: string | null
          id?: string
          operation?: string
          plan_item_id?: string | null
          provider?: string
          run_id?: string | null
          task_id?: string | null
          units?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "workspace_cost_ledger_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_feed_sources: {
        Row: {
          client_workspace_id: string
          created_at: string
          created_by: string | null
          credibility: number
          enabled: boolean
          feed_url: string
          homepage_url: string | null
          id: string
          jurisdiction: string
          last_fetch_error: string | null
          last_fetch_status: string | null
          last_fetched_at: string | null
          name: string
          source_slug: string
          tier: string
          updated_at: string
        }
        Insert: {
          client_workspace_id: string
          created_at?: string
          created_by?: string | null
          credibility?: number
          enabled?: boolean
          feed_url: string
          homepage_url?: string | null
          id?: string
          jurisdiction?: string
          last_fetch_error?: string | null
          last_fetch_status?: string | null
          last_fetched_at?: string | null
          name: string
          source_slug: string
          tier?: string
          updated_at?: string
        }
        Update: {
          client_workspace_id?: string
          created_at?: string
          created_by?: string | null
          credibility?: number
          enabled?: boolean
          feed_url?: string
          homepage_url?: string | null
          id?: string
          jurisdiction?: string
          last_fetch_error?: string | null
          last_fetch_status?: string | null
          last_fetched_at?: string | null
          name?: string
          source_slug?: string
          tier?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_feed_sources_client_workspace_id_fkey"
            columns: ["client_workspace_id"]
            referencedRelation: "client_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      credits_with_user: {
        Row: {
          balance: number | null
          created_at: string | null
          email: string | null
          id: string | null
          name: string | null
          publisher_id: string | null
          updated_at: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      portfolio_pieces_reorder: {
        Args: { p_ids: string[] }
        Returns: number
      }
      portfolio_pieces_set_star: {
        Args: { p_id: string | null }
        Returns: undefined
      }
      rate_limit_hit: {
        Args: { p_key: string; p_window_seconds: number; p_max: number }
        Returns: Json
      }
      create_audio_scene_generation: {
        Args: {
          p_generation_id: string
          p_publisher_id: string
          p_media_request_id: string
          p_source_mode: string
          p_prompt: string
          p_prompt_parts: Json
          p_requested_duration_sec: number
          p_reference_manifest: Json
          p_output_config: Json
          p_model: string
          p_provider_request_id: string
          p_credits: number
        }
        Returns: Database["public"]["Tables"]["audio_scene_generations"]["Row"]
      }
      bind_audio_scene_workflow_run: {
        Args: {
          p_generation_id: string
          p_workflow_run_id: string
        }
        Returns: boolean
      }
      claim_audio_scene_generation: {
        Args: {
          p_generation_id: string
          p_workflow_run_id: string
        }
        Returns: boolean
      }
      complete_audio_scene_generation: {
        Args: {
          p_generation_id: string
          p_workflow_run_id: string
          p_output_path: string
          p_output_mime_type: string
          p_output_byte_size: number
          p_output_duration_sec: number
          p_original_duration_sec: number | null
        }
        Returns: boolean
      }
      fail_audio_scene_generation: {
        Args: {
          p_generation_id: string
          p_workflow_run_id: string | null
          p_error_code: string
        }
        Returns: boolean
      }
      mark_audio_scene_indeterminate: {
        Args: {
          p_generation_id: string
          p_workflow_run_id: string
        }
        Returns: boolean
      }
      refund_audio_scene_credits: {
        Args: {
          p_generation_id: string
          p_publisher_id: string
        }
        Returns: boolean
      }
      resolve_indeterminate_audio_scene: {
        Args: {
          p_generation_id: string
          p_provider_request_id: string
          p_resolution: string
          p_evidence_reference: string
          p_operator_id: string
        }
        Returns: boolean
      }
      claim_stale_audio_scene_indeterminate_alerts: {
        Args: { p_stale_before: string; p_limit?: number }
        Returns: { id: string; provider_request_id: string; updated_at: string }[]
      }
      create_music_generation: {
        Args: { p_generation_id: string; p_publisher_id: string; p_track_type: string;
          p_length: string; p_brief: string; p_lyric_mode: string | null; p_provided_lyrics: string | null }
        Returns: MusicGenerationRow
      }
      bind_music_workflow_run: { Args: { p_generation_id: string; p_workflow_run_id: string }; Returns: boolean }
      claim_music_generation: { Args: { p_generation_id: string; p_workflow_run_id: string }; Returns: boolean }
      record_music_interaction: { Args: { p_generation_id: string; p_workflow_run_id: string; p_interaction_id: string }; Returns: boolean }
      complete_music_generation: { Args: { p_generation_id: string; p_workflow_run_id: string;
        p_output_path: string; p_output_byte_size: number; p_output_duration_sec: number;
        p_generated_lyrics: string | null }; Returns: boolean }
      fail_music_generation: { Args: { p_generation_id: string; p_workflow_run_id: string | null;
        p_error_code: string }; Returns: boolean }
      mark_music_indeterminate: { Args: { p_generation_id: string; p_workflow_run_id: string;
        p_interaction_id?: string | null }; Returns: boolean }
      refund_music_credits: { Args: { p_generation_id: string; p_publisher_id: string }; Returns: boolean }
      resolve_indeterminate_music: { Args: { p_generation_id: string; p_resolution: string;
        p_evidence_reference: string; p_operator_id: string; p_output_path?: string | null;
        p_output_byte_size?: number | null; p_output_duration_sec?: number | null;
        p_generated_lyrics?: string | null }; Returns: boolean }
      claim_stale_music_indeterminate_alerts: { Args: { p_stale_before: string; p_limit?: number };
        Returns: { id: string; interaction_id: string | null; updated_at: string }[] }
      acquire_agent_compute_slot: {
        Args: {
          p_claim_owner: string
          p_lease_seconds?: number
          p_task_id: string
        }
        Returns: boolean
      }
      claim_research_call: {
        Args: {
          p_task_id: string
          p_tool_call_id: string
          p_effect_id: string | null
          p_max_calls: number
          p_window_seconds: number
        }
        Returns: {
          allowed: boolean
          prior_calls: number
          retry_after_sec: number
        }[]
      }
      claim_seedance_face_slot: {
        Args: {
          p_publisher_id: string
          p_quantity: number
          p_byteplus_cap: number
          p_higgsfield_cap: number
        }
        Returns: {
          vendor: string
          claim_id: string | null
        }[]
      }
      release_seedance_face_claim: {
        Args: { p_claim_id: string }
        Returns: undefined
      }
      add_credits: {
        Args: {
          p_amount: number
          p_description: string
          p_publisher_id: string
          p_stripe_payment_id: string
        }
        Returns: number
      }
      append_compliance_audit_and_transition: {
        Args: {
          p_action: string
          p_actor_id: string
          p_approval?: Json
          p_client_workspace_id: string
          p_compliance_piece_id: string
          p_content: Json
          p_content_canonical: string
          p_decision: string
          p_expected_version: number
          p_genesis_prev_hash: string
          p_hmac_key_version: number
          p_hmac_schema_version: number
          p_new_status: string
          p_payload_hmac: string
          p_rendered_output_hash: string
          p_ruleset_snapshot_id: string
        }
        Returns: Json
      }
      begin_agent_effect_operation_submission: {
        Args: {
          p_claim_token: string
          p_effect_id: string
          p_operation_key: string
          p_parent_claim_token: string
        }
        Returns: Json
      }
      begin_agent_effect_submission: {
        Args: {
          p_claim_owner: string
          p_claim_token: string
          p_effect_id: string
        }
        Returns: Json
      }
      begin_agent_wait: {
        Args: {
          p_current_stage: string
          p_expected_status: string
          p_status_reason: string
          p_task_id: string
        }
        Returns: number
      }
      bind_agent_workflow_run: {
        Args: { p_external_run_id: string; p_task_id: string }
        Returns: boolean
      }
      claim_agent_effect: {
        Args: {
          p_canonical_args_hash: string
          p_claim_owner: string
          p_lease_seconds?: number
          p_private_args?: Json
          p_provider_idempotency_key: string
          p_quoted_credits?: number
          p_task_id: string
          p_tool_call_id: string
          p_tool_name: string
          p_tool_version: number
        }
        Returns: Json
      }
      claim_agent_effect_operation: {
        Args: {
          p_effect_id: string
          p_lease_seconds?: number
          p_operation_key: string
          p_parent_claim_token: string
        }
        Returns: Json
      }
      claim_agent_effect_operation_command: {
        Args: {
          p_canonical_args_hash: string
          p_claim_owner: string
          p_lease_seconds?: number
          p_operation_key: string
          p_operation_plan: string[]
          p_prior_operation_keys?: string[]
          p_private_args?: Json
          p_provider_idempotency_key: string
          p_quoted_credits?: number
          p_task_id: string
          p_tool_call_id: string
          p_tool_name: string
          p_tool_version: number
        }
        Returns: Json
      }
      create_mission_control_preview_turn: {
        Args: {
          p_workspace_id: string
          p_session_id: string
          p_client_slug: string
          p_conversation_id: string | null
          p_actor_user_id: string
          p_client_request_id: string
          p_instruction: string
        }
        Returns: {
          task_id: string
          conversation_id: string
          message_id: string
          created: boolean
          accepted_messages: number
          remaining_messages: number
          resets_at: string
        }[]
      }
      cleanup_mission_control_preview: {
        Args: { p_limit: number }
        Returns: {
          deleted: number
          skippedActive: number
          anomalous: number
          remainingEligible: number
        }[]
      }
      create_agent_turn: {
        Args: {
          p_actor_user_id: string
          p_client_request_id: string
          p_conversation_id: string
          p_instruction: string
          p_workspace_id: string
        }
        Returns: {
          conversation_id: string
          created: boolean
          message_id: string
          task_id: string
        }[]
      }
      decide_agent_approval: {
        Args: {
          p_action_hash: string
          p_approval_id: string
          p_comment?: string
          p_decided_by: string
          p_decision: string
          p_task_id: string
          p_tool_call_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      deduct_credit: {
        Args: {
          p_description?: string
          p_publisher_id: string
          p_run_id?: string
        }
        Returns: number
      }
      ensure_usage_allowance: {
        Args: { p_publisher_id: string }
        Returns: Database['public']['Tables']['usage_allowances']['Row']
      }
      refund_usage_difference: {
        Args: {
          p_amount: number
          p_dedupe_id: string
          p_description?: string
          p_media_request_id?: string | null
          p_publisher_id: string
          p_usage_ref?: string | null
        }
        Returns: number
      }
      usage_give_back: {
        Args: { p_amount: number; p_publisher_id: string; p_ref?: string | null }
        Returns: number
      }
      usage_remaining: {
        Args: { p_publisher_id: string }
        Returns: number
      }
      usage_summary: {
        Args: { p_publisher_id: string }
        Returns: {
          extra_cents: number
          free_usage_block: string | null
          is_staff: boolean
          period_start: string
          plan: string
          resets_at: string
          used_cents: number
          weekly_limit_cents: number
        }[]
      }
      usage_take: {
        Args: { p_amount: number; p_publisher_id: string; p_ref?: string | null }
        Returns: number
      }
      claim_usage_limit_emails: {
        Args: { p_limit?: number; p_min_age?: string; p_publisher_id?: string | null }
        Returns: {
          extra_cents: number
          period_start: string
          publisher_id: string
          resets_at: string
        }[]
      }
      release_usage_limit_email: {
        Args: { p_period_start: string; p_publisher_id: string }
        Returns: boolean
      }
      staff_find_accounts_by_email: {
        Args: { p_query: string; p_limit?: number }
        Returns: {
          publisher_id: string
          email: string
          display_name: string | null
          is_staff: boolean
        }[]
      }
      claim_media_generation_request: {
        Args: {
          p_idempotency_key?: string
          p_kind: string
          p_max_active: number
          p_max_hourly?: number
          p_negative_prompt: string | null
          p_prompt: string
          p_publisher_id: string
          p_settings: Json
          p_slots: number
        }
        Returns: Json
      }
      deduct_credits: {
        Args: {
          p_amount: number
          p_dedupe_id?: string
          p_description?: string
          p_media_request_id?: string
          p_publisher_id: string
          p_related_id?: string
        }
        Returns: number
      }
      adjust_ai_video_credits: {
        Args: {
          p_amount: number
          p_description?: string
          p_publisher_id: string
          p_video_gen_id: string
        }
        Returns: number
      }
      return_seedance_overflow_to_byteplus: {
        Args: {
          p_amount: number
          p_publisher_id: string
          p_video_gen_id: string
        }
        Returns: number
      }
      edit_agent_video_scene: {
        Args: {
          p_assembly_id: string
          p_expected_version: number
          p_image_prompt: string
          p_narration: string
          p_scene_id: string
          p_workspace_id: string
        }
        Returns: Json
      }
      feed_nearest_centroid: {
        Args: {
          match_threshold: number
          p_jurisdiction: string
          p_window_start: string
          query_embedding: string
        }
        Returns: {
          centroid_id: string
          similarity: number
        }[]
      }
      finalize_agent_effect_command: {
        Args: {
          p_effect_id: string
          p_parent_claim_token: string
          p_safe_result: Json
        }
        Returns: Json
      }
      immutable_array_to_text: { Args: { arr: string[] }; Returns: string }
      is_staff: { Args: { uid: string }; Returns: boolean }
      is_workspace_approver: {
        Args: { p_uid: string; p_workspace_id: string }
        Returns: boolean
      }
      mark_agent_task_terminal: {
        Args: {
          p_error_code?: string
          p_error_message?: string
          p_output?: Json
          p_task_id: string
          p_terminal_status: string
        }
        Returns: boolean
      }
      promote_master_to_definitive: {
        Args: { p_lens_id: string; p_user_id: string; p_version_id: string }
        Returns: {
          am_name: string
          definitive_at: string
          definitive_version_id: string
          previous_definitive_version_id: string
          status: string
        }[]
      }
      record_agent_approval_resume_attempt: {
        Args: {
          p_approval_id: string
          p_last_resume_error?: string
          p_succeeded: boolean
        }
        Returns: Json
      }
      record_agent_input_resume_attempt: {
        Args: {
          p_input_id: string
          p_last_resume_error?: string
          p_succeeded: boolean
        }
        Returns: Json
      }
      record_agent_task_input: {
        Args: {
          p_actor_user_id: string
          p_client_request_id: string
          p_content: Json
          p_task_id: string
          p_wait_sequence: number
          p_workspace_id: string
        }
        Returns: Json
      }
      refund_avatar_credits: {
        Args: {
          p_amount: number
          p_avatar_gen_id?: string
          p_description?: string
          p_publisher_id: string
        }
        Returns: number
      }
      refund_clone_credits: {
        Args: {
          p_amount: number
          p_clone_id?: string
          p_description?: string
          p_publisher_id: string
        }
        Returns: number
      }
      reserve_voice_clone_credits: {
        Args: { p_clone_id: string; p_publisher_id: string }
        Returns: {
          balance: number
          billing_id: string
          outcome: string
        }[]
      }
      commit_mission_control_preview_state: {
        Args: {
          p_actor_user_id: string
          p_expected_revision: number
          p_mutation_key: string
          p_next_state: Json
          p_patch: Json
          p_session_id: string
        }
        Returns: {
          revision: number
          patch: Json
          created: boolean
        }[]
      }
      commit_voice_clone_charge: {
        Args: { p_clone_id: string; p_publisher_id: string }
        Returns: { balance: number; outcome: string }[]
      }
      release_voice_clone_reservation: {
        Args: {
          p_cleanup_complete?: boolean
          p_clone_id: string
          p_error_code?: string
          p_error_message?: string
          p_publisher_id: string
        }
        Returns: { balance: number; outcome: string }[]
      }
      mark_voice_clone_provider_unknown: {
        Args: {
          p_clone_id: string
          p_error_code?: string
          p_provider_model?: string
          p_provider_voice_id?: string
          p_publisher_id: string
        }
        Returns: { outcome: string }[]
      }
      claim_voice_clone_reconciliation_alerts: {
        Args: { p_claim_stale_before: string; p_limit?: number }
        Returns: {
          billing_id: string
          claim_token: string
          clone_id: string
          dashscope_voice_id: string | null
          preferred_name: string
          provider_adapter: string
          provider_status: string | null
          publisher_id: string
        }[]
      }
      complete_voice_clone_reconciliation_alert: {
        Args: {
          p_billing_id: string
          p_claim_token: string
          p_delivered: boolean
        }
        Returns: boolean
      }
      claim_voice_clone_reconciliations: {
        Args: { p_claim_stale_before: string; p_limit?: number }
        Returns: {
          billing_id: string
          claim_token: string
          clone_id: string
          dashscope_voice_id: string | null
          preferred_name: string
          provider_adapter: string
          provider_status: string | null
          publisher_id: string
        }[]
      }
      complete_voice_clone_recovery: {
        Args: {
          p_action: string
          p_claim_token: string
          p_cleanup_complete?: boolean
          p_clone_id: string
          p_publisher_id: string
        }
        Returns: { balance: number; outcome: string }[]
      }
      resolve_voice_clone_reconciliation: {
        Args: {
          p_claim_token: string
          p_cleanup_complete?: boolean
          p_clone_id: string
          p_provider_model?: string | null
          p_provider_voice_id?: string | null
          p_publisher_id: string
          p_resolution: string
        }
        Returns: { balance: number; outcome: string }[]
      }
      claim_voice_clone_provider_attempt: {
        Args: { p_clone_id: string; p_publisher_id: string }
        Returns: boolean
      }
      claim_voice_clone_sample_upload: {
        Args: { p_clone_id: string; p_publisher_id: string }
        Returns: boolean
      }
      claim_or_reclaim_voice_clone_sample_upload: {
        Args: { p_clone_id: string; p_publisher_id: string; p_stale_before: string }
        Returns: boolean
      }
      claim_stale_voice_clone_provider_alerts: {
        Args: {
          p_alert_claim_stale_before: string
          p_limit?: number
          p_provider_stale_before: string
        }
        Returns: {
          attempt_marker: string
          attempt_updated_at: string
          id: string
          preferred_name: string
          publisher_id: string
        }[]
      }
      claim_stale_voice_clone_reaps: {
        Args: {
          p_claim_stale_before: string
          p_limit?: number
          p_stale_before: string
        }
        Returns: {
          billing_id: string
          claim_token: string
          claim_marker: string
          credits_charged: number
          credits_refunded: boolean
          dashscope_voice_id: string | null
          debit_confirmed: boolean
          id: string
          preferred_name: string
          publisher_id: string
          provider_adapter: string
          provider_status: string | null
          recovery_action: string
          ref_audio_bucket: string
          ref_audio_path: string | null
        }[]
      }
      refund_credit: {
        Args: {
          p_description?: string
          p_publisher_id: string
          p_run_id?: string
        }
        Returns: number
      }
      refund_credits: {
        Args: {
          p_amount: number
          p_description?: string
          p_media_request_id?: string
          p_publisher_id: string
          p_related_id?: string
          p_usage_ref?: string | null
          p_video_gen_id?: string
        }
        Returns: number
      }
      release_agent_compute_slot: {
        Args: { p_claim_owner: string; p_task_id: string }
        Returns: boolean
      }
      release_api_lease: { Args: { p_scope: string }; Returns: boolean }
      reorder_agent_video_scenes: {
        Args: {
          p_assembly_id: string
          p_expected_version: number
          p_ordered_scene_ids: string[]
          p_workspace_id: string
        }
        Returns: Json
      }
      replace_current_editorial_guideline_version: {
        Args: {
          p_created_by: string
          p_guideline_id: string
          p_is_approved?: boolean
          p_json_payload: Json
          p_version_number?: number
        }
        Returns: {
          approved_at: string | null
          approved_by: string | null
          approved_by_name: string | null
          archived_at: string | null
          created_at: string
          created_by: string | null
          editorial_guideline_id: string
          id: string
          is_approved: boolean
          is_current: boolean
          json_payload: Json
          rendered_generation_markdown: string | null
          rendered_markdown: string | null
          updated_at: string
          version: number
          version_at_approval: number | null
          version_number: number
        }
        SetofOptions: {
          from: "*"
          to: "editorial_guideline_versions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      request_agent_cancellation: {
        Args: { p_reason?: string; p_requested_by: string; p_task_id: string }
        Returns: boolean
      }
      search_brand_knowledge: {
        Args: {
          match_count?: number
          match_threshold?: number
          match_user_id: string
          query_embedding: string
        }
        Returns: {
          chunk_index: number
          content: string
          document_id: string
          file_name: string
          file_type: string
          id: string
          metadata: Json
          similarity: number
        }[]
      }
      search_news: {
        Args: { days: number; q: string }
        Returns: {
          category: string
          created_at: string
          date: string
          "Geo region": string
          image_scrape_url: string
          news_id: string
          rank: number
          sonar_vs_grok: string
          summary: string
          title: string
          topic_tags: string[]
          trending_velocity: string
        }[]
      }
      studio_release_drain_lease: { Args: { p_token: string }; Returns: undefined }
      studio_spent_since: { Args: { p_since: string }; Returns: number }
      studio_try_drain_lease: {
        Args: { p_seconds: number; p_token: string }
        Returns: boolean
      }
      touch_api_key_last_used: {
        Args: { p_key_hash: string }
        Returns: undefined
      }
      transition_agent_effect: {
        Args: {
          p_claim_owner?: string
          p_claim_token?: string
          p_deducted_credits?: number
          p_effect_id: string
          p_error_id?: string
          p_expected_state: string
          p_new_state: string
          p_provider_external_id?: string
          p_refunded_credits?: number
          p_safe_error?: Json
          p_safe_result?: Json
          p_settled_credits?: number
        }
        Returns: Json
      }
      transition_agent_effect_operation: {
        Args: {
          p_claim_token?: string
          p_effect_id: string
          p_expected_state: string
          p_external_id?: string
          p_lease_seconds?: number
          p_new_state: string
          p_operation_key: string
          p_parent_claim_token?: string
          p_safe_error?: Json
          p_safe_result?: Json
        }
        Returns: Json
      }
      try_acquire_api_lease: {
        Args: { p_scope: string; p_ttl_seconds?: number }
        Returns: boolean
      }
      try_claim_post_upload: {
        Args: {
          p_content_output_id: string
          p_payload?: Json
          p_platform: string
          p_post_type?: string
          p_publisher_id: string
        }
        Returns: boolean
      }
      video_overlay_fields_valid: { Args: { fields: Json }; Returns: boolean }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
