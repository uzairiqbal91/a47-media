/**
 * Camera movement previews (Video V05 · ENG-874): one tile per CAMERA_VOCAB move.
 *
 * `camera-previews.json` is written by `npm run studio:camera-previews`
 * (scripts/studio/camera-previews.mjs), which turns Fish's A47 clips into
 *   public/studio/camera/<key>.webp   a looping animated WebP, 336 × 288
 *   public/studio/camera/<key>.jpg    its first frame, the still
 * Until a move has a clip, `animated` is null and the tile shows the still (the Figma stand-ins).
 */

import manifest from './camera-previews.json'

export interface CameraPreview {
  /** Always present: the poster, and what reduced motion shows. */
  still: string
  /** The looping WebP, or null while the clip isn't made yet. */
  animated: string | null
}

const PREVIEWS: Record<string, CameraPreview> = manifest

/** The preview for a CAMERA_VOCAB key, or null for a key with no tile art (e.g. `static`). */
export function cameraPreview(key: string): CameraPreview | null {
  return PREVIEWS[key] ?? null
}
