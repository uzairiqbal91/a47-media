import path from 'path';
import { copyFileSync, mkdirSync, rmSync, existsSync } from 'fs';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import type { OverlayItem } from './TextOverlay.js';
import type { TextCardItem } from './TextCard.js';
import { logger } from '../logger.js';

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
  const entryPoint = path.resolve(
    decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
    'index.tsx',
  );

  const publicDir = path.resolve(path.dirname(entryPoint), '.public-tmp');
  if (!existsSync(publicDir)) mkdirSync(publicDir, { recursive: true });

  const videoFilename = 'source-video.mp4';
  const publicVideoPath = path.join(publicDir, videoFilename);
  copyFileSync(config.videoSrc, publicVideoPath);

  logger.info('Remotion: Bundling...');
  const bundleLocation = await bundle({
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
    'Remotion: Rendering...',
  );

  await renderMedia({
    composition,
    serveUrl: bundleLocation,
    codec: 'h264',
    outputLocation: outputPath,
    inputProps,
    crf: 18,
    onProgress: ({ progress }) => {
      const pct = Math.round(progress * 100);
      if (pct % 20 === 0) {
        logger.info({ pct }, 'Remotion render progress');
      }
      onProgress?.(pct);
    },
  });

  rmSync(publicDir, { recursive: true, force: true });

  logger.info({ outputPath }, 'Remotion: Done');
  return outputPath;
}

export async function renderTextCards(
  config: TextCardConfig,
  outputPath: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  const entryPoint = path.resolve(
    decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
    'index.tsx',
  );

  const publicDir = path.resolve(path.dirname(entryPoint), '.public-tmp');
  if (!existsSync(publicDir)) mkdirSync(publicDir, { recursive: true });

  const videoFilename = 'source-video.mp4';
  const publicVideoPath = path.join(publicDir, videoFilename);
  copyFileSync(config.videoSrc, publicVideoPath);

  logger.info('Remotion (TextCard): Bundling...');
  const bundleLocation = await bundle({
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
    'Remotion (TextCard): Rendering...',
  );

  await renderMedia({
    composition,
    serveUrl: bundleLocation,
    codec: 'h264',
    outputLocation: outputPath,
    inputProps,
    crf: 18,
    onProgress: ({ progress }) => {
      const pct = Math.round(progress * 100);
      if (pct % 20 === 0) {
        logger.info({ pct }, 'Remotion TextCard render progress');
      }
      onProgress?.(pct);
    },
  });

  rmSync(publicDir, { recursive: true, force: true });

  logger.info({ outputPath }, 'Remotion (TextCard): Done');
  return outputPath;
}

// ── MasterComposition Render (full overlay system) ──────────────────

export interface MasterOverlayConfig {
  videoSrc: string;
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
  const entryPoint = path.resolve(
    decodeURIComponent(path.dirname(new URL(import.meta.url).pathname)),
    'index.tsx',
  );

  const publicDir = path.resolve(path.dirname(entryPoint), '.public-tmp');
  if (!existsSync(publicDir)) mkdirSync(publicDir, { recursive: true });

  const videoFilename = 'source-video.mp4';
  const publicVideoPath = path.join(publicDir, videoFilename);
  copyFileSync(config.videoSrc, publicVideoPath);

  logger.info('Remotion (Master): Bundling...');
  const bundleLocation = await bundle({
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

  const inputProps = {
    videoSrc: videoFilename,
    elements: config.elements,
  };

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
    { frames: config.durationInFrames, elements: config.elements.length },
    'Remotion (Master): Rendering...',
  );

  await renderMedia({
    composition,
    serveUrl: bundleLocation,
    codec: 'h264',
    outputLocation: outputPath,
    inputProps,
    crf: 18,
    onProgress: ({ progress }) => {
      const pct = Math.round(progress * 100);
      if (pct % 20 === 0) {
        logger.info({ pct }, 'Remotion Master render progress');
      }
      onProgress?.(pct);
    },
  });

  rmSync(publicDir, { recursive: true, force: true });

  logger.info({ outputPath }, 'Remotion (Master): Done');
  return outputPath;
}
