import { z } from 'zod';

// ── Scene Config (from video_types.scene_config JSONB) ──────────────

export const SceneConfigSchema = z.object({
  brollAudioVolume: z.number().min(0).max(1).default(0),
  clipDurationSec: z.number().min(2).max(15).default(5),
  cardDurationSec: z.number().min(2).max(15).optional(),
}).strip(); // reject unknown keys to catch config typos

export type SceneConfig = z.infer<typeof SceneConfigSchema>;

// ── Worker Job ──────────────────────────────────────────────────────

export type VideoWorkerMode = 'presenter' | 'voiceover' | 'kinetic';

export interface VideoTypeConfig {
  slug: string;
  worker_mode: VideoWorkerMode;
  scene_config: Record<string, unknown>;
  expander_rules: string;
}

export interface PresenterPayload {
  slug: string;
  name: string;
  voice: string;
  videoPromptBase: string;
  negativePrompt: string;
  backgroundPromptFragment: string;
  compositeUrl: string | null;
}

export interface WorkerJob {
  runId: string;
  contentOutputId: string;
  videoStructure: VideoStructure;
  storyboard: Record<string, unknown>;
  newsTitle: string;
  newsContent: string;
  lensMarkdown: string;
  formatSpec: FormatSpec;
  durationSec: number;
  selectedAngle?: {
    angle_id: string;
    narrative_strategy: string[];
    narrative_framework: { name: string; rationale: string };
    one_sentence_thesis?: string;
    key_focus?: string[];
    suggested_hook?: string;
    key_quote?: string;
    emotional_arc?: string;
  } | null;
  videoType?: VideoTypeConfig | null;
  presenterConfig?: PresenterPayload | null;
}

export interface VideoStructure {
  acts: VideoAct[];
  retention_hooks?: string[];
  b_roll_opportunities?: string[];
}

export interface VideoAct {
  act_name: string;
  timing: string;
  beats: VideoBeat[];
}

export interface VideoBeat {
  beat_number: string;
  timing: string;
  shot_type: string;
  visual_description: string;
  narration: string;
  audio_notes?: string;
  on_screen_text?: string;
  article_anchor?: string;
}

export interface FormatSpec {
  id: string;
  format: string;
  spec_name: string;
  spec_details?: Record<string, unknown>;
  is_active: boolean;
}

// ── Visual Orchestrator Types ────────────────────────────────────────

/** Per-scene visual plan produced by the Visual Orchestrator Agent. */
export interface SceneVisualBrief {
  sceneIndex: number;
  narrative_moment: string;         // e.g. "Consequence: economic disruption hits factory floors"
  primary_concept: string;          // e.g. "Michigan auto factory floor, workers at assembly stations"
  secondary_concept: string;        // e.g. "idle assembly line, US manufacturing plant exterior"
  forbidden_subjects: string[];     // e.g. ["Donald Trump", "White House", "political rally"]
  emotional_tone: string;           // e.g. "anxious, uncertain, economic weight"
  search_phrases: {
    tier1_specific: string;         // Most specific YouTube-searchable query (3-6 words)
    tier1_alt: string;              // Alternate specific query
    tier2_broad: string;            // Broad fallback query
    tier2_alt: string;              // Alternate broad query
  };
  image_prompt_guidance: string;    // T2I fallback: concrete visual description (no faces/people)
}

/** Full-video visual plan produced by the Visual Orchestrator Agent. */
export interface VideoVisualBrief {
  visual_arc: string;               // Narrative arc summary, e.g. "Election → industry → human → market"
  scenes: SceneVisualBrief[];
}

// ── Scene Instruction (output of script expander) ───────────────────

export interface SceneInstruction {
  id: string;
  beatRef: string;
  dialogue: string;
  ttsVoice: string;
  ttsInstructions: string;
  videoPrompt: string;
  brollQueries: string[];
  brollImagePrompts: string[];
  brollVideoQueries?: string[];
  onCamDurationSec: number;
  presenter: string;
  textCards?: {
    headline: string;
    subtitle?: string;
  }[];
  overlayIntents?: OverlayIntent[];
  visualBrief?: SceneVisualBrief;   // Set by orchestrator; used by clip scorer
}

// ── Overlay Intents (LLM output — relative timing from scene start) ─

export type OverlayIntent =
  | TitleCardIntent
  | LowerThirdIntent
  | DataCardIntent
  | CaptionIntent;

export interface TitleCardIntent {
  type: 'title-card';
  text: string;
  startSec: number;
  endSec: number;
  animation?: 'stagger' | 'typewriter' | 'fade';
  springPreset?: 'pop' | 'snappy' | 'bouncy' | 'smooth' | 'elastic';
  dimBackground?: boolean;
  accentColor?: string;
  fontSize?: number;
}

export interface LowerThirdIntent {
  type: 'lower-third';
  name: string;
  role?: string;
  startSec: number;
  endSec: number;
  accentColor?: string;
}

export interface DataCardIntent {
  type: 'data-card';
  value: string;
  label: string;
  unit?: string;
  prefix?: string;
  startSec: number;
  endSec: number;
  animateCounter?: boolean;
  counterDuration?: number;
  accentColor?: string;
}

export interface CaptionIntent {
  type: 'caption';
  style: 'highlight' | 'pill' | 'plain';
  highlightColor?: string;
  fontSize?: number;
}

// ── Clip Info (individual clip metadata for Remotion assembly) ──────

export interface ClipInfo {
  path: string;           // absolute path on disk
  durationSec: number;    // probed duration (ffprobe)
  type: 'oncam' | 'broll';
  isHorizontal?: boolean; // true if width > height (triggers blur in Remotion)
}

// ── Video Segment (timeline entry for Remotion composition) ────────

export interface VideoSegment {
  type: 'oncam' | 'broll';
  clipPath: string;         // filename in Remotion publicDir (relative)
  durationInFrames: number;
  startFrame: number;       // absolute position in composition
  isHorizontal?: boolean;
}

// ── Scene Result ────────────────────────────────────────────────────

export interface SceneResult {
  sceneId: string;
  composedVideoPath: string;
  dialogue: string;
  totalDurationSec: number;
  fullAudioPath: string;
  fullAudioUrl: string;
  elapsedMs: number;
  wordTimestamps?: WordChunk[];  // From whisper.cpp (undefined = use even-spacing fallback)
  clips?: ClipInfo[];            // Individual clips for Remotion segment assembly
}

// ── Progress Callback ───────────────────────────────────────────────

export interface ProgressUpdate {
  runId: string;
  contentOutputId: string;
  progress: number;
  stage: string;
}

export interface CompletionUpdate {
  runId: string;
  contentOutputId: string;
  videoUrl: string;
}

export interface ErrorUpdate {
  runId: string;
  contentOutputId: string;
  error: string;
}

// ── DashScope Types ─────────────────────────────────────────────────

export type TaskStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'CANCELED'
  | 'UNKNOWN';

export interface TaskStatusResponse {
  output: {
    task_id: string;
    task_status: TaskStatus;
    results?: Array<{
      url?: string;
      image_url?: string;
      video_url?: string;
    }>;
    // wan2.6-image multimodal-generation response format
    choices?: Array<{
      message?: {
        content?: Array<{
          image?: string;
          text?: string;
          type?: string;
        }>;
      };
    }>;
    video_url?: string;
    code?: string;
    message?: string;
  };
  request_id?: string;
  usage?: Record<string, number>;
}

// ── Caption Types ───────────────────────────────────────────────────

export interface WordChunk {
  text: string;
  startMs: number;
  endMs: number;
}

export interface OverlayItem {
  text: string;
  startFrame: number;
  endFrame: number;
  position: 'center' | 'bottom';
  fontSize: number;
  animation: 'scale-up' | 'fade-in' | 'none';
}
