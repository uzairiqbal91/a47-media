/** Shown when the video was asked to match its reference clip (`duration: -1`) and its real length is not saved yet. */
export const CLIP_LENGTH_LABEL = 'Clip length'

/**
 * The length chip for an AI video (ENG-1730): the saved length, else the requested one. A `-1`
 * request ("match the clip", sent by a Seedance edit retry or a video extend) is never printed.
 */
export function videoLengthLabel(
  video: { duration_sec?: number | null; options?: { duration?: unknown } | null },
  unit: 's' | ' s' = 's',
): string | null {
  if (typeof video.duration_sec === 'number' && video.duration_sec > 0) return `${Math.round(video.duration_sec)}${unit}`
  const requested = video.options?.duration
  if (requested === -1) return CLIP_LENGTH_LABEL
  return typeof requested === 'number' && Number.isFinite(requested) && requested > 0 ? `${Math.round(requested)}${unit}` : null
}
