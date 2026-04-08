import { resolve } from 'node:path';
import { copyFileSync } from 'node:fs';
import type { SceneInstruction, SceneResult, VideoWorkerMode, SceneConfig, ClipInfo } from './types.js';
import type { SceneLog } from './run-logger.js';
import { getPresenter, getPresenterFromPayload, type PresenterConfig, type PresenterPayload } from './presenters.js';
import { DashScopeClient } from './pipeline/dashscope-client.js';
import { TaskPoller } from './pipeline/task-poller.js';
import { generateTTS } from './pipeline/tts.js';
import { generateOmniHuman } from './pipeline/omnihuman.js';
import { generateHeyGen } from './pipeline/heygen.js';
import { generateImage, T2I_MODEL } from './pipeline/text-to-image.js';
import { downloadFile } from './pipeline/downloader.js';

async function fetchAudio(srcUrl: string, destPath: string): Promise<void> {
  if (srcUrl.startsWith('/')) {
    copyFileSync(srcUrl, destPath);
    return;
  }
  await downloadFile(srcUrl, destPath);
}
import { uploadToSupabase } from './pipeline/upload.js';
import { acquireSceneClips, type AcquiredClip } from './pipeline/clip-acquirer.js';
import type { VisualCategory } from './pipeline/clip-scorer.js';
import type { HighlightSnippet } from './pipeline/highlight-finder.js';
import { transcribeWordTimestamps } from './pipeline/whisper.js';
import * as video from './pipeline/video.js';
import { logger } from './logger.js';

const FPS = 30;
const WIDTH = 720;
const HEIGHT = 1280;
const MIN_BROLL_SEC = 1.0;
const MIN_BROLL_GUARANTEED_SEC = 3.0; // minimum b-roll to be visually meaningful
const MIN_ONCAM_SEC = 2.0; // presenter must appear briefly
const ONCAM_RATIO_TARGET = 0.6; // 60% on-cam / 40% b-roll for TTS >= 8s
const SHORT_TTS_THRESHOLD = 8.0; // below this, guarantee min b-roll instead of ratio
const DEFAULT_CARD_DURATION_SEC = 5;

/**
 * Calculate on-cam duration ensuring b-roll gets at least MIN_BROLL_GUARANTEED_SEC.
 * Short TTS (<8s): cap on-cam to guarantee minimum b-roll.
 * Long TTS (>=8s): use 60/40 proportional split.
 * Always respects MIN_ONCAM_SEC floor.
 */
function computeOnCamDuration(ttsDuration: number, requestedOnCamSec: number): number {
  if (ttsDuration <= MIN_ONCAM_SEC + MIN_BROLL_GUARANTEED_SEC) {
    // TTS too short for any meaningful split — give it all to on-cam
    return Math.floor(ttsDuration);
  }

  let onCam: number;
  if (ttsDuration < SHORT_TTS_THRESHOLD) {
    // Short TTS: cap on-cam to guarantee minimum b-roll
    onCam = Math.min(requestedOnCamSec, ttsDuration - MIN_BROLL_GUARANTEED_SEC);
  } else {
    // Long TTS: use proportional split, but still respect the expander's request as a ceiling
    const proportionalOnCam = Math.floor(ttsDuration * ONCAM_RATIO_TARGET);
    onCam = Math.min(requestedOnCamSec, proportionalOnCam);
  }

  // Floor: presenter must appear for at least MIN_ONCAM_SEC
  onCam = Math.max(MIN_ONCAM_SEC, onCam);
  // Ceiling: can't exceed actual TTS duration
  onCam = Math.min(onCam, Math.floor(ttsDuration));

  return onCam;
}

// ── Provider dispatcher: HeyGen primary, OmniHuman fallback ─────────
// Cumulative time budget: 15 minutes max for the entire presenter video generation.
// Prevents worst-case compounding (HeyGen retries + OmniHuman fallback = 44min without budget).

const PRESENTER_TIME_BUDGET_MS = 15 * 60 * 1_000; // 15 minutes

interface PresenterVideoResult {
  taskId: string;
  videoUrl: string;
  elapsedMs: number;
  provider: 'heygen' | 'omnihuman';
}

async function generatePresenterVideo(
  presenter: PresenterConfig,
  audioUrl: string,
): Promise<PresenterVideoResult> {
  const presenterProvider = (process.env.PRESENTER_PROVIDER || 'heygen').toLowerCase();
  const startMs = Date.now();

  // ── HeyGen primary ──
  if (presenterProvider === 'heygen') {
    if (!presenter.heygenPhotoId) {
      logger.warn({ presenter: presenter.name }, 'No heygenPhotoId, falling back to OmniHuman');
      return omniFallback(presenter, audioUrl);
    }

    try {
      const result = await generateHeyGen({
        talkingPhotoId: presenter.heygenPhotoId,
        audioUrl,
      });
      return { ...result, provider: 'heygen' };
    } catch (err) {
      // Non-retryable auth/billing errors — don't waste time on fallback
      if (err instanceof Error && 'statusCode' in err) {
        const statusCode = (err as { statusCode: number }).statusCode;
        if (statusCode === 401 || statusCode === 402 || statusCode === 403) {
          throw err;
        }
      }
      const message = err instanceof Error ? err.message : String(err);
      const elapsedMs = Date.now() - startMs;

      // If HeyGen consumed most of the time budget, skip OmniHuman fallback
      if (elapsedMs > PRESENTER_TIME_BUDGET_MS * 0.8) {
        logger.error({ err: message, elapsedMs, presenter: presenter.name }, 'HeyGen failed and time budget nearly exhausted, not falling back');
        throw err instanceof Error ? err : new Error(message);
      }

      logger.warn({ err: message, elapsedMs, presenter: presenter.name }, 'HeyGen failed, falling back to OmniHuman');
      return omniFallback(presenter, audioUrl);
    }
  }

  // ── OmniHuman primary ──
  return omniFallback(presenter, audioUrl);
}

async function omniFallback(
  presenter: PresenterConfig,
  audioUrl: string,
): Promise<PresenterVideoResult> {
  const result = await generateOmniHuman({
    imageUrl: presenter.portraitUrl,
    audioUrl,
    resolution: 720,
  });
  return { ...result, provider: 'omnihuman' };
}

export interface ProcessSceneResult {
  result: SceneResult;
  sceneLog: SceneLog;
  categories: VisualCategory[];  // visual categories of clips used in this scene
}

interface BrollImage {
  supabaseUrl: string;
  localPath: string;
  query: string;
  imagePrompt: string;
  source: string;
  relevanceScore: number;
  t2iModel: string;
  t2iTaskId: string;
  t2iElapsedMs: number;
}

async function generateBrollAI(
  client: DashScopeClient,
  scene: SceneInstruction,
  workDir: string,
  prefix: string,
  runId: string,
  presenter: { portraitUrl: string },
): Promise<{ images: BrollImage[]; fallbackUsed: boolean }> {
  const prompts = scene.brollImagePrompts || [];
  const queries = scene.brollQueries || [];
  const images: BrollImage[] = [];

  for (let i = 0; i < prompts.length; i++) {
    const prompt = prompts[i];
    const query = queries[i] || '';
    const filename = `${prefix}_broll_ai_${i}.jpg`;

    try {
      const result = await generateImage(client, prompt, workDir, filename, runId);
      images.push({
        supabaseUrl: result.supabaseUrl,
        localPath: result.localPath,
        query,
        imagePrompt: prompt,
        source: 'ai-generated',
        relevanceScore: 1.0,
        t2iModel: T2I_MODEL,
        t2iTaskId: result.taskId,
        t2iElapsedMs: result.elapsedMs,
      });
    } catch (err) {
      logger.warn(
        { sceneId: scene.id, promptIndex: i, error: (err as Error).message },
        'T2I generation failed for prompt, skipping',
      );
    }
  }

  if (images.length === 0) {
    logger.warn({ sceneId: scene.id }, 'All T2I failed, using presenter portrait as fallback');
    images.push({
      supabaseUrl: presenter.portraitUrl,
      localPath: '',
      query: 'fallback-portrait',
      imagePrompt: '',
      source: 'presenter',
      relevanceScore: 0,
      t2iModel: '',
      t2iTaskId: '',
      t2iElapsedMs: 0,
    });
    return { images, fallbackUsed: true };
  }

  return { images, fallbackUsed: false };
}

// Helper: Ken Burns + concat b-roll images into a single video
async function kenBurnsConcat(
  imagePaths: string[],
  totalDuration: number,
  workDir: string,
  prefix: string,
): Promise<string> {
  const maxImages = Math.max(1, Math.floor(totalDuration / MIN_BROLL_SEC));
  const effectiveImages = imagePaths.slice(0, maxImages);
  const perImageDuration = totalDuration / effectiveImages.length;

  const kbPaths: string[] = [];
  for (let i = 0; i < effectiveImages.length; i++) {
    const kbPath = resolve(workDir, `${prefix}_broll_kb_${i}.mp4`);
    kbPaths.push(kbPath);
    await video.kenBurns(effectiveImages[i], kbPath, perImageDuration, {
      fps: FPS,
      width: WIDTH,
      height: HEIGHT,
      motion: video.selectMotion(i),
    });
  }

  const concatPath = resolve(workDir, `${prefix}_broll_concat.mp4`);
  if (kbPaths.length === 1) {
    copyFileSync(kbPaths[0], concatPath);
  } else {
    const normPaths: string[] = [];
    for (let i = 0; i < kbPaths.length; i++) {
      const normPath = resolve(workDir, `${prefix}_broll_kb_norm_${i}.mp4`);
      await video.normalizeVideo(kbPaths[i], normPath);
      normPaths.push(normPath);
    }
    await video.concatCopy(normPaths, concatPath);
  }

  return concatPath;
}

// Helper: concat video clip paths into a single video (hard cuts)
async function concatClips(
  clipPaths: string[],
  workDir: string,
  prefix: string,
): Promise<string> {
  if (clipPaths.length === 0) {
    throw new Error('No clips to concatenate');
  }
  if (clipPaths.length === 1) {
    return clipPaths[0]; // single clip — no concat needed
  }

  // Normalize clips for consistent codec parameters before concat
  const normPaths: string[] = [];
  for (let i = 0; i < clipPaths.length; i++) {
    const normPath = resolve(workDir, `${prefix}_clip_norm_${i}.mp4`);
    await video.normalizeVideo(clipPaths[i], normPath);
    normPaths.push(normPath);
  }

  const concatPath = resolve(workDir, `${prefix}_clips_concat.mp4`);
  await video.concatCopy(normPaths, concatPath);
  return concatPath;
}

// Helper: init scene log from instruction
function initSceneLog(scene: SceneInstruction): SceneLog {
  return {
    sceneId: scene.id,
    beatRef: scene.beatRef,
    presenter: scene.presenter,
    dialogue: scene.dialogue,
    ttsVoice: scene.ttsVoice,
    ttsInstructions: scene.ttsInstructions,
    videoPrompt: scene.videoPrompt,
    brollQueries: scene.brollQueries,
    brollImagePrompts: scene.brollImagePrompts || [],
    onCamDurationSec: scene.onCamDurationSec,
    tts: null,
    broll: null,
    i2v: null,
    composedDurationSec: null,
    totalElapsedMs: null,
  };
}

// Helper: build broll log from clip acquisition result
function buildBrollLog(
  scene: SceneInstruction,
  clipResult: { clipPaths: string[]; clipLogs: AcquiredClip[]; scoringTokenUsage?: { inputTokens: number; outputTokens: number } },
): SceneLog['broll'] {
  return {
    queries: scene.brollVideoQueries || scene.brollQueries, // orchestrator queries if set, else expander's
    imagePrompts: scene.brollImagePrompts || [],
    results: [],
    fallbackUsed: clipResult.clipPaths.length === 0,
    totalImages: 0,
    candidatesDownloaded: clipResult.clipLogs.length,
    clips: clipResult.clipLogs.map((c) => ({
      source: c.source,
      durationSec: c.durationSec,
      videoId: c.videoId,
      videoTitle: c.videoTitle,
      query: c.query,
      acquisitionElapsedMs: c.acquisitionElapsedMs,
    })),
    scoringTokenUsage: clipResult.scoringTokenUsage && clipResult.scoringTokenUsage.inputTokens > 0 ? clipResult.scoringTokenUsage : undefined,
  };
}

// ── PRESENTER MODE (original 11-step pipeline) ─────────────────────

async function processPresenterScene(
  scene: SceneInstruction,
  client: DashScopeClient,
  poller: TaskPoller,
  workDir: string,
  runId: string,
  sceneConfig: SceneConfig,
  presenter: PresenterConfig,
  usedClipIds: Set<string>,
  usedCategories: VisualCategory[],
  highlightSnippet?: HighlightSnippet | null,
): Promise<ProcessSceneResult> {
  const sceneStart = Date.now();
  const prefix = scene.id.replace(/[^a-zA-Z0-9_]/g, '_');

  logger.info({ sceneId: scene.id, presenter: presenter.name, mode: 'presenter' }, 'Processing scene');

  const sceneLog = initSceneLog(scene);

  // Detect split dialogue mode (from storyboard AI)
  const useSplitDialogue = process.env.ENABLE_SPLIT_DIALOGUE === 'true'
    && !!scene.onCamDialogue?.trim()
    && !!scene.brollNarration?.trim();

  let fullAudioPath: string;
  let fullDuration: number;
  let effectiveOnCamSec: number;
  let brollDuration: number;
  let onCamAudioPath: string;
  let brollAudioPath: string;
  let wordTimestamps: Awaited<ReturnType<typeof transcribeWordTimestamps>>;
  let ttsModel = '';
  let ttsCharacters = 0;
  let ttsAudioUrl = '';

  const ttsStart = Date.now();

  if (useSplitDialogue) {
    // ── SPLIT DIALOGUE PATH: Two separate TTS calls ──
    logger.info({ sceneId: scene.id }, '[1/11] Split TTS (on-cam + b-roll)');

    onCamAudioPath = resolve(workDir, `${prefix}_tts_oncam.wav`);
    brollAudioPath = resolve(workDir, `${prefix}_tts_broll.wav`);

    // Determine if ElevenLabs (sequential) or DashScope (parallel)
    const isElevenLabs = presenter.voice.startsWith('elevenlabs:');

    let onCamTtsResult: Awaited<ReturnType<typeof generateTTS>>;
    let brollTtsResult: Awaited<ReturnType<typeof generateTTS>>;

    if (isElevenLabs) {
      // ElevenLabs has concurrency limits — run sequentially
      onCamTtsResult = await generateTTS(client, {
        text: scene.onCamDialogue!,
        voice: presenter.voice,
        instructions: scene.ttsInstructions,
        workDir,
      });
      brollTtsResult = await generateTTS(client, {
        text: scene.brollNarration!,
        voice: presenter.voice,
        instructions: scene.ttsInstructions,
        workDir,
      });
    } else {
      // DashScope voices — safe to run in parallel
      [onCamTtsResult, brollTtsResult] = await Promise.all([
        generateTTS(client, {
          text: scene.onCamDialogue!,
          voice: presenter.voice,
          instructions: scene.ttsInstructions,
          workDir,
        }),
        generateTTS(client, {
          text: scene.brollNarration!,
          voice: presenter.voice,
          instructions: scene.ttsInstructions,
          workDir,
        }),
      ]);
    }

    // Download both audio files
    await Promise.all([
      fetchAudio(onCamTtsResult.audioUrl, onCamAudioPath),
      fetchAudio(brollTtsResult.audioUrl, brollAudioPath),
    ]);

    // Concat for full audio (filter-based, handles different sample rates)
    fullAudioPath = resolve(workDir, `${prefix}_tts_full.wav`);
    await video.concatAudio([onCamAudioPath, brollAudioPath], fullAudioPath);

    // Probe durations
    const [onCamMeta, brollMeta] = await Promise.all([
      video.probeAudio(onCamAudioPath),
      video.probeAudio(brollAudioPath),
    ]);

    effectiveOnCamSec = Math.ceil(onCamMeta.duration); // round up for I2V
    brollDuration = brollMeta.duration;
    fullDuration = effectiveOnCamSec + brollDuration;

    ttsModel = onCamTtsResult.model;
    ttsCharacters = onCamTtsResult.characters + brollTtsResult.characters;
    ttsAudioUrl = onCamTtsResult.audioUrl; // log the on-cam URL

    logger.info(
      {
        sceneId: scene.id,
        onCamDialogue: scene.onCamDialogue!.slice(0, 60),
        brollNarration: scene.brollNarration!.slice(0, 60),
        onCamDuration: onCamMeta.duration,
        effectiveOnCam: effectiveOnCamSec,
        brollDuration,
        fullDuration,
      },
      'Split dialogue TTS complete',
    );

    // Whisper STT on full audio
    wordTimestamps = await transcribeWordTimestamps(fullAudioPath, workDir, prefix);
  } else {
    // ── LEGACY PATH: Single TTS + splitAudio ──
    logger.info({ sceneId: scene.id }, '[1/11] TTS');
    const ttsResult = await generateTTS(client, {
      text: scene.dialogue,
      voice: presenter.voice,
      instructions: scene.ttsInstructions,
      workDir,
    });

    fullAudioPath = resolve(workDir, `${prefix}_tts_full.wav`);
    await fetchAudio(ttsResult.audioUrl, fullAudioPath);

    const audioMeta = await video.probeAudio(fullAudioPath);
    fullDuration = audioMeta.duration;

    effectiveOnCamSec = computeOnCamDuration(fullDuration, scene.onCamDurationSec ?? 3);
    brollDuration = fullDuration - effectiveOnCamSec;

    if (effectiveOnCamSec !== (scene.onCamDurationSec ?? 3)) {
      logger.info(
        {
          sceneId: scene.id,
          requested: scene.onCamDurationSec,
          ttsDuration: fullDuration,
          effective: effectiveOnCamSec,
          broll: brollDuration,
        },
        'Dynamic on-cam/b-roll split applied',
      );
    }

    ttsModel = ttsResult.model;
    ttsCharacters = ttsResult.characters;
    ttsAudioUrl = ttsResult.audioUrl;

    // 2. Split audio + Whisper STT (parallel)
    logger.info({ sceneId: scene.id }, '[2/11] Split audio + Whisper STT');
    onCamAudioPath = resolve(workDir, `${prefix}_tts_oncam.wav`);
    brollAudioPath = resolve(workDir, `${prefix}_tts_broll.wav`);

    const [, wt] = await Promise.all([
      video.splitAudio(fullAudioPath, effectiveOnCamSec, onCamAudioPath, brollAudioPath),
      transcribeWordTimestamps(fullAudioPath, workDir, prefix),
    ]);
    wordTimestamps = wt;
  }

  sceneLog.tts = {
    model: ttsModel,
    voice: presenter.voice,
    instructions: scene.ttsInstructions,
    dialogueText: scene.dialogue,
    dialogueLength: scene.dialogue.length,
    audioUrl: ttsAudioUrl,
    fullAudioDurationSec: fullDuration,
    onCamDurationSec: effectiveOnCamSec,
    brollDurationSec: brollDuration,
    characters: ttsCharacters,
    elapsedMs: Date.now() - ttsStart,
  };

  // 3. Upload on-cam audio
  logger.info({ sceneId: scene.id }, '[3/11] Upload on-cam audio');
  const supabaseOnCamUrl = await uploadToSupabase(
    onCamAudioPath,
    `runs/${runId}/audio/${prefix}_oncam.wav`,
  );

  const supabaseFullAudioUrl = await uploadToSupabase(
    fullAudioPath,
    `runs/${runId}/audio/${prefix}_full.wav`,
  );

  // 4+5. I2V + B-roll clip acquisition in parallel
  logger.info({ sceneId: scene.id }, '[4+5/9] I2V + B-roll clips (parallel)');

  const [i2vResult, clipResult] = await Promise.all([
    generatePresenterVideo(presenter, supabaseOnCamUrl),
    acquireSceneClips(
      scene.brollVideoQueries || [],
      scene.brollImagePrompts || [],
      brollDuration,
      scene.dialogue,
      { workDir, prefix, targetDurationSec: sceneConfig.clipDurationSec },
      { dashScopeClient: client, runId },
      usedClipIds,
      usedCategories,
      undefined,
      scene.visualBrief,
      highlightSnippet || undefined,
    ),
  ]);

  sceneLog.i2v = {
    model: i2vResult.provider === 'heygen' ? 'heygen-engine-iv' : 'omnihuman-1.5',
    provider: i2vResult.provider,
    prompt: scene.videoPrompt || '',
    negativePrompt: presenter.negativePrompt || '',
    portraitUrl: presenter.portraitUrl,
    audioUrl: supabaseOnCamUrl,
    resolution: i2vResult.provider === 'heygen' ? '1080' : '720',
    durationSec: effectiveOnCamSec,
    taskId: i2vResult.taskId,
    videoUrl: i2vResult.videoUrl,
    elapsedMs: i2vResult.elapsedMs,
  };

  sceneLog.broll = buildBrollLog(scene, clipResult);

  // 6. Download I2V clip + trim if duration drifts
  logger.info({ sceneId: scene.id }, '[6/9] Downloading I2V clip');
  const onCamVideoPath = resolve(workDir, `${prefix}_oncam_raw.mp4`);
  await downloadFile(i2vResult.videoUrl, onCamVideoPath);

  const i2vMeta = await video.probe(onCamVideoPath);
  let effectiveOnCamPath = onCamVideoPath;

  if (Math.abs(i2vMeta.duration - effectiveOnCamSec) > 0.05) {
    const trimmedPath = resolve(workDir, `${prefix}_oncam_trimmed.mp4`);
    await video.trimToExactDuration(onCamVideoPath, trimmedPath, effectiveOnCamSec);
    effectiveOnCamPath = trimmedPath;
  }

  // 7. Concat B-roll clips
  logger.info({ sceneId: scene.id, clipCount: clipResult.clipPaths.length }, '[7/9] Concat B-roll clips');
  let brollConcatPath: string;

  if (clipResult.clipPaths.length > 0) {
    brollConcatPath = await concatClips(clipResult.clipPaths, workDir, prefix);
  } else {
    // All clips failed — generate emergency fallback with presenter portrait
    logger.warn({ sceneId: scene.id }, 'All B-roll clips failed, using portrait Ken Burns fallback');
    const fallbackImgPath = resolve(workDir, `${prefix}_broll_fallback.jpg`);
    await downloadFile(presenter.portraitUrl, fallbackImgPath);
    brollConcatPath = await kenBurnsConcat([fallbackImgPath], brollDuration, workDir, prefix);
  }

  // 7b. Trim B-roll video to match B-roll audio duration
  // B-roll clips can be longer than the TTS b-roll audio. -shortest with -c:v copy
  // doesn't reliably trim, so we explicitly trim the video to the audio length.
  const brollConcatMeta = await video.probe(brollConcatPath);
  let effectiveBrollPath = brollConcatPath;
  if (brollConcatMeta.duration - brollDuration > 0.1) {
    logger.info(
      { sceneId: scene.id, brollVideo: brollConcatMeta.duration, brollAudio: brollDuration },
      'Trimming B-roll video to match TTS audio duration',
    );
    const brollTrimmedPath = resolve(workDir, `${prefix}_broll_trimmed.mp4`);
    await video.trimToExactDuration(brollConcatPath, brollTrimmedPath, brollDuration);
    effectiveBrollPath = brollTrimmedPath;
  }

  // 8a. Replace I2V audio with TTS on-cam audio
  // I2V generates its own synthesized audio — swap it for the clean TTS voice
  logger.info({ sceneId: scene.id }, '[8/9] Replace I2V audio + B-roll voiceover');
  const onCamWithTtsPath = resolve(workDir, `${prefix}_oncam_with_tts.mp4`);
  await video.replaceAudio(effectiveOnCamPath, onCamAudioPath, onCamWithTtsPath);

  // 8b. Replace audio on B-roll video
  const brollWithAudioPath = resolve(workDir, `${prefix}_broll_with_audio.mp4`);
  await video.replaceAudio(effectiveBrollPath, brollAudioPath, brollWithAudioPath);

  // 9. Normalize clips for Remotion segment assembly
  logger.info({ sceneId: scene.id }, '[9/9] Normalize clips + probe metadata');
  const normOnCamPath = resolve(workDir, `${prefix}_oncam_norm.mp4`);
  const normBrollPath = resolve(workDir, `${prefix}_broll_norm.mp4`);

  await video.normalizeVideo(onCamWithTtsPath, normOnCamPath);
  await video.normalizeVideo(brollWithAudioPath, normBrollPath);

  // Probe individual clips for Remotion segment timeline
  const [oncamMeta, brollMeta] = await Promise.all([
    video.probe(normOnCamPath),
    video.probe(normBrollPath),
  ]);

  const clips: ClipInfo[] = [
    {
      path: normOnCamPath,
      durationSec: oncamMeta.duration,
      type: 'oncam',
      isHorizontal: false, // OmniHuman always outputs 9:16
    },
    {
      path: normBrollPath,
      durationSec: brollMeta.duration,
      type: 'broll',
      isHorizontal: brollMeta.width > brollMeta.height,
    },
  ];

  // Compose on-cam + b-roll: dissolve for split dialogue, hard cut for legacy
  const composedPath = resolve(workDir, `${prefix}_composed.mp4`);
  if (useSplitDialogue) {
    // 0.3s dissolve transition between on-cam and b-roll
    await video.xfadeConcat([normOnCamPath, normBrollPath], composedPath, 0.3);
  } else {
    await video.concatCopy([normOnCamPath, normBrollPath], composedPath);
  }

  const composedMeta = await video.probe(composedPath);
  const elapsedMs = Date.now() - sceneStart;

  sceneLog.composedDurationSec = composedMeta.duration;
  sceneLog.totalElapsedMs = elapsedMs;

  logger.info(
    { sceneId: scene.id, duration: composedMeta.duration, clips: clips.length, elapsed: `${Math.round(elapsedMs / 1000)}s` },
    'Scene complete (presenter)',
  );

  return {
    result: {
      sceneId: scene.id,
      composedVideoPath: composedPath,
      dialogue: scene.dialogue,
      totalDurationSec: composedMeta.duration,
      fullAudioPath,
      fullAudioUrl: supabaseFullAudioUrl,
      elapsedMs,
      wordTimestamps: wordTimestamps ?? undefined,
      clips,
    },
    sceneLog,
    categories: clipResult.categories,
  };
}

// ── VOICEOVER MODE ──────────────────────────────────────────────────
// TTS → T2I b-roll → Ken Burns → concat → replace audio → done
// Skips: I2V, audio split, on-cam download, trim, on-cam compose

async function processVoiceoverScene(
  scene: SceneInstruction,
  client: DashScopeClient,
  poller: TaskPoller,
  workDir: string,
  runId: string,
  sceneConfig: SceneConfig,
  presenter: PresenterConfig,
  usedClipIds: Set<string>,
  usedCategories: VisualCategory[],
  highlightSnippet?: HighlightSnippet | null,
): Promise<ProcessSceneResult> {
  const sceneStart = Date.now();
  const prefix = scene.id.replace(/[^a-zA-Z0-9_]/g, '_');

  logger.info({ sceneId: scene.id, mode: 'voiceover' }, 'Processing scene');

  const sceneLog = initSceneLog(scene);

  // 1. TTS (full narration — no split needed)
  logger.info({ sceneId: scene.id }, '[1/6] TTS voiceover');
  const ttsStart = Date.now();
  const ttsResult = await generateTTS(client, {
    text: scene.dialogue,
    // Always use presenter.voice — scene.ttsVoice from expander can be stale/wrong
    voice: presenter.voice,
    instructions: scene.ttsInstructions,
    workDir,
  });

  const fullAudioPath = resolve(workDir, `${prefix}_tts_full.wav`);
  await fetchAudio(ttsResult.audioUrl, fullAudioPath);

  const audioMeta = await video.probeAudio(fullAudioPath);
  const fullDuration = audioMeta.duration;

  // Upload + Whisper STT in parallel (both read same file independently)
  const [supabaseFullAudioUrl, wordTimestamps] = await Promise.all([
    uploadToSupabase(fullAudioPath, `runs/${runId}/audio/${prefix}_full.wav`),
    transcribeWordTimestamps(fullAudioPath, workDir, prefix),
  ]);

  sceneLog.tts = {
    model: ttsResult.model,
    voice: presenter.voice,
    instructions: scene.ttsInstructions,
    dialogueText: scene.dialogue,
    dialogueLength: scene.dialogue.length,
    audioUrl: ttsResult.audioUrl,
    fullAudioDurationSec: fullDuration,
    onCamDurationSec: 0,
    brollDurationSec: fullDuration,
    characters: ttsResult.characters,
    elapsedMs: Date.now() - ttsStart,
  };

  // 2. Acquire B-roll clips (YouTube → Pexels → T2I+Ken Burns fallback)
  logger.info({ sceneId: scene.id }, '[2/5] Acquiring B-roll clips');
  const clipResult = await acquireSceneClips(
    scene.brollVideoQueries || [],
    scene.brollImagePrompts || [],
    fullDuration,
    scene.dialogue,
    { workDir, prefix, targetDurationSec: sceneConfig.clipDurationSec },
    { dashScopeClient: client, runId },
    usedClipIds,
    usedCategories,
    undefined,
    scene.visualBrief,
    highlightSnippet || undefined,
  );

  sceneLog.broll = buildBrollLog(scene, clipResult);

  // 3. Concat B-roll clips
  logger.info({ sceneId: scene.id, clipCount: clipResult.clipPaths.length }, '[3/5] Concat B-roll clips');
  let brollConcatPath: string;

  if (clipResult.clipPaths.length > 0) {
    brollConcatPath = await concatClips(clipResult.clipPaths, workDir, prefix);
  } else {
    // All clips failed — generate emergency fallback with presenter portrait
    logger.warn({ sceneId: scene.id }, 'All B-roll clips failed, using portrait Ken Burns fallback');
    const fallbackImgPath = resolve(workDir, `${prefix}_broll_fallback.jpg`);
    await downloadFile(presenter.portraitUrl, fallbackImgPath);
    brollConcatPath = await kenBurnsConcat([fallbackImgPath], fullDuration, workDir, prefix);
  }

  // 3b. Trim B-roll video to match TTS audio duration
  const brollConcatMeta = await video.probe(brollConcatPath);
  let effectiveBrollPath = brollConcatPath;
  if (brollConcatMeta.duration - fullDuration > 0.1) {
    logger.info(
      { sceneId: scene.id, brollVideo: brollConcatMeta.duration, brollAudio: fullDuration },
      'Trimming B-roll video to match TTS audio duration',
    );
    const brollTrimmedPath = resolve(workDir, `${prefix}_broll_trimmed.mp4`);
    await video.trimToExactDuration(brollConcatPath, brollTrimmedPath, fullDuration);
    effectiveBrollPath = brollTrimmedPath;
  }

  // 4. Replace audio on B-roll video with voiceover
  logger.info({ sceneId: scene.id }, '[4/5] B-roll + voiceover audio');
  const composedPath = resolve(workDir, `${prefix}_composed.mp4`);
  await video.replaceAudio(effectiveBrollPath, fullAudioPath, composedPath);

  // 5. Probe final + build clip metadata for Remotion segments
  const composedMeta = await video.probe(composedPath);
  const elapsedMs = Date.now() - sceneStart;

  // Voiceover: entire scene is B-roll with baked audio
  const clips: ClipInfo[] = [{
    path: composedPath,
    durationSec: composedMeta.duration,
    type: 'broll',
    isHorizontal: composedMeta.width > composedMeta.height,
  }];

  sceneLog.composedDurationSec = composedMeta.duration;
  sceneLog.totalElapsedMs = elapsedMs;

  logger.info(
    { sceneId: scene.id, duration: composedMeta.duration, elapsed: `${Math.round(elapsedMs / 1000)}s` },
    'Scene complete (voiceover)',
  );

  return {
    result: {
      sceneId: scene.id,
      composedVideoPath: composedPath,
      dialogue: scene.dialogue,
      totalDurationSec: composedMeta.duration,
      fullAudioPath,
      fullAudioUrl: supabaseFullAudioUrl,
      elapsedMs,
      wordTimestamps: wordTimestamps ?? undefined,
      clips,
    },
    sceneLog,
    categories: clipResult.categories,
  };
}

// ── KINETIC MODE ────────────────────────────────────────────────────
// T2I background → Ken Burns → silent video
// Text card overlay is applied later by Remotion (Phase 5)

async function processKineticScene(
  scene: SceneInstruction,
  client: DashScopeClient,
  poller: TaskPoller,
  workDir: string,
  runId: string,
  sceneConfig: SceneConfig,
  presenter: PresenterConfig,
  usedClipIds: Set<string>,
  usedCategories: VisualCategory[],
  highlightSnippet?: HighlightSnippet | null,
): Promise<ProcessSceneResult> {
  const sceneStart = Date.now();
  const prefix = scene.id.replace(/[^a-zA-Z0-9_]/g, '_');
  const cardDurationSec = sceneConfig.cardDurationSec || DEFAULT_CARD_DURATION_SEC;

  logger.info({ sceneId: scene.id, mode: 'kinetic', cardDurationSec }, 'Processing scene');

  const sceneLog = initSceneLog(scene);

  const numCards = scene.textCards?.length || 1;
  const sceneDuration = cardDurationSec * numCards;

  // 1. Acquire background clips (YouTube → Pexels → T2I+Ken Burns fallback)
  logger.info({ sceneId: scene.id }, '[1/3] Acquiring background clips');
  const clipResult = await acquireSceneClips(
    scene.brollVideoQueries || [],
    scene.brollImagePrompts || [],
    sceneDuration,
    scene.dialogue || '',
    { workDir, prefix, targetDurationSec: sceneConfig.clipDurationSec },
    { dashScopeClient: client, runId },
    usedClipIds,
    usedCategories,
    undefined,
    scene.visualBrief,
    highlightSnippet || undefined,
  );

  sceneLog.broll = buildBrollLog(scene, clipResult);

  // 2. Concat + darken clips for text readability
  logger.info({ sceneId: scene.id, clipCount: clipResult.clipPaths.length }, '[2/3] Concat + darken background');
  let bgVideoPath: string;

  if (clipResult.clipPaths.length > 0) {
    const rawBgPath = await concatClips(clipResult.clipPaths, workDir, prefix);
    // Darken real clips so text cards are readable
    bgVideoPath = resolve(workDir, `${prefix}_bg_dark.mp4`);
    await video.darkenVideo(rawBgPath, bgVideoPath, 0.5);
  } else {
    // All clips failed — fall back to T2I + Ken Burns
    logger.warn({ sceneId: scene.id }, 'All clips failed, using T2I + Ken Burns fallback');
    const brollResult = await generateBrollAI(client, scene, workDir, prefix, runId, presenter);
    const bgImagePath = brollResult.images[0].localPath
      || resolve(workDir, `${prefix}_bg_fallback.jpg`);
    if (!brollResult.images[0].localPath) {
      await downloadFile(brollResult.images[0].supabaseUrl, bgImagePath);
    }
    bgVideoPath = resolve(workDir, `${prefix}_bg_kb.mp4`);
    await video.kenBurns(bgImagePath, bgVideoPath, sceneDuration, {
      fps: FPS,
      width: WIDTH,
      height: HEIGHT,
      motion: video.selectMotion(0),
    });
  }

  // 3. The background video IS the composed scene (text overlay added by Remotion later)
  const composedPath = resolve(workDir, `${prefix}_composed.mp4`);
  copyFileSync(bgVideoPath, composedPath);

  const composedMeta = await video.probe(composedPath);
  const elapsedMs = Date.now() - sceneStart;

  sceneLog.composedDurationSec = composedMeta.duration;
  sceneLog.totalElapsedMs = elapsedMs;

  logger.info(
    { sceneId: scene.id, duration: composedMeta.duration, elapsed: `${Math.round(elapsedMs / 1000)}s` },
    'Scene complete (kinetic)',
  );

  return {
    result: {
      sceneId: scene.id,
      composedVideoPath: composedPath,
      dialogue: '', // No dialogue for kinetic
      totalDurationSec: composedMeta.duration,
      fullAudioPath: '', // No audio for kinetic
      fullAudioUrl: '',
      elapsedMs,
    },
    sceneLog,
    categories: clipResult.categories,
  };
}

// ── Public Dispatcher ───────────────────────────────────────────────

export async function processScene(
  scene: SceneInstruction,
  client: DashScopeClient,
  poller: TaskPoller,
  workDir: string,
  runId: string,
  workerMode: VideoWorkerMode = 'presenter',
  sceneConfig: SceneConfig = { brollAudioVolume: 0, clipDurationSec: 5 },
  presenterPayload?: PresenterPayload | null,
  usedClipIds: Set<string> = new Set(),
  usedCategories: VisualCategory[] = [],
  highlightSnippet?: HighlightSnippet | null,
): Promise<ProcessSceneResult> {
  // Resolve presenter once: payload-driven (user-selected) > scene.presenter (AI-assigned) > Ali fallback
  const resolvedPresenter = presenterPayload
    ? getPresenterFromPayload(presenterPayload)
    : getPresenter(scene.presenter);

  switch (workerMode) {
    case 'voiceover':
      return processVoiceoverScene(scene, client, poller, workDir, runId, sceneConfig, resolvedPresenter, usedClipIds, usedCategories, highlightSnippet);
    case 'kinetic':
      return processKineticScene(scene, client, poller, workDir, runId, sceneConfig, resolvedPresenter, usedClipIds, usedCategories, highlightSnippet);
    default:
      return processPresenterScene(scene, client, poller, workDir, runId, sceneConfig, resolvedPresenter, usedClipIds, usedCategories, highlightSnippet);
  }
}
