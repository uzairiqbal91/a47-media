import { z } from 'zod'

// ============================================================
// Story Studio — shared types + zod schemas
// Plan: docs/plans/2026-06-12-feat-story-studio-m1-core-wizard-plan.md
// DB: supabase/migrations/20260612_create_story_studio_tables.sql
// ============================================================

export const STORY_GENRES = ['brand_story', 'ugc_ad', 'fictional_drama'] as const
export type StoryGenre = (typeof STORY_GENRES)[number]

export const GENRE_LABELS: Record<StoryGenre, string> = {
  brand_story: 'Brand Story',
  ugc_ad: 'UGC Ad',
  fictional_drama: 'Fictional Drama',
}

// Optional drama sub-types — only meaningful when genre is `fictional_drama`.
// Each maps to a guidance block (ai/story-studio/prompts.ts) appended after the
// genre guidance so the beat sheet reliably hits that sub-type's conventions
// (e.g. revenge "face-slap" payoffs, regression dramatic irony).
export const DRAMA_SUBGENRES = [
  'revenge', 'ceo_romance', 'contract_marriage', 'rebirth', 'hidden_identity', 'supernatural',
] as const
export type DramaSubgenre = (typeof DRAMA_SUBGENRES)[number]

export const DRAMA_SUBGENRE_LABELS: Record<DramaSubgenre, string> = {
  revenge: 'Revenge & Redemption',
  ceo_romance: 'CEO / Billionaire Romance',
  contract_marriage: 'Contract / Fake Marriage',
  rebirth: 'Rebirth / Second Chance',
  hidden_identity: 'Hidden Identity',
  supernatural: 'Supernatural / Fated Love',
}

// Visual style — the art-direction LOCK. Applies to ALL genres. Injected into
// every reference-image AND keyframe prompt (ai/story-studio/prompts.ts) so the
// whole episode shares one look — the enforcement for cross-shot/character
// style consistency. Identity (same character) is locked by the reference
// images; this locks the rendering STYLE on top of that.
export const STORY_VISUAL_STYLES = [
  'cinematic', 'anime', 'cartoon_2d', 'cartoon_3d', 'watercolor', 'comic',
] as const
export type VisualStyle = (typeof STORY_VISUAL_STYLES)[number]
export const DEFAULT_VISUAL_STYLE: VisualStyle = 'cinematic'

export const VISUAL_STYLE_LABELS: Record<VisualStyle, string> = {
  cinematic: 'Cinematic (Realistic)',
  anime: 'Anime',
  cartoon_2d: '2D Cartoon',
  cartoon_3d: '3D Animated (Pixar-style)',
  watercolor: 'Watercolor / Illustrated',
  comic: 'Comic / Manga',
}

// Spoken-output language — applied to the scene SCRIPT (the dialogue/narration
// that becomes voiceover). Visual prompts + internal planning stay English by
// design (robust image gen, no rendered foreign text). Project-level so every
// scene's script uses the same language. Default English; null = English.
export const STORY_LANGUAGES = [
  'en', 'zh', 'es', 'hi', 'ar', 'pt', 'fr', 'de', 'ja', 'ko', 'id', 'vi', 'th', 'ms',
] as const
export type StoryLanguage = (typeof STORY_LANGUAGES)[number]
export const DEFAULT_LANGUAGE: StoryLanguage = 'en'
export const LANGUAGE_LABELS: Record<StoryLanguage, string> = {
  en: 'English', zh: 'Mandarin Chinese', es: 'Spanish', hi: 'Hindi', ar: 'Arabic',
  pt: 'Portuguese', fr: 'French', de: 'German', ja: 'Japanese', ko: 'Korean',
  id: 'Indonesian', vi: 'Vietnamese', th: 'Thai', ms: 'Malay',
}

export const WIZARD_STEPS = ['idea', 'beats', 'script', 'references', 'storyboard', 'shots', 'done'] as const
export type WizardStep = (typeof WIZARD_STEPS)[number]

export const VIN_ROLES = ['open_loop', 'credibility', 'escalation', 'payoff'] as const
export type VinRole = (typeof VIN_ROLES)[number]

// Per-shot duration: 4–15s. Floor 4 = Seedance 2.0's minimum (safe for both
// providers regardless of routing). Ceiling 15 = empirically verified
// 2026-06-13 that HappyHorse R2V and Seedance both honor 15s exactly.
// A shot is one continuous generation; fine cut-rhythm lives inside the
// videoPrompt (timecoded), never via trimming.
export const SHOT_DURATION_MIN = 4
export const SHOT_DURATION_MAX = 15
export const MAX_SHOTS_PER_SCENE = 4
export const MAX_SHOTS_PER_EPISODE = 20
// Episode budget ceiling (4 min). Enforced at BOTH the beat stage (proportional
// scale-down) and the shot stage (cumulative duration cap), so the cost the
// user is shown actually binds the rendered output.
export const MAX_EPISODE_SECONDS = 240

export const IDEA_MIN_CHARS = 10
export const IDEA_MAX_CHARS = 50000

// Live DB CHECK constraints (verified 2026-06-12):
// ai_image_generations.prompt ≤ 1000, ai_video_generations.prompt ≤ 5000
export const IMAGE_PROMPT_MAX_CHARS = 1000
export const VIDEO_PROMPT_MAX_CHARS = 5000

/** Discriminator written to ai_image_generations.source / ai_video_generations.source */
export const STORY_STUDIO_SOURCE = 'story-studio'

// ============================================================
// Request schemas
// ============================================================

export const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(100),
  genre: z.enum(STORY_GENRES),
  ideaText: z.string().trim().min(IDEA_MIN_CHARS).max(IDEA_MAX_CHARS),
  // optional drama sub-type; ignored (nulled) by the route unless genre is drama
  subGenre: z.enum(DRAMA_SUBGENRES).nullish(),
  // visual art-direction style (all genres); defaults to cinematic at the route
  visualStyle: z.enum(STORY_VISUAL_STYLES).optional(),
  // spoken-script language (all genres); defaults to English at the route
  language: z.enum(STORY_LANGUAGES).optional(),
  // native render audio on/off (all genres); defaults to true at the route
  generateAudio: z.boolean().optional(),
})
export type CreateProjectInput = z.infer<typeof createProjectSchema>

export const renameProjectSchema = z.object({
  name: z.string().trim().min(1).max(100),
})

// ============================================================
// Row shapes (subset of DB columns the client consumes)
// ============================================================

export interface StoryProject {
  id: string
  publisher_id: string
  name: string
  genre: StoryGenre
  sub_genre: DramaSubgenre | null
  visual_style: VisualStyle | null
  language: StoryLanguage | null
  generate_audio: boolean | null
  idea_text: string
  created_at: string
  updated_at: string
}

export interface StoryEpisode {
  id: string
  project_id: string
  episode_number: number
  current_step: WizardStep
  beat_sheet: BeatSheet | null
  created_at: string
  updated_at: string
}

export interface StoryScene {
  id: string
  episode_id: string
  scene_number: number
  description: string | null
  script_text: string | null
  stale: boolean
}

export type KeyframeStatus = 'none' | 'generating' | 'ready' | 'approved' | 'failed'
export type ShotVideoStatus = 'none' | 'queued' | 'rendering' | 'completed' | 'failed'

export interface StoryShot {
  id: string
  scene_id: string
  episode_id: string
  shot_number: number
  vin_role: VinRole | null
  duration_sec: number
  image_prompt: string | null
  video_prompt: string | null
  keyframe_url: string | null
  keyframe_status: KeyframeStatus
  video_generation_id: string | null
  video_status: ShotVideoStatus
  video_url: string | null
  stale: boolean
  error_message: string | null
  // true once the copyright refiner has rewritten this shot's motion prompt;
  // a repeat copyright failure then means the image (keyframe/refs) is the cause
  copyright_refined: boolean
  // when true (default), this shot's keyframe is generated conditioned on the
  // previous in-scene shot's keyframe (visual continuity). false = fresh look.
  continuity_anchor: boolean
  // optional per-shot motion board (sketch pose-sheet); when set it's prepended
  // to this shot's R2V references at render. null = none.
  motion_board_url: string | null
  updated_at: string
}

export interface StoryReferenceAsset {
  id: string
  project_id: string
  kind: 'character' | 'environment' | 'style'
  name: string
  description: string
  image_url: string | null
  status: 'pending' | 'generating' | 'ready' | 'failed'
}

// ============================================================
// Beat sheet (story_episodes.beat_sheet jsonb)
// ============================================================

export const beatSchema = z.object({
  // Stable identity for canvas node keys + saved positions. Optional because
  // (a) the LLM doesn't produce it and (b) existing beat_sheet rows predate it;
  // backfilled server-side via ensureBeatIds() on read/save.
  id: z.string().uuid().optional(),
  beatNumber: z.number().int().positive(),
  title: z.string().min(1).max(200),
  summary: z.string().min(1).max(2000),
  vinRole: z.enum(VIN_ROLES),
  emotionalIntensity: z.number().int().min(1).max(10),
  durationSec: z.number().int().min(SHOT_DURATION_MIN).max(60),
})
export type Beat = z.infer<typeof beatSchema>

/** Backfill stable uuids onto beats that lack one (existing rows + fresh LLM output). */
export function ensureBeatIds(beatSheet: BeatSheet): BeatSheet {
  return {
    ...beatSheet,
    beats: beatSheet.beats.map(b => (b.id ? b : { ...b, id: crypto.randomUUID() })),
  }
}

export const beatSheetSchema = z.object({
  beats: z.array(beatSchema).min(1).max(12),
  // condensed source digest so later per-scene LLM calls don't re-send 50k chars
  digest: z.string().max(4000).optional(),
})
export type BeatSheet = z.infer<typeof beatSheetSchema>

/** LLM response shape for the beats stage (digest required from the model) */
export const beatsResponseSchema = z.object({
  digest: z.string().min(1).max(4000),
  beats: z.array(beatSchema).min(3).max(8),
})

/** LLM response shape for a single scene's script */
export const sceneScriptResponseSchema = z.object({
  description: z.string().min(1).max(2000),
  scriptText: z.string().min(1).max(10000),
})

/** LLM response shape for reference-asset proposals (Step 4) */
export const referenceProposalSchema = z.object({
  references: z.array(z.object({
    kind: z.enum(['character', 'environment', 'style']),
    name: z.string().min(1).max(100),
    description: z.string().min(1).max(2000),
  })).min(1).max(8),
})

/** LLM response shape for one scene's storyboard shots (Step 5) */
export const storyboardSceneResponseSchema = z.object({
  shots: z.array(z.object({
    shotNumber: z.number().int().positive(),
    vinRole: z.enum(VIN_ROLES),
    durationSec: z.number().int().min(SHOT_DURATION_MIN).max(SHOT_DURATION_MAX),
    imagePrompt: z.string().min(1).max(950), // headroom under the 1000-char DB CHECK
    videoPrompt: z.string().min(1).max(4900), // headroom under the 5000-char DB CHECK; montage shot-lists run long
    referenceNames: z.array(z.string()).max(4),
    // how this shot follows the previous one (continuity-aware storyboard, Stage 1)
    transition: z.enum(['continuous', 'cut', 'match_cut']).optional(),
  })).min(1).max(MAX_SHOTS_PER_SCENE),
})

// ============================================================
// Status reconciliation: ai_video_generations.status is authoritative
// post-submission; story_shots.video_status is a reconciled cache.
// ============================================================

// Client-only meta extensions (shared by the wizard + canvas).
export interface StorySceneWithMeta extends StoryScene {
  updated_at: string
  saving?: boolean
  conflict?: boolean
  generationError?: string
}
export interface ShotWithMeta extends StoryShot {
  uiError?: string
}

export const GENERATION_TO_SHOT_STATUS: Record<string, ShotVideoStatus> = {
  pending: 'rendering', // submitted into the global queue; renders without further user action
  processing: 'rendering',
  downloading: 'rendering',
  completed: 'completed',
  failed: 'failed',
  cancelled: 'failed',
}
