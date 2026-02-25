/**
 * Timing Orchestrator
 *
 * Probes actual scene durations after composition and provides
 * corrected cumulative offsets for overlay/caption frame calculation.
 * Falls back to calculated durations if probing fails.
 */

import { logger } from './logger.js';
import type { SceneResult, WordChunk } from './types.js';

export interface MasterTimeline {
  /** Corrected cumulative offset for each scene (seconds) */
  sceneOffsets: number[];
  /** Total video duration from stitched file probe */
  totalDurationSec: number;
}

/**
 * Build master timeline from probed scene durations.
 * Uses probed totalDurationSec from SceneResult (already measured by scene-processor).
 */
export function buildMasterTimeline(
  sceneResults: SceneResult[],
  stitchedDurationSec: number,
): MasterTimeline {
  const sceneOffsets: number[] = [];
  let cumulative = 0;

  const sumOfScenes = sceneResults.reduce((s, r) => s + r.totalDurationSec, 0);
  const stitchDrift = Math.abs(stitchedDurationSec - sumOfScenes);

  if (stitchDrift > 0.1) {
    logger.warn(
      { stitchedDurationSec, sumOfScenes, driftMs: Math.round(stitchDrift * 1000) },
      'Stitch duration differs from sum of scenes — using probed scene durations',
    );
  }

  for (const result of sceneResults) {
    sceneOffsets.push(cumulative);
    cumulative += result.totalDurationSec;
  }

  logger.info(
    { sceneCount: sceneResults.length, totalDuration: cumulative, stitchDriftMs: Math.round(stitchDrift * 1000) },
    'Master timeline built',
  );

  return { sceneOffsets, totalDurationSec: stitchedDurationSec };
}

/**
 * Get word chunks for a scene — whisper timestamps if available, else even-spacing.
 */
export function getSceneWordChunks(
  result: SceneResult,
  fallbackFn: (dialogue: string, durationSec: number) => WordChunk[],
): { chunks: WordChunk[]; source: 'whisper' | 'even-spacing' } {
  if (result.wordTimestamps && result.wordTimestamps.length > 0) {
    return { chunks: result.wordTimestamps, source: 'whisper' };
  }
  return { chunks: fallbackFn(result.dialogue, result.totalDurationSec), source: 'even-spacing' };
}
