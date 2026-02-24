import type { WordChunk, OverlayItem } from '../types.js';

/**
 * Even-spacing fallback for word-level timestamps.
 * Splits dialogue into N-word chunks distributed evenly across the duration.
 * Used because Paraformer-v2 STT is Beijing-only (not available on intl endpoint).
 */
export function evenSpacingFallback(dialogue: string, durationSec: number): WordChunk[] {
  const words = dialogue.split(/\s+/).filter(Boolean);
  const chunkSize = 4;
  const chunks: WordChunk[] = [];

  const wordGroups: string[] = [];
  for (let i = 0; i < words.length; i += chunkSize) {
    wordGroups.push(words.slice(i, i + chunkSize).join(' '));
  }

  const chunkDurationMs = (durationSec * 1000) / wordGroups.length;

  for (let i = 0; i < wordGroups.length; i++) {
    chunks.push({
      text: wordGroups[i],
      startMs: Math.round(i * chunkDurationMs),
      endMs: Math.round((i + 1) * chunkDurationMs),
    });
  }

  return chunks;
}

/**
 * Convert word chunks to Remotion overlay items with scene offset.
 */
export function chunksToOverlayItems(
  chunks: WordChunk[],
  sceneOffsetSec: number,
  fps: number,
): OverlayItem[] {
  return chunks.map((chunk) => ({
    text: chunk.text,
    startFrame: Math.round((sceneOffsetSec + chunk.startMs / 1000) * fps),
    endFrame: Math.round((sceneOffsetSec + chunk.endMs / 1000) * fps) - 1,
    position: 'bottom' as const,
    fontSize: 42,
    animation: 'none' as const,
  }));
}
