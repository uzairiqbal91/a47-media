// ── Worker Job ──────────────────────────────────────────────────────

export type VideoWorkerMode = 'presenter' | 'voiceover' | 'kinetic';

export interface VideoTypeConfig {
  slug: string;
  worker_mode: VideoWorkerMode;
  scene_config: Record<string, unknown>;
  expander_rules: string;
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
  presenterConfig?: {
    slug: string;
    name: string;
    voice: string;
    videoPromptBase: string;
    negativePrompt: string;
    backgroundPromptFragment?: string;
    compositeUrl?: string | null;
  } | null;
  sceneConfig?: SceneConfig;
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
  /** On-cam narration — what presenter says on camera (split dialogue) */
  onCamNarration?: string;
  /** B-roll narration — what narrates over b-roll (split dialogue) */
  brollNarration?: string;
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
  /** Optional — legacy path reads it, new split-dialogue path ignores it */
  onCamDurationSec?: number;
  presenter: 'ali' | 'aisha';
  /** On-cam dialogue for split dialogue mode (presenter speaks on camera) */
  onCamDialogue?: string;
  /** B-roll narration for split dialogue mode (narrates over b-roll) */
  brollNarration?: string;
  /** B-roll video search queries (set by visual orchestrator) */
  brollVideoQueries?: string[];
  /** Visual brief from orchestrator */
  visualBrief?: SceneVisualBrief;
  textCards?: {
    headline: string;
    subtitle?: string;
  }[];
  overlayIntents?: OverlayIntent[];
}

export interface ClipInfo {
  path: string;
  durationSec: number;
  type: 'oncam' | 'broll';
  isHorizontal: boolean;
}

export interface SceneConfig {
  brollAudioVolume: number;
  clipDurationSec: number;
  cardDurationSec?: number;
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

// ── Scene Result ────────────────────────────────────────────────────

export interface SceneResult {
  sceneId: string;
  composedVideoPath: string;
  dialogue: string;
  totalDurationSec: number;
  fullAudioPath: string;
  fullAudioUrl: string;
  elapsedMs: number;
  wordTimestamps?: WordChunk[];
  clips?: ClipInfo[];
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

// ── Visual Orchestrator Types ──────────────────────────────────────

export interface SceneVisualBrief {
  sceneIndex: number;
  visual_intent: string;
  search_queries: string[];
  search_phrases?: {
    tier1_specific: string;
    tier1_alt: string;
    tier2_broad: string;
    tier2_alt: string;
  };
  avoid: string[];
  visual_category: string;
  mood: string;
  forbidden_subjects?: string[];
  primary_concept?: string;
  emotional_tone?: string;
  narrative_moment?: string;
  image_prompt_guidance?: string;
}

export interface VideoVisualBrief {
  visual_arc: string;
  scenes: SceneVisualBrief[];
}
