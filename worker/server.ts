import 'dotenv/config';
import express from 'express';
import { resolve } from 'node:path';
import { mkdirSync, existsSync, rmSync } from 'node:fs';
import { execFile } from 'node:child_process';

import type { WorkerJob, SceneResult, SceneInstruction, OverlayItem, OverlayIntent, VideoWorkerMode } from './types.js';
import { DashScopeClient } from './pipeline/dashscope-client.js';
import { TaskPoller } from './pipeline/task-poller.js';
import { expandStoryboard } from './script-expander.js';
import { processScene } from './scene-processor.js';
import { resetYtBotBlocked } from './pipeline/clip-acquirer.js';
import { reportProgress, reportCompletion, reportError } from './progress-reporter.js';
import { uploadToSupabase } from './pipeline/upload.js';
import { evenSpacingFallback, chunksToOverlayItems } from './pipeline/captions.js';
import { renderOverlays, renderTextCards, renderMasterOverlays } from './remotion/render.js';
import { warmupBundle } from './remotion/bundle-cache.js';
import { warmupTransitionClip, getTransitionClipPath, getTransitionDuration } from './transition-cache.js';
import { sceneQueue, logConcurrencyConfig } from './concurrency.js';
import { RunLogger } from './run-logger.js';
import { logToSheets } from './sheets-logger.js';
import { orchestrateVisuals, applyVisualBrief } from './pipeline/visual-orchestrator.js';
import { findHighlightSnippets, type HighlightSnippet } from './pipeline/highlight-finder.js';
import type { VisualCategory } from './pipeline/clip-scorer.js';
import * as video from './pipeline/video.js';
import { logger } from './logger.js';

const PORT = Number(process.env.PORT) || 3100;
const VIDEO_WORKER_SECRET = process.env.VIDEO_WORKER_SECRET || '';
const FPS = 30;
const WIDTH = 720;
const HEIGHT = 1280;

// Simple in-memory job queue (concurrency=1)
let currentJob: WorkerJob | null = null;
let jobQueue: WorkerJob[] = [];

function createDashScopeClient(): DashScopeClient {
  return new DashScopeClient({
    apiKey: process.env.DASHSCOPE_API_KEY || '',
    baseUrl: process.env.DASHSCOPE_BASE_URL || 'https://dashscope-intl.aliyuncs.com/api/v1',
    requestTimeoutMs: 60_000,
  });
}

function createPoller(client: DashScopeClient): TaskPoller {
  return new TaskPoller(client, {
    maxWaitMs: 300_000,
    pollIntervalMs: 10_000,
  });
}

// ── Overlay Intent → Element Conversion ─────────────────────────────

function convertOverlayIntents(
  scenes: SceneInstruction[],
  sceneResults: SceneResult[],
  totalDurationSec: number,
  fps: number,
  transitionDurationSec = 0,
): unknown[] {
  const elements: unknown[] = [];
  let cumulativeOffset = 0;

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const result = sceneResults[i];
    const intents = scene.overlayIntents || [];

    for (const intent of intents) {
      // Skip title-cards (disabled for now)
      if (intent.type === 'title-card') continue;
      if (intent.type === 'caption') {
        // Build frame-based word chunks for CaptionBlock component
        const rawChunks = evenSpacingFallback(result.dialogue, result.totalDurationSec);
        const chunks = rawChunks.map((c) => ({
          text: c.text,
          startFrame: Math.round((cumulativeOffset + c.startMs / 1000) * fps),
          endFrame: Math.round((cumulativeOffset + c.endMs / 1000) * fps) - 1,
        }));
        elements.push({
          type: 'caption',
          chunks,
          highlightColor: intent.highlightColor,
        });
      } else {
        // Convert relative sec → absolute frames
        const startFrame = Math.round((cumulativeOffset + intent.startSec) * fps);
        const endFrame = Math.round((cumulativeOffset + intent.endSec) * fps);
        // Spread intent props but replace timing fields
        const { startSec: _s, endSec: _e, ...rest } = intent as OverlayIntent & { startSec: number; endSec: number };
        elements.push({ ...rest, startFrame, endFrame });
      }
    }

    // Advance offset: scene duration + transition clip (if not last scene)
    cumulativeOffset += result.totalDurationSec;
    if (i < scenes.length - 1) {
      cumulativeOffset += transitionDurationSec;
    }
  }

  // Auto-add logo-bug for full video
  elements.push({
    type: 'logo-bug',
    text: 'A47',
    position: 'top-right',
    startFrame: 0,
    endFrame: Math.round(totalDurationSec * fps),
    fontSize: 14,
  });

  logger.info({ elementCount: elements.length, sceneCount: scenes.length }, 'Overlay intents converted to elements');
  return elements;
}

// ── Job Processor ───────────────────────────────────────────────────

async function processJob(job: WorkerJob): Promise<void> {
  currentJob = job;
  const workDir = resolve('/tmp', `video-worker-${job.runId}`);
  const runLog = new RunLogger(job.runId, job.contentOutputId, workDir);

  try {
    if (!existsSync(workDir)) mkdirSync(workDir, { recursive: true });

    const client = createDashScopeClient();
    const poller = createPoller(client);

    // Log input data
    const allBeats = job.videoStructure.acts.flatMap((a) => a.beats);
    runLog.setInput({
      newsTitle: job.newsTitle,
      newsContentPreview: (job.newsContent || '').slice(0, 500),
      lensMarkdownPreview: (job.lensMarkdown || '').slice(0, 500),
      durationSec: job.durationSec,
      beatCount: allBeats.length,
      acts: job.videoStructure.acts.map((act) => ({
        actName: act.act_name,
        beats: act.beats.map((b) => ({
          beatNumber: b.beat_number,
          timing: b.timing,
          shotType: b.shot_type,
          narration: b.narration,
          visualDescription: b.visual_description,
        })),
      })),
    });

    // Phase 1: Script expansion
    await reportProgress({
      runId: job.runId,
      contentOutputId: job.contentOutputId,
      progress: 5,
      stage: 'Expanding storyboard...',
    });

    const workerMode: VideoWorkerMode = job.videoType?.worker_mode || 'presenter';
    const sceneConfig = (job.videoType?.scene_config || { brollAudioVolume: 0, clipDurationSec: 5 }) as unknown as import('./types.js').SceneConfig;

    const { scenes, expansionLog } = await expandStoryboard({
      videoStructure: job.videoStructure,
      newsTitle: job.newsTitle,
      newsContent: job.newsContent || '',
      lensMarkdown: job.lensMarkdown || '',
      durationSec: job.durationSec,
      selectedAngle: job.selectedAngle || null,
      videoType: job.videoType || undefined,
    });

    runLog.setScriptExpansion(expansionLog);
    logger.info({ sceneCount: scenes.length, workerMode }, 'Storyboard expanded');

    // Visual Orchestrator: plan narrative-aware B-roll brief for all scenes
    await reportProgress({
      runId: job.runId,
      contentOutputId: job.contentOutputId,
      progress: 8,
      stage: 'Planning visual brief...',
    });

    const { brief: visualBrief, tokenUsage: orchestratorTokens } = await orchestrateVisuals({
      newsTitle: job.newsTitle,
      newsContent: job.newsContent || '',
      scenes,
    });

    if (orchestratorTokens) {
      runLog.setOrchestratorTokens(orchestratorTokens.inputTokens, orchestratorTokens.outputTokens);
    }

    if (visualBrief) {
      runLog.setVisualBrief(visualBrief);
      applyVisualBrief(scenes, visualBrief);
      logger.info(
        { runId: job.runId, sceneCount: visualBrief.scenes.length, arc: visualBrief.visual_arc },
        'Visual brief applied to scenes',
      );
    } else {
      logger.warn({ runId: job.runId }, 'Visual orchestrator returned null — using expander queries');
    }

    // Phase 1.5: Highlight video smart snippeting (optional, behind feature flag)
    let highlightSnippets: HighlightSnippet[] = [];
    if (process.env.ENABLE_HIGHLIGHT_SNIPPETING === 'true' && job.newsTitle) {
      try {
        await reportProgress({
          runId: job.runId,
          contentOutputId: job.contentOutputId,
          progress: 8,
          stage: 'Searching for highlight video...',
        });

        const highlightResult = await findHighlightSnippets(job.newsTitle, scenes, workDir);
        highlightSnippets = highlightResult.snippets;

        // Log highlight finder results to run-log
        runLog.setHighlightFinder({
          enabled: true,
          query: `${job.newsTitle} highlights`,
          videoId: highlightResult.videoId,
          videoTitle: highlightResult.videoTitle,
          captionsAvailable: highlightResult.captionsAvailable,
          snippetCount: highlightSnippets.length,
          timestampPickerTokens: highlightResult.timestampPickerTokens,
          elapsedMs: highlightResult.elapsedMs,
        });

        if (highlightResult.videoId) {
          logger.info(
            {
              runId: job.runId,
              videoId: highlightResult.videoId,
              videoTitle: highlightResult.videoTitle,
              snippetCount: highlightSnippets.length,
              captionsAvailable: highlightResult.captionsAvailable,
            },
            'Highlight finder complete',
          );
        }
      } catch (err) {
        logger.warn({ error: (err as Error).message }, 'Highlight finder failed — continuing without highlights');
      }
    } else {
      runLog.setHighlightFinder({
        enabled: process.env.ENABLE_HIGHLIGHT_SNIPPETING === 'true',
        query: null,
        videoId: null,
        videoTitle: null,
        captionsAvailable: false,
        snippetCount: 0,
        elapsedMs: 0,
      });
    }

    // Phase 2: Process scenes (parallel with bounded concurrency via p-queue)
    // SCENE_CONCURRENCY=1 reverts to sequential behavior (safety fallback)
    const progressPerScene = 70 / scenes.length;

    // Reset YouTube bot-blocked flag once per job (not per scene)
    resetYtBotBlocked();

    // Cross-scene dedup state for B-roll clip acquisition (shared, mutable)
    // Small race window with concurrency > 1 — worst case: occasional duplicate B-roll clip
    const usedClipIds = new Set<string>();
    const usedCategories: VisualCategory[] = [];

    // Pre-allocate results array to preserve scene order regardless of completion order
    const sceneResults: SceneResult[] = new Array(scenes.length);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sceneLogs: any[] = new Array(scenes.length);
    let completedScenes = 0;


    await Promise.all(
      scenes.map((scene, i) =>
        sceneQueue.add(async () => {
          await reportProgress({
            runId: job.runId,
            contentOutputId: job.contentOutputId,
            progress: 10 + Math.round(completedScenes * progressPerScene),
            stage: `Scene ${i + 1}/${scenes.length}: ${scene.id}`,
          });

          // Find highlight snippet for this scene (if any)
          const sceneHighlightSnippet = highlightSnippets.find(s => s.sceneIndex === i) || null;

          const { result, sceneLog, categories } = await processScene(
            scene, client, poller, workDir, job.runId,
            workerMode, sceneConfig, job.presenterConfig,
            usedClipIds, usedCategories, sceneHighlightSnippet,
          );

          // Assign by index to preserve scene order
          sceneResults[i] = result;
          sceneLogs[i] = sceneLog;

          // Accumulate visual categories for cross-scene continuity
          usedCategories.push(...categories);

          completedScenes++;
          await reportProgress({
            runId: job.runId,
            contentOutputId: job.contentOutputId,
            progress: 10 + Math.round(completedScenes * progressPerScene),
            stage: `Scene ${i + 1}/${scenes.length} complete`,
          });
        })
      )
    );

    // Add scene logs in order (after all scenes complete)
    for (const log of sceneLogs) {
      runLog.addScene(log);

    }

    // Phase 3: Assembly
    await reportProgress({
      runId: job.runId,
      contentOutputId: job.contentOutputId,
      progress: 80,
      stage: 'Assembling scenes...',
    });

    const stitchedPath = resolve(workDir, 'stitched_all_scenes.mp4');
    const composedPaths = sceneResults.map((r) => r.composedVideoPath);

    // Insert branded transition clips between scenes (feature-flagged, excludes kinetic)
    const transitionPath = getTransitionClipPath();
    const useTransitions = process.env.ENABLE_TRANSITION_CLIPS === 'true'
      && !!transitionPath
      && workerMode !== 'kinetic';

    if (useTransitions) {
      logger.info({ transitionPath, scenes: composedPaths.length }, 'Inserting transition clips');
      await video.insertTransitionClips(composedPaths, transitionPath, stitchedPath);
    } else {
      await video.concatCopy(composedPaths, stitchedPath);
    }

    const stitchedMeta = await video.probe(stitchedPath);
    const effectiveTransitionDuration = useTransitions ? getTransitionDuration() : 0;
    logger.info({ duration: stitchedMeta.duration, transitions: useTransitions }, 'Scenes stitched');

    // Phase 4: Captions (skip for kinetic — no dialogue)
    const remotionFrames = Math.ceil(stitchedMeta.duration * FPS);
    let finalPath: string;

    if (workerMode === 'kinetic') {
      // Kinetic mode: render text cards on top of Ken Burns backgrounds
      await reportProgress({
        runId: job.runId,
        contentOutputId: job.contentOutputId,
        progress: 85,
        stage: 'Rendering text cards...',
      });

      // Build text card items from scene instructions + timing
      const textCardItems: { headline: string; subtitle?: string; startFrame: number; endFrame: number }[] = [];
      let cumulativeOffset = 0;

      for (let i = 0; i < sceneResults.length; i++) {
        const scene = scenes[i];
        const result = sceneResults[i];

        if (scene.textCards && scene.textCards.length > 0) {
          const cardDuration = result.totalDurationSec / scene.textCards.length;
          for (let j = 0; j < scene.textCards.length; j++) {
            const startSec = cumulativeOffset + j * cardDuration;
            const endSec = startSec + cardDuration;
            textCardItems.push({
              headline: scene.textCards[j].headline,
              subtitle: scene.textCards[j].subtitle,
              startFrame: Math.round(startSec * FPS),
              endFrame: Math.round(endSec * FPS),
            });
          }
        }
        cumulativeOffset += result.totalDurationSec;
      }

      runLog.setAssembly({
        totalDurationSec: stitchedMeta.duration,
        captionCount: textCardItems.length,
        remotionFrames,
      });

      if (textCardItems.length > 0) {
        finalPath = resolve(workDir, 'final_with_textcards.mp4');
        await renderTextCards(
          {
            videoSrc: stitchedPath,
            fps: FPS,
            durationInFrames: remotionFrames,
            width: WIDTH,
            height: HEIGHT,
            textCards: textCardItems,
          },
          finalPath,
        );
      } else {
        // No text cards found — use stitched video as-is
        finalPath = stitchedPath;
        logger.warn('Kinetic mode but no textCards found — using raw background');
      }
    } else {
      // Check if any scene has overlayIntents (new MasterComposition system)
      const hasOverlayIntents = scenes.some((s) => s.overlayIntents && s.overlayIntents.length > 0);

      if (hasOverlayIntents) {
        // New path: MasterComposition with full overlay system
        await reportProgress({
          runId: job.runId,
          contentOutputId: job.contentOutputId,
          progress: 85,
          stage: 'Building visual effects...',
        });

        const elements = convertOverlayIntents(scenes, sceneResults, stitchedMeta.duration, FPS, effectiveTransitionDuration);

        runLog.setAssembly({
          totalDurationSec: stitchedMeta.duration,
          captionCount: elements.length,
          remotionFrames,
          transitionsEnabled: useTransitions,
          splitDialogueEnabled: process.env.ENABLE_SPLIT_DIALOGUE === 'true',
        });

        await reportProgress({
          runId: job.runId,
          contentOutputId: job.contentOutputId,
          progress: 88,
          stage: 'Rendering overlays...',
        });

        finalPath = resolve(workDir, 'final_with_overlays.mp4');
        await renderMasterOverlays(
          {
            videoSrc: stitchedPath,
            fps: FPS,
            durationInFrames: remotionFrames,
            width: WIDTH,
            height: HEIGHT,
            elements,
          },
          finalPath,
        );
      } else {
        // Fallback: old caption-only path (backward compat for storyboards without overlayIntents)
        await reportProgress({
          runId: job.runId,
          contentOutputId: job.contentOutputId,
          progress: 85,
          stage: 'Generating captions...',
        });

        const allOverlays: OverlayItem[] = [];
        let cumulativeOffset = 0;

        for (let idx = 0; idx < sceneResults.length; idx++) {
          const result = sceneResults[idx];
          const chunks = evenSpacingFallback(result.dialogue, result.totalDurationSec);
          const overlays = chunksToOverlayItems(chunks, cumulativeOffset, FPS);
          allOverlays.push(...overlays);
          cumulativeOffset += result.totalDurationSec;
          if (idx < sceneResults.length - 1) {
            cumulativeOffset += effectiveTransitionDuration;
          }
        }

        runLog.setAssembly({
          totalDurationSec: stitchedMeta.duration,
          captionCount: allOverlays.length,
          remotionFrames,
        });

        await reportProgress({
          runId: job.runId,
          contentOutputId: job.contentOutputId,
          progress: 88,
          stage: 'Rendering captions overlay...',
        });

        finalPath = resolve(workDir, 'final_with_captions.mp4');
        await renderOverlays(
          {
            videoSrc: stitchedPath,
            fps: FPS,
            durationInFrames: remotionFrames,
            width: WIDTH,
            height: HEIGHT,
            overlays: allOverlays,
          },
          finalPath,
        );
      }
    }

    // Phase 6: Upload final video
    await reportProgress({
      runId: job.runId,
      contentOutputId: job.contentOutputId,
      progress: 95,
      stage: 'Uploading final video...',
    });

    const videoUrl = await uploadToSupabase(
      finalPath,
      `runs/${job.runId}/final.mp4`,
      'video/mp4',
    );

    // Save run log before reporting completion
    runLog.setCompleted(videoUrl);
    const logUrl = await runLog.save();
    await logToSheets(runLog.getLog(), logUrl);

    // Done
    await reportCompletion({
      runId: job.runId,
      contentOutputId: job.contentOutputId,
      videoUrl,
    });

    logger.info({ runId: job.runId, videoUrl }, 'Job complete');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ runId: job.runId, error: message }, 'Job failed');

    // Save run log even on failure
    runLog.setFailed(message);
    const logUrl = await runLog.save();
    await logToSheets(runLog.getLog(), logUrl);

    await reportError({
      runId: job.runId,
      contentOutputId: job.contentOutputId,
      error: message,
    });
  } finally {
    // Cleanup temp files
    try {
      if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
    } catch {
      logger.warn({ workDir }, 'Failed to clean up work directory');
    }
    currentJob = null;
    processNextJob();
  }
}

function processNextJob(): void {
  if (currentJob || jobQueue.length === 0) return;
  const next = jobQueue.shift()!;
  processJob(next);
}

// ── Express Server ──────────────────────────────────────────────────

const app = express();
app.use(express.json({ limit: '10mb' }));

// Auth middleware
function authMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const auth = req.headers.authorization;
  if (!VIDEO_WORKER_SECRET || auth !== `Bearer ${VIDEO_WORKER_SECRET}`) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

// Health check
app.get('/health', (_req, res) => {
  const mem = process.memoryUsage();
  res.json({
    status: 'ok',
    currentJob: currentJob ? currentJob.runId : null,
    queueLength: jobQueue.length,
    sceneConcurrency: parseInt(process.env.SCENE_CONCURRENCY || '2', 10),
    memoryMB: Math.round(mem.rss / 1024 / 1024),
    heapUsedMB: Math.round(mem.heapUsed / 1024 / 1024),
    bundleCacheEnabled: process.env.ENABLE_BUNDLE_CACHE !== 'false',
    transitionClipsEnabled: process.env.ENABLE_TRANSITION_CLIPS === 'true',
    transitionClipReady: !!getTransitionClipPath(),
    splitDialogueEnabled: process.env.ENABLE_SPLIT_DIALOGUE === 'true',
    uptimeSec: Math.round(process.uptime()),
  });
});

// Submit job
app.post('/jobs', authMiddleware, (req, res) => {
  const job = req.body as WorkerJob;

  if (!job.runId || !job.contentOutputId || !job.videoStructure) {
    res.status(400).json({ error: 'Missing required fields: runId, contentOutputId, videoStructure' });
    return;
  }

  logger.info({ runId: job.runId, queueLength: jobQueue.length, workerMode: job.videoType?.worker_mode || 'presenter' }, 'Job received');

  jobQueue.push(job);
  processNextJob();

  res.json({ queued: true, position: jobQueue.length });
});

// Validate required env vars before starting
const REQUIRED_ENV_VARS = [
  'DASHSCOPE_API_KEY',
  'OPENROUTER_API_KEY',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_BUCKET',
  'A47_APP_URL',
  'VIDEO_WORKER_SECRET',
];

const missing = REQUIRED_ENV_VARS.filter((v) => !process.env[v]);
if (missing.length > 0) {
  logger.fatal({ missing }, 'Missing required environment variables');
  process.exit(1);
}

// Startup checks for B-roll clip acquisition
function checkYtDlp(): void {
  execFile('yt-dlp', ['--version'], (err: Error | null, stdout: string) => {
    if (err) {
      logger.warn('yt-dlp not found — YouTube clip acquisition will be skipped (T2I fallback only)');
    } else {
      logger.info({ version: stdout.trim() }, 'yt-dlp available');
    }
  });
}

function checkWhisper(): void {
  const whisperPath = process.env.WHISPER_PATH || '/opt/whisper.cpp/whisper-cli';
  execFile(whisperPath, ['--help'], (err: Error | null) => {
    if (err) {
      logger.warn({ whisperPath }, 'whisper.cpp not found — captions will use even-spacing fallback');
    } else {
      logger.info({ whisperPath }, 'whisper.cpp available');
    }
  });
}

if (!process.env.PEXELS_API_KEY) {
  logger.warn('PEXELS_API_KEY not set — Pexels clip acquisition will be skipped');
}

if (process.env.YT_PROXY_URL && process.env.YT_PROXY_SECRET) {
  logger.info({ url: process.env.YT_PROXY_URL }, 'YT_PROXY configured — YouTube search+download via GCP proxy');
} else {
  logger.warn('YT_PROXY not configured — YouTube clips disabled, using Pexels as primary');
}

if (process.env.STORYBLOCKS_API_KEY && process.env.STORYBLOCKS_PROJECT_ID && process.env.STORYBLOCKS_USER_ID) {
  logger.info('Storyblocks configured — stock footage search available');
} else {
  logger.warn('Storyblocks not configured — set STORYBLOCKS_API_KEY, STORYBLOCKS_PROJECT_ID, STORYBLOCKS_USER_ID to enable');
}

if (process.env.ENABLE_MULTI_ORIENTATION_BROLL === 'true') {
  logger.info('Multi-orientation B-roll ENABLED — searching both vertical and horizontal clips');
} else {
  logger.info('Multi-orientation B-roll DISABLED — vertical clips only (set ENABLE_MULTI_ORIENTATION_BROLL=true to enable)');
}

const cookiesPath = process.env.YOUTUBE_COOKIES_PATH || '/opt/a47-video-worker/cookies.txt';
if (!existsSync(cookiesPath)) {
  logger.warn({ cookiesPath }, 'cookies.txt not found — YouTube may be blocked by bot detection');
}

checkYtDlp();
checkWhisper();
logConcurrencyConfig();

// Pre-warm Remotion bundle cache (non-blocking)
warmupBundle().catch((err) => {
  logger.warn({ err: (err as Error).message }, 'Remotion bundle warmup failed — will bundle on first render');
});

// Pre-warm transition clip cache (non-blocking, feature-flagged)
if (process.env.ENABLE_TRANSITION_CLIPS === 'true') {
  warmupTransitionClip().catch((err) => {
    logger.warn({ err: (err as Error).message }, 'Transition clip warmup failed — transitions will be skipped');
  });
} else {
  logger.info('Transition clips DISABLED (set ENABLE_TRANSITION_CLIPS=true to enable)');
}


app.listen(PORT, () => {
  logger.info({ port: PORT }, 'Video worker ready');
});
