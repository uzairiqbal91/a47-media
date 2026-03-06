import path from 'path';
import { copyFileSync, mkdirSync, rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import type { OverlayItem } from './TextOverlay.js';
import type { TextCardItem } from './TextCard.js';
import { logger } from '../logger.js';
import { getCachedBundle, getStablePublicDir, getBundlePublicDir } from './bundle-cache.js';
import { renderMutex } from '../concurrency.js';

const BUNDLE_CACHE_ENABLED = process.env.ENABLE_BUNDLE_CACHE !== 'false';

export interface OverlayConfig {
  videoSrc: string;
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
  overlays: OverlayItem[];
}

export interface TextCardConfig {
  videoSrc: string;
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
  textCards: TextCardItem[];
}

export async function renderOverlays(
  config: OverlayConfig,
  outputPath: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  // Per-render UUID directory to avoid file collisions between parallel renders
  const renderId = randomUUID().slice(0, 8);
  const basePublicDir = BUNDLE_CACHE_ENABLED
    ? await getBundlePublicDir()
    : path.resolve(decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)), '.public-tmp');
  const publicDir = BUNDLE_CACHE_ENABLED
    ? path.join(basePublicDir, `render-${renderId}`)
    : basePublicDir;
  mkdirSync(publicDir, { recursive: true });

  const videoFile = `source-video-${renderId}.mp4`;
  copyFileSync(config.videoSrc, path.join(publicDir, videoFile));
  // Remotion staticFile() resolves relative to bundle's public/ dir
  const videoFilename = BUNDLE_CACHE_ENABLED ? `render-${renderId}/${videoFile}` : videoFile;

  let bundleLocation: string;
  if (BUNDLE_CACHE_ENABLED) {
    bundleLocation = await getCachedBundle();
  } else {
    const entryPoint = path.resolve(
      decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
      'index.tsx',
    );
    logger.info('Remotion: Bundling (cache disabled)...');
    bundleLocation = await bundle({
      entryPoint,
      publicDir,
      webpackOverride: (webpackConfig) => ({
        ...webpackConfig,
        resolve: {
          ...webpackConfig.resolve,
          extensionAlias: {
            '.js': ['.tsx', '.ts', '.jsx', '.js'],
            '.mjs': ['.mts', '.mjs'],
            ...webpackConfig.resolve?.extensionAlias,
          },
        },
      }),
    });
  }

  const inputProps = {
    videoSrc: videoFilename,
    overlays: config.overlays,
  };

  logger.info('Remotion: Selecting composition...');
  const composition = await selectComposition({
    serveUrl: bundleLocation,
    id: 'OverlayComposition',
    inputProps,
  });

  composition.durationInFrames = config.durationInFrames;
  composition.fps = config.fps;
  composition.width = config.width;
  composition.height = config.height;

  logger.info(
    { frames: config.durationInFrames, seconds: (config.durationInFrames / config.fps).toFixed(1) },
    'Remotion: Rendering (waiting for mutex)...',
  );

  // Mutex ensures only 1 Chromium render at a time (CPU-bound, ~500-1500MB RAM)
  await renderMutex.runExclusive(async () => {
    logger.info('Remotion: Mutex acquired, rendering...');
    await renderMedia({
      composition,
      serveUrl: bundleLocation,
      codec: 'h264',
      outputLocation: outputPath,
      inputProps,
      crf: 18,
      concurrency: 1,
      onProgress: ({ progress }) => {
        const pct = Math.round(progress * 100);
        if (pct % 20 === 0) {
          logger.info({ pct }, 'Remotion render progress');
        }
        onProgress?.(pct);
      },
    });
  });

  // Clean up per-render files only (not the stable public dir)
  try { rmSync(publicDir, { recursive: true, force: true }); } catch { /* ignore */ }

  logger.info({ outputPath }, 'Remotion: Done');
  return outputPath;
}

export async function renderTextCards(
  config: TextCardConfig,
  outputPath: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  const renderId = randomUUID().slice(0, 8);
  const basePublicDir = BUNDLE_CACHE_ENABLED
    ? await getBundlePublicDir()
    : path.resolve(decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)), '.public-tmp');
  const publicDir = BUNDLE_CACHE_ENABLED
    ? path.join(basePublicDir, `render-${renderId}`)
    : basePublicDir;
  mkdirSync(publicDir, { recursive: true });

  const videoFile = `source-video-${renderId}.mp4`;
  copyFileSync(config.videoSrc, path.join(publicDir, videoFile));
  const videoFilename = BUNDLE_CACHE_ENABLED ? `render-${renderId}/${videoFile}` : videoFile;

  let bundleLocation: string;
  if (BUNDLE_CACHE_ENABLED) {
    bundleLocation = await getCachedBundle();
  } else {
    const entryPoint = path.resolve(
      decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
      'index.tsx',
    );
    logger.info('Remotion (TextCard): Bundling (cache disabled)...');
    bundleLocation = await bundle({
      entryPoint,
      publicDir,
      webpackOverride: (webpackConfig) => ({
        ...webpackConfig,
        resolve: {
          ...webpackConfig.resolve,
          extensionAlias: {
            '.js': ['.tsx', '.ts', '.jsx', '.js'],
            '.mjs': ['.mts', '.mjs'],
            ...webpackConfig.resolve?.extensionAlias,
          },
        },
      }),
    });
  }

  const inputProps = {
    videoSrc: videoFilename,
    textCards: config.textCards,
  };

  logger.info('Remotion (TextCard): Selecting composition...');
  const composition = await selectComposition({
    serveUrl: bundleLocation,
    id: 'TextCardComposition',
    inputProps,
  });

  composition.durationInFrames = config.durationInFrames;
  composition.fps = config.fps;
  composition.width = config.width;
  composition.height = config.height;

  logger.info(
    { frames: config.durationInFrames, cards: config.textCards.length },
    'Remotion (TextCard): Rendering (waiting for mutex)...',
  );

  await renderMutex.runExclusive(async () => {
    logger.info('Remotion (TextCard): Mutex acquired, rendering...');
    await renderMedia({
      composition,
      serveUrl: bundleLocation,
      codec: 'h264',
      outputLocation: outputPath,
      inputProps,
      crf: 18,
      concurrency: 1,
      onProgress: ({ progress }) => {
        const pct = Math.round(progress * 100);
        if (pct % 20 === 0) {
          logger.info({ pct }, 'Remotion TextCard render progress');
        }
        onProgress?.(pct);
      },
    });
  });

  try { rmSync(publicDir, { recursive: true, force: true }); } catch { /* ignore */ }

  logger.info({ outputPath }, 'Remotion (TextCard): Done');
  return outputPath;
}

// ── MasterComposition Render (full overlay system) ──────────────────

interface SegmentInput {
  type: 'oncam' | 'broll';
  clipPath: string;         // absolute path on disk (converted to filename for Remotion)
  durationInFrames: number;
  startFrame: number;
  isHorizontal?: boolean;
}

export interface MasterOverlayConfig {
  videoSrc?: string;           // Legacy: single pre-stitched video
  segments?: SegmentInput[];   // New: individual clip timeline
  fps: number;
  durationInFrames: number;
  width: number;
  height: number;
  elements: unknown[];
}

export async function renderMasterOverlays(
  config: MasterOverlayConfig,
  outputPath: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  const renderId = randomUUID().slice(0, 8);
  const basePublicDir = BUNDLE_CACHE_ENABLED
    ? await getBundlePublicDir()
    : path.resolve(decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)), '.public-tmp');
  const publicDir = BUNDLE_CACHE_ENABLED
    ? path.join(basePublicDir, `render-${renderId}`)
    : basePublicDir;
  mkdirSync(publicDir, { recursive: true });

  // Prefix for Remotion's staticFile() — includes subdirectory when cache is enabled
  const staticPrefix = BUNDLE_CACHE_ENABLED ? `render-${renderId}/` : '';

  // Copy video assets to publicDir for Remotion's staticFile()
  let videoFilename: string | undefined;
  let remotionSegments: SegmentInput[] | undefined;

  if (config.segments && config.segments.length > 0) {
    // New path: copy each segment clip to publicDir with unique filenames
    remotionSegments = config.segments.map((seg, i) => {
      const filename = `seg_${renderId}_${i}_${path.basename(seg.clipPath)}`;
      copyFileSync(seg.clipPath, path.join(publicDir, filename));
      return { ...seg, clipPath: `${staticPrefix}${filename}` };
    });
    logger.info({ segmentCount: remotionSegments.length }, 'Remotion (Master): Copied segment clips to publicDir');
  } else if (config.videoSrc) {
    // Legacy path: single pre-stitched video
    const videoFile = `source-video-${renderId}.mp4`;
    copyFileSync(config.videoSrc, path.join(publicDir, videoFile));
    videoFilename = `${staticPrefix}${videoFile}`;
  }

  let bundleLocation: string;
  if (BUNDLE_CACHE_ENABLED) {
    bundleLocation = await getCachedBundle();
  } else {
    const entryPoint = path.resolve(
      decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
      'index.tsx',
    );
    logger.info('Remotion (Master): Bundling (cache disabled)...');
    bundleLocation = await bundle({
      entryPoint,
      publicDir,
      webpackOverride: (webpackConfig) => ({
        ...webpackConfig,
        resolve: {
          ...webpackConfig.resolve,
          extensionAlias: {
            '.js': ['.tsx', '.ts', '.jsx', '.js'],
            '.mjs': ['.mts', '.mjs'],
            ...webpackConfig.resolve?.extensionAlias,
          },
        },
      }),
    });
  }

  const inputProps: Record<string, unknown> = {
    elements: config.elements,
  };
  if (remotionSegments) {
    inputProps.segments = remotionSegments;
  } else if (videoFilename) {
    inputProps.videoSrc = videoFilename;
  }

  logger.info('Remotion (Master): Selecting composition...');
  const composition = await selectComposition({
    serveUrl: bundleLocation,
    id: 'MasterComposition',
    inputProps,
  });

  composition.durationInFrames = config.durationInFrames;
  composition.fps = config.fps;
  composition.width = config.width;
  composition.height = config.height;

  logger.info(
    { frames: config.durationInFrames, elements: (config.elements as unknown[]).length, segments: remotionSegments?.length ?? 0 },
    'Remotion (Master): Rendering (waiting for mutex)...',
  );

  await renderMutex.runExclusive(async () => {
    logger.info('Remotion (Master): Mutex acquired, rendering...');
    await renderMedia({
      composition,
      serveUrl: bundleLocation,
      codec: 'h264',
      outputLocation: outputPath,
      inputProps,
      crf: 18,
      concurrency: 1,
      onProgress: ({ progress }) => {
        const pct = Math.round(progress * 100);
        if (pct % 20 === 0) {
          logger.info({ pct }, 'Remotion Master render progress');
        }
        onProgress?.(pct);
      },
    });
  });

  try { rmSync(publicDir, { recursive: true, force: true }); } catch { /* ignore */ }

  logger.info({ outputPath }, 'Remotion (Master): Done');
  return outputPath;
}
