import { resolve } from 'node:path';
import { copyFileSync } from 'node:fs';
import type { SceneInstruction, SceneResult, VideoWorkerMode } from './types.js';
import type { SceneLog } from './run-logger.js';
import { getPresenter } from './presenters.js';
import { DashScopeClient } from './pipeline/dashscope-client.js';
import { TaskPoller } from './pipeline/task-poller.js';
import { generateTTS } from './pipeline/tts.js';
import { generateI2V } from './pipeline/i2v.js';
import { generateImage, T2I_MODEL } from './pipeline/text-to-image.js';
import { downloadFile } from './pipeline/downloader.js';
import { uploadToSupabase } from './pipeline/upload.js';
import * as video from './pipeline/video.js';
import { logger } from './logger.js';

const FPS = 30;
const WIDTH = 720;
const HEIGHT = 1280;
const I2V_MODEL = 'wan2.6-i2v';
const TTS_MODEL = 'qwen3-tts-instruct-flash';
const MIN_BROLL_SEC = 1.0;
const DEFAULT_CARD_DURATION_SEC = 5;

export interface ProcessSceneResult {
  result: SceneResult;
  sceneLog: SceneLog;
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

// Helper: collect b-roll image local paths from BrollImage array
async function collectBrollPaths(
  brollImages: BrollImage[],
  workDir: string,
  prefix: string,
): Promise<string[]> {
  const paths: string[] = [];
  for (let i = 0; i < brollImages.length; i++) {
    if (brollImages[i].localPath) {
      paths.push(brollImages[i].localPath);
    } else {
      const imgPath = resolve(workDir, `${prefix}_broll_fallback_${i}.jpg`);
      await downloadFile(brollImages[i].supabaseUrl, imgPath);
      paths.push(imgPath);
    }
  }
  return paths;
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

// ── PRESENTER MODE (original 11-step pipeline) ─────────────────────

async function processPresenterScene(
  scene: SceneInstruction,
  client: DashScopeClient,
  poller: TaskPoller,
  workDir: string,
  runId: string,
): Promise<ProcessSceneResult> {
  const sceneStart = Date.now();
  const prefix = scene.id.replace(/-/g, '_');
  const presenter = getPresenter(scene.presenter);

  logger.info({ sceneId: scene.id, presenter: presenter.name, mode: 'presenter' }, 'Processing scene');

  const sceneLog = initSceneLog(scene);

  // 1. TTS
  logger.info({ sceneId: scene.id }, '[1/11] TTS');
  const ttsStart = Date.now();
  const ttsResult = await generateTTS(client, {
    text: scene.dialogue,
    voice: scene.ttsVoice || presenter.voice,
    instructions: scene.ttsInstructions,
  });

  const fullAudioPath = resolve(workDir, `${prefix}_tts_full.wav`);
  await downloadFile(ttsResult.audioUrl, fullAudioPath);

  const audioMeta = await video.probeAudio(fullAudioPath);
  const fullDuration = audioMeta.duration;

  const effectiveOnCamSec = Math.min(scene.onCamDurationSec, Math.floor(fullDuration));
  const brollDuration = fullDuration - effectiveOnCamSec;

  if (effectiveOnCamSec < scene.onCamDurationSec) {
    logger.warn(
      { sceneId: scene.id, requested: scene.onCamDurationSec, actual: fullDuration, effective: effectiveOnCamSec },
      'TTS audio shorter than requested on-cam duration, clamping',
    );
  }

  sceneLog.tts = {
    model: TTS_MODEL,
    voice: presenter.voice,
    instructions: scene.ttsInstructions,
    dialogueText: scene.dialogue,
    dialogueLength: scene.dialogue.length,
    audioUrl: ttsResult.audioUrl,
    fullAudioDurationSec: fullDuration,
    onCamDurationSec: effectiveOnCamSec,
    brollDurationSec: brollDuration,
    characters: ttsResult.characters,
    elapsedMs: Date.now() - ttsStart,
  };

  // 2. Split audio
  logger.info({ sceneId: scene.id }, '[2/11] Split audio');
  const onCamAudioPath = resolve(workDir, `${prefix}_tts_oncam.wav`);
  const brollAudioPath = resolve(workDir, `${prefix}_tts_broll.wav`);
  await video.splitAudio(fullAudioPath, effectiveOnCamSec, onCamAudioPath, brollAudioPath);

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

  // 4+5. I2V + T2I in parallel
  logger.info({ sceneId: scene.id }, '[4+5/11] I2V + T2I b-roll (parallel)');

  const [i2vResult, brollResult] = await Promise.all([
    generateI2V(client, poller, {
      prompt: scene.videoPrompt,
      negativePrompt: presenter.negativePrompt,
      imgUrl: presenter.portraitUrl,
      audioUrl: supabaseOnCamUrl,
      duration: effectiveOnCamSec,
    }),
    generateBrollAI(client, scene, workDir, prefix, runId, presenter),
  ]);

  const { images: brollImages, fallbackUsed } = brollResult;

  sceneLog.i2v = {
    model: I2V_MODEL,
    prompt: scene.videoPrompt,
    negativePrompt: presenter.negativePrompt,
    portraitUrl: presenter.portraitUrl,
    audioUrl: supabaseOnCamUrl,
    resolution: '720P',
    durationSec: effectiveOnCamSec,
    taskId: i2vResult.taskId,
    videoUrl: i2vResult.videoUrl,
    elapsedMs: i2vResult.elapsedMs,
  };

  sceneLog.broll = {
    queries: scene.brollQueries,
    imagePrompts: scene.brollImagePrompts || [],
    results: brollImages.map((img) => ({
      query: img.query,
      imagePrompt: img.imagePrompt,
      imageUrl: img.supabaseUrl,
      source: img.source,
      relevanceScore: img.relevanceScore,
      t2iModel: img.t2iModel,
      t2iTaskId: img.t2iTaskId,
      t2iElapsedMs: img.t2iElapsedMs,
    })),
    fallbackUsed,
    totalImages: brollImages.length,
  };

  // 6. Download I2V clip
  logger.info({ sceneId: scene.id }, '[6/11] Downloading I2V clip');
  const onCamVideoPath = resolve(workDir, `${prefix}_oncam_raw.mp4`);
  await downloadFile(i2vResult.videoUrl, onCamVideoPath);

  const brollImagePaths = await collectBrollPaths(brollImages, workDir, prefix);

  // 6b. Trim I2V if duration drifts
  logger.info({ sceneId: scene.id }, '[6b/11] Check I2V duration');
  const i2vMeta = await video.probe(onCamVideoPath);
  let effectiveOnCamPath = onCamVideoPath;

  if (Math.abs(i2vMeta.duration - effectiveOnCamSec) > 0.05) {
    const trimmedPath = resolve(workDir, `${prefix}_oncam_trimmed.mp4`);
    await video.trimToExactDuration(onCamVideoPath, trimmedPath, effectiveOnCamSec, { allowStreamCopy: true });
    effectiveOnCamPath = trimmedPath;
  }

  // 7-8. Ken Burns + concat
  logger.info({ sceneId: scene.id }, '[7-8/11] Ken Burns + concat');
  const brollConcatPath = await kenBurnsConcat(brollImagePaths, brollDuration, workDir, prefix);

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
    await video.trimToExactDuration(brollConcatPath, brollTrimmedPath, brollDuration, { allowStreamCopy: true });
    effectiveBrollPath = brollTrimmedPath;
  }

  // 8a. Replace I2V audio with TTS on-cam audio
  // I2V generates its own synthesized audio — swap it for the clean TTS voice
  logger.info({ sceneId: scene.id }, '[8/9] Replace I2V audio + B-roll voiceover');
  const onCamWithTtsPath = resolve(workDir, `${prefix}_oncam_with_tts.mp4`);
  await video.replaceAudio(effectiveOnCamPath, onCamAudioPath, onCamWithTtsPath);

  // 8b. Replace audio on B-roll video

  const brollWithAudioPath = resolve(workDir, `${prefix}_broll_with_audio.mp4`);
  await video.replaceAudio(brollConcatPath, brollAudioPath, brollWithAudioPath);

  // 10. Normalize + concat on-cam + B-roll
  logger.info({ sceneId: scene.id }, '[10/11] Compose scene');
  const normOnCamPath = resolve(workDir, `${prefix}_oncam_norm.mp4`);
  const normBrollPath = resolve(workDir, `${prefix}_broll_norm.mp4`);

  await video.normalizeVideo(effectiveOnCamPath, normOnCamPath);
  await video.normalizeVideo(brollWithAudioPath, normBrollPath);

  const composedPath = resolve(workDir, `${prefix}_composed.mp4`);
  await video.concatCopy([normOnCamPath, normBrollPath], composedPath);

  // 11. Probe final
  const composedMeta = await video.probe(composedPath);
  const elapsedMs = Date.now() - sceneStart;

  sceneLog.composedDurationSec = composedMeta.duration;
  sceneLog.totalElapsedMs = elapsedMs;

  logger.info(
    { sceneId: scene.id, duration: composedMeta.duration, elapsed: `${Math.round(elapsedMs / 1000)}s` },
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
    },
    sceneLog,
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
): Promise<ProcessSceneResult> {
  const sceneStart = Date.now();
  const prefix = scene.id.replace(/-/g, '_');
  const presenter = getPresenter(scene.presenter);

  logger.info({ sceneId: scene.id, mode: 'voiceover' }, 'Processing scene');

  const sceneLog = initSceneLog(scene);

  // 1. TTS (full narration — no split needed)
  logger.info({ sceneId: scene.id }, '[1/6] TTS voiceover');
  const ttsStart = Date.now();
  const ttsResult = await generateTTS(client, {
    text: scene.dialogue,
    voice: scene.ttsVoice || presenter.voice,
    instructions: scene.ttsInstructions,
  });

  const fullAudioPath = resolve(workDir, `${prefix}_tts_full.wav`);
  await downloadFile(ttsResult.audioUrl, fullAudioPath);

  const audioMeta = await video.probeAudio(fullAudioPath);
  const fullDuration = audioMeta.duration;

  const supabaseFullAudioUrl = await uploadToSupabase(
    fullAudioPath,
    `runs/${runId}/audio/${prefix}_full.wav`,
  );

  sceneLog.tts = {
    model: TTS_MODEL,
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

  // 2. Generate b-roll images
  logger.info({ sceneId: scene.id }, '[2/6] T2I b-roll images');
  const brollResult = await generateBrollAI(client, scene, workDir, prefix, runId, presenter);
  const { images: brollImages, fallbackUsed } = brollResult;

  sceneLog.broll = {
    queries: scene.brollQueries,
    imagePrompts: scene.brollImagePrompts || [],
    results: brollImages.map((img) => ({
      query: img.query,
      imagePrompt: img.imagePrompt,
      imageUrl: img.supabaseUrl,
      source: img.source,
      relevanceScore: img.relevanceScore,
      t2iModel: img.t2iModel,
      t2iTaskId: img.t2iTaskId,
      t2iElapsedMs: img.t2iElapsedMs,
    })),
    fallbackUsed,
    totalImages: brollImages.length,
  };

  // 3. Collect b-roll paths
  const brollImagePaths = await collectBrollPaths(brollImages, workDir, prefix);

  // 4. Ken Burns + concat (full audio duration)
  logger.info({ sceneId: scene.id, images: brollImagePaths.length, duration: fullDuration }, '[3-4/6] Ken Burns + concat');
  const brollConcatPath = await kenBurnsConcat(brollImagePaths, fullDuration, workDir, prefix);

  // 3b. Trim B-roll video to match TTS audio duration
  const brollConcatMeta = await video.probe(brollConcatPath);
  let effectiveBrollPath = brollConcatPath;
  if (brollConcatMeta.duration - fullDuration > 0.1) {
    logger.info(
      { sceneId: scene.id, brollVideo: brollConcatMeta.duration, brollAudio: fullDuration },
      'Trimming B-roll video to match TTS audio duration',
    );
    const brollTrimmedPath = resolve(workDir, `${prefix}_broll_trimmed.mp4`);
    await video.trimToExactDuration(brollConcatPath, brollTrimmedPath, fullDuration, { allowStreamCopy: true });
    effectiveBrollPath = brollTrimmedPath;
  }

  // 4. Replace audio on B-roll video with voiceover
  logger.info({ sceneId: scene.id }, '[4/5] B-roll + voiceover audio');

  const composedPath = resolve(workDir, `${prefix}_composed.mp4`);
  await video.replaceAudio(brollConcatPath, fullAudioPath, composedPath);

  // 6. Probe final
  const composedMeta = await video.probe(composedPath);
  const elapsedMs = Date.now() - sceneStart;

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
    },
    sceneLog,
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
  cardDurationSec: number = DEFAULT_CARD_DURATION_SEC,
): Promise<ProcessSceneResult> {
  const sceneStart = Date.now();
  const prefix = scene.id.replace(/-/g, '_');
  const presenter = getPresenter(scene.presenter);

  logger.info({ sceneId: scene.id, mode: 'kinetic', cardDurationSec }, 'Processing scene');

  const sceneLog = initSceneLog(scene);

  // 1. Generate background image (1 per scene)
  logger.info({ sceneId: scene.id }, '[1/3] T2I background image');
  const brollResult = await generateBrollAI(client, scene, workDir, prefix, runId, presenter);
  const { images: brollImages, fallbackUsed } = brollResult;

  sceneLog.broll = {
    queries: scene.brollQueries,
    imagePrompts: scene.brollImagePrompts || [],
    results: brollImages.map((img) => ({
      query: img.query,
      imagePrompt: img.imagePrompt,
      imageUrl: img.supabaseUrl,
      source: img.source,
      relevanceScore: img.relevanceScore,
      t2iModel: img.t2iModel,
      t2iTaskId: img.t2iTaskId,
      t2iElapsedMs: img.t2iElapsedMs,
    })),
    fallbackUsed,
    totalImages: brollImages.length,
  };

  // Use the first image as background
  const bgImagePath = brollImages[0].localPath
    || resolve(workDir, `${prefix}_bg_fallback.jpg`);

  if (!brollImages[0].localPath) {
    await downloadFile(brollImages[0].supabaseUrl, bgImagePath);
  }

  // 2. Ken Burns on background for card duration
  const numCards = scene.textCards?.length || 1;
  const sceneDuration = cardDurationSec * numCards;

  logger.info({ sceneId: scene.id, duration: sceneDuration }, '[2/3] Ken Burns background');
  const kbPath = resolve(workDir, `${prefix}_bg_kb.mp4`);
  await video.kenBurns(bgImagePath, kbPath, sceneDuration, {
    fps: FPS,
    width: WIDTH,
    height: HEIGHT,
    motion: video.selectMotion(0),
  });

  // 3. The Ken Burns video IS the composed scene (text overlay added by Remotion later)
  const composedPath = resolve(workDir, `${prefix}_composed.mp4`);
  copyFileSync(kbPath, composedPath);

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
  sceneConfig: Record<string, unknown> = {},
): Promise<ProcessSceneResult> {
  switch (workerMode) {
    case 'voiceover':
      return processVoiceoverScene(scene, client, poller, workDir, runId);
    case 'kinetic': {
      const cardDurationSec = (sceneConfig.cardDurationSec as number) || DEFAULT_CARD_DURATION_SEC;
      return processKineticScene(scene, client, poller, workDir, runId, cardDurationSec);
    }
    default:
      return processPresenterScene(scene, client, poller, workDir, runId);
  }
}
