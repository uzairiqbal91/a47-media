import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { uploadToSupabase } from './pipeline/upload.js';
import { logger } from './logger.js';
import type { VideoVisualBrief } from './types.js';

// ── Per-Scene Logging ──────────────────────────────────────────────────

export interface TTSLog {
  model: string;
  voice: string;
  instructions: string;
  dialogueText: string;
  dialogueLength: number;
  audioUrl: string;
  fullAudioDurationSec: number;
  onCamDurationSec: number;
  brollDurationSec: number;
  characters: number;
  elapsedMs: number;
}

export interface BrollLog {
  queries: string[];
  imagePrompts: string[];
  results: Array<{
    query: string;
    imagePrompt: string;
    imageUrl: string;
    source: string;
    relevanceScore: number;
    t2iModel: string;
    t2iTaskId: string;
    t2iElapsedMs: number;
  }>;
  fallbackUsed: boolean;
  totalImages: number;
  candidatesDownloaded?: number; // Total candidates downloaded before scoring
  // Real clip acquisition logs (when using YouTube/Pexels/Storyblocks)
  clips?: Array<{
    source: 'youtube' | 'pexels' | 'storyblocks' | 'ai-generated';
    durationSec: number;
    visualCategory?: string;   // from clip scoring (aerial, indoor, outdoor, etc.)
    tier?: 'specific' | 'broad';
    videoId?: string;
    videoTitle?: string;
    query?: string;
    acquisitionElapsedMs?: number; // Time taken to download this clip
    orientation?: 'vertical' | 'horizontal'; // Native aspect ratio
  }>;
  // Vision scoring summary (when multi-candidate scoring is used)
  scoringUsed?: boolean;
  categoriesAssigned?: string[];
  scoringTokenUsage?: { inputTokens: number; outputTokens: number };
  // Vision validation tracking (for multi-orientation acquisition)
  visionValidation?: {
    captionDetectionCalls: number;  // Number of caption detection API calls
    cropValidationCalls: number;    // Number of crop validation API calls
    rejectedByCaptions: number;     // Clips rejected due to burned-in captions
    rejectedByCrop: number;         // Clips rejected due to invalid crop
  };
}

export interface I2VLog {
  model: string;
  portraitUrl: string;
  audioUrl: string;
  resolution: number;
  durationSec: number;
  taskId: string;
  videoUrl: string;
  elapsedMs: number;
}

export interface SceneLog {
  sceneId: string;
  beatRef: string;
  presenter: string;
  dialogue: string;
  ttsVoice: string;
  ttsInstructions: string;
  videoPrompt: string;
  brollQueries: string[];
  brollImagePrompts: string[];
  onCamDurationSec: number;
  tts: TTSLog | null;
  broll: BrollLog | null;
  i2v: I2VLog | null;
  composedDurationSec: number | null;
  totalElapsedMs: number | null;
}

// ── Script Expansion Logging ────────────────────────────────────────────

export interface ScriptExpansionLog {
  model: string;
  temperature: number;
  maxTokens: number;
  systemPrompt: string;
  userPrompt: string;
  rawResponse: string;
  parsedScenes: Array<{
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
    overlayIntents?: unknown[];
  }>;
  sceneCount: number;
  elapsedMs: number;
  inputTokens?: number;
  outputTokens?: number;
}

// ── Highlight Finder Logging ────────────────────────────────────────────

export interface HighlightFinderLog {
  enabled: boolean;
  query: string | null;
  videoId: string | null;
  videoTitle: string | null;
  captionsAvailable: boolean;
  snippetCount: number;
  /** Token usage from the AI timestamp-picker call (Haiku via OpenRouter) */
  timestampPickerTokens?: { inputTokens: number; outputTokens: number };
  elapsedMs?: number;
}

// ── Full Run Log ────────────────────────────────────────────────────────

export interface RunLog {
  version: number;
  runId: string;
  contentOutputId: string;
  startedAt: string;
  completedAt: string | null;
  status: 'running' | 'completed' | 'failed';
  error: string | null;

  config: {
    fps: number;
    width: number;
    height: number;
    codec: string;
    crf: number;
  };

  input: {
    newsTitle: string;
    newsContentPreview: string;
    lensMarkdownPreview: string;
    durationSec: number;
    beatCount: number;
    acts: Array<{
      actName: string;
      beats: Array<{
        beatNumber: string;
        timing: string;
        shotType: string;
        narration: string;
        visualDescription: string;
        audioNotes: string;
        onScreenText: string;
      }>;
    }>;
  };

  scriptRefinement?: {
    refined: boolean;
    totalWordsBefore?: number;
    totalWordsAfter?: number;
    wordBudgetDrift?: number;
    elapsedMs?: number;
    inputTokens?: number;
    outputTokens?: number;
    beatsDraft?: string[];
    beatsRefined?: string[];
    error?: string;
  };
  scriptExpansion: ScriptExpansionLog | null;
  highlightFinder?: HighlightFinderLog;
  visualBrief?: VideoVisualBrief;
  llmUsage?: {
    orchestratorInputTokens?: number;
    orchestratorOutputTokens?: number;
  };
  scenes: SceneLog[];

  assembly: {
    totalDurationSec: number | null;
    captionCount: number | null;
    remotionFrames: number | null;
    finalVideoUrl: string | null;
  };

  uploads: Array<{
    type: string;
    path: string;
    url: string;
  }>;

  totalElapsedMs: number | null;
}

// ── RunLogger Class ─────────────────────────────────────────────────────

export class RunLogger {
  private log: RunLog;
  private workDir: string;
  private startMs: number;

  constructor(runId: string, contentOutputId: string, workDir: string) {
    this.workDir = workDir;
    this.startMs = Date.now();
    this.log = {
      version: 1,
      runId,
      contentOutputId,
      startedAt: new Date().toISOString(),
      completedAt: null,
      status: 'running',
      error: null,
      config: {
        fps: 30,
        width: 720,
        height: 1280,
        codec: 'h264',
        crf: 18,
      },
      input: {
        newsTitle: '',
        newsContentPreview: '',
        lensMarkdownPreview: '',
        durationSec: 0,
        beatCount: 0,
        acts: [],
      },
      scriptExpansion: null,
      scenes: [],
      assembly: {
        totalDurationSec: null,
        captionCount: null,
        remotionFrames: null,
        finalVideoUrl: null,
      },
      uploads: [],
      totalElapsedMs: null,
    };
  }

  setInput(data: RunLog['input']): void {
    this.log.input = data;
  }

  setScriptRefinement(data: NonNullable<RunLog['scriptRefinement']>): void {
    this.log.scriptRefinement = data;
  }

  setScriptExpansion(expansion: ScriptExpansionLog): void {
    this.log.scriptExpansion = expansion;
  }

  setVisualBrief(brief: VideoVisualBrief): void {
    this.log.visualBrief = brief;
  }

  setHighlightFinder(data: HighlightFinderLog): void {
    this.log.highlightFinder = data;
  }

  setOrchestratorTokens(inputTokens: number, outputTokens: number): void {
    this.log.llmUsage = {
      ...this.log.llmUsage,
      orchestratorInputTokens: inputTokens,
      orchestratorOutputTokens: outputTokens,
    };
  }

  addScene(scene: SceneLog): void {
    this.log.scenes.push(scene);
  }

  addUpload(type: string, path: string, url: string): void {
    this.log.uploads.push({ type, path, url });
  }

  setAssembly(data: Partial<RunLog['assembly']>): void {
    Object.assign(this.log.assembly, data);
  }

  setCompleted(finalVideoUrl: string): void {
    this.log.status = 'completed';
    this.log.completedAt = new Date().toISOString();
    this.log.assembly.finalVideoUrl = finalVideoUrl;
    this.log.totalElapsedMs = Date.now() - this.startMs;
  }

  setFailed(error: string): void {
    this.log.status = 'failed';
    this.log.completedAt = new Date().toISOString();
    this.log.error = error;
    this.log.totalElapsedMs = Date.now() - this.startMs;
  }

  async save(): Promise<string | null> {
    const filePath = resolve(this.workDir, 'run-log.json');
    try {
      writeFileSync(filePath, JSON.stringify(this.log, null, 2));

      const url = await uploadToSupabase(
        filePath,
        `runs/${this.log.runId}/run-log.json`,
        'application/json',
      );

      logger.info({ runId: this.log.runId, url: url.slice(0, 80) }, 'Run log saved');
      return url;
    } catch (err) {
      logger.warn({ error: (err as Error).message }, 'Failed to save run log');
      return null;
    }
  }

  getLog(): RunLog {
    return this.log;
  }
}
