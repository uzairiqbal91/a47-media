import 'dotenv/config';
import express from 'express';
import { resolve } from 'node:path';
import { mkdirSync, existsSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { WorkerJob, SceneResult, SceneInstruction, OverlayItem, OverlayIntent, VideoWorkerMode } from './types.js';
import { DashScopeClient } from './pipeline/dashscope-client.js';
import { TaskPoller } from './pipeline/task-poller.js';
import { expandStoryboard } from './script-expander.js';
import { processScene } from './scene-processor.js';
import { reportProgress, reportCompletion, reportError } from './progress-reporter.js';
import { uploadToSupabase } from './pipeline/upload.js';
import { evenSpacingFallback, chunksToOverlayItems } from './pipeline/captions.js';
import { renderOverlays, renderTextCards, renderMasterOverlays } from './remotion/render.js';
import { RunLogger } from './run-logger.js';
import { logToSheets } from './sheets-logger.js';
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
        // Build word chunks from actual dialogue + TTS duration
        const chunks = evenSpacingFallback(result.dialogue, result.totalDurationSec);
        const captionChunks = chunks.map((c) => ({
          text: c.text,
          startFrame: Math.round((cumulativeOffset + c.startMs / 1000) * fps),
          endFrame: Math.round((cumulativeOffset + c.endMs / 1000) * fps) - 1,
        }));
        elements.push({
          type: 'caption',
          chunks: captionChunks,
          style: intent.style,
          highlightColor: intent.highlightColor,
          fontSize: intent.fontSize,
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

    cumulativeOffset += result.totalDurationSec;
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
      newsContentPreview: job.newsContent.slice(0, 500),
      lensMarkdownPreview: job.lensMarkdown.slice(0, 500),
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
    const sceneConfig = job.videoType?.scene_config || {};

    const { scenes, expansionLog } = await expandStoryboard({
      videoStructure: job.videoStructure,
      newsTitle: job.newsTitle,
      newsContent: job.newsContent,
      lensMarkdown: job.lensMarkdown,
      durationSec: job.durationSec,
      selectedAngle: job.selectedAngle || null,
      videoType: job.videoType || undefined,
    });

    runLog.setScriptExpansion(expansionLog);
    logger.info({ sceneCount: scenes.length, workerMode }, 'Storyboard expanded');

    // Phase 2: Process each scene
    const sceneResults: SceneResult[] = [];
    const progressPerScene = 70 / scenes.length;

    for (let i = 0; i < scenes.length; i++) {
      const baseProgress = 10 + Math.round(i * progressPerScene);

      await reportProgress({
        runId: job.runId,
        contentOutputId: job.contentOutputId,
        progress: baseProgress,
        stage: `Scene ${i + 1}/${scenes.length}: ${scenes[i].id}`,
      });

      const { result, sceneLog } = await processScene(scenes[i], client, poller, workDir, job.runId, workerMode, sceneConfig);
      sceneResults.push(result);
      runLog.addScene(sceneLog);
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
    await video.concatCopy(composedPaths, stitchedPath);

    const stitchedMeta = await video.probe(stitchedPath);
    logger.info({ duration: stitchedMeta.duration }, 'Scenes stitched');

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

        const elements = convertOverlayIntents(scenes, sceneResults, stitchedMeta.duration, FPS);

        runLog.setAssembly({
          totalDurationSec: stitchedMeta.duration,
          captionCount: elements.length,
          remotionFrames,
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

        for (const result of sceneResults) {
          const chunks = evenSpacingFallback(result.dialogue, result.totalDurationSec);
          const overlays = chunksToOverlayItems(chunks, cumulativeOffset, FPS);
          allOverlays.push(...overlays);
          cumulativeOffset += result.totalDurationSec;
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
  res.json({
    status: 'ok',
    currentJob: currentJob ? currentJob.runId : null,
    queueLength: jobQueue.length,
  });
});

// Extract frames from a YouTube video
app.post('/extract-frames', authMiddleware, async (req, res) => {
  const { url, interval = 10 } = req.body as { url: string; interval?: number };

  if (!url) {
    res.status(400).json({ error: 'Missing required field: url' });
    return;
  }

  const workDir = resolve('/tmp', `yt-frames-${Date.now()}`);
  const execAsync = promisify(execFile);

  try {
    mkdirSync(workDir, { recursive: true });

    // 1. Download video with yt-dlp (best quality ≤720p for speed)
    const videoPath = resolve(workDir, 'video.mp4');
    logger.info({ url }, 'Downloading YouTube video for frame extraction');

    await execAsync('yt-dlp', [
      '-f', 'bestvideo[height<=720]+bestaudio/best[height<=720]',
      '--merge-output-format', 'mp4',
      '-o', videoPath,
      '--no-playlist',
      '--max-filesize', '500M',
      url,
    ], { timeout: 120_000 });

    // 2. Get metadata from yt-dlp
    const { stdout: metaJson } = await execAsync('yt-dlp', [
      '--dump-json',
      '--no-download',
      url,
    ], { timeout: 30_000 });

    const meta = JSON.parse(metaJson);

    // 3. Extract frames with ffmpeg at specified interval
    const framesDir = resolve(workDir, 'frames');
    mkdirSync(framesDir, { recursive: true });

    await execAsync('ffmpeg', [
      '-i', videoPath,
      '-vf', `fps=1/${interval},scale=640:-1`,
      '-q:v', '3',
      '-f', 'image2',
      resolve(framesDir, 'frame_%04d.jpg'),
    ], { timeout: 120_000 });

    // 4. Read frames as base64
    const frameFiles = readdirSync(framesDir)
      .filter((f) => f.endsWith('.jpg'))
      .sort();

    const frames = frameFiles.map((f, i) => ({
      timestamp: i * interval,
      base64: readFileSync(resolve(framesDir, f)).toString('base64'),
    }));

    logger.info({ frameCount: frames.length, duration: meta.duration }, 'Frames extracted');

    res.json({
      frames,
      metadata: {
        title: meta.title || '',
        channel: meta.channel || meta.uploader || '',
        duration: meta.duration || 0,
        resolution: meta.resolution || `${meta.width || 0}x${meta.height || 0}`,
        thumbnail: meta.thumbnail || '',
        upload_date: meta.upload_date || '',
        view_count: meta.view_count || 0,
        description: (meta.description || '').slice(0, 2000),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ url, error: message }, 'Frame extraction failed');
    res.status(500).json({ error: `Frame extraction failed: ${message}` });
  } finally {
    try {
      if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
    } catch {
      logger.warn({ workDir }, 'Failed to clean up frame extraction work directory');
    }
  }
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

app.listen(PORT, () => {
  logger.info({ port: PORT }, 'Video worker ready');
});
