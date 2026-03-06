/**
 * Concurrency Control Module
 *
 * Manages parallel scene processing with bounded concurrency.
 * Dependencies: p-queue (ESM), async-mutex
 * Install: npm install p-queue async-mutex
 *
 * Feature flags:
 * - SCENE_CONCURRENCY: max concurrent scenes (default: 2, set to 1 for sequential)
 * - DASHSCOPE_CONCURRENCY: max concurrent DashScope API calls (default: 4)
 */

import PQueue from 'p-queue';
import { Mutex } from 'async-mutex';
import { logger } from './logger.js';

// Scene processing: 2 concurrent (TTS + B-roll are I/O-bound, overlap while waiting)
export const sceneQueue: InstanceType<typeof PQueue> = new PQueue({
  concurrency: parseInt(process.env.SCENE_CONCURRENCY || '2', 10),
});

// Remotion rendering: 1 at a time (CPU-bound, Chromium headless ~500-1500MB)
export const renderMutex = new Mutex();

// DashScope rate limiter: 4 concurrent (TTS + T2I combined across all jobs)
export const dashscopeQueue: InstanceType<typeof PQueue> = new PQueue({
  concurrency: parseInt(process.env.DASHSCOPE_CONCURRENCY || '4', 10),
});

// Log concurrency config at startup
export function logConcurrencyConfig(): void {
  logger.info({
    sceneConcurrency: sceneQueue.concurrency,
    dashscopeConcurrency: dashscopeQueue.concurrency,
    renderMutex: 'exclusive (1)',
  }, 'Concurrency configuration');
}
