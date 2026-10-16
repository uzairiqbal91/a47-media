/**
 * ENG-1322 (Andre, 15 Oct) — the space around a video shown whole is filled with a blurred, zoomed,
 * slightly dimmed copy of the same video (the common Instagram/TikTok look), never a flat colour or
 * black bars. One filter for every compositor: style pages, reels, montages and roundups.
 */

/**
 * The ffmpeg steps that take `input` (a video label), lay it whole and centred in a W×H frame over a
 * blurred copy of itself, and end on `[out]`. Labels are made unique with `prefix`. PURE.
 */
export function blurGroundSteps(input: string, width: number, height: number, prefix: string, out: string): string[] {
  // The blur runs on a small copy (an eighth of the frame), then scales back up: soft, and cheap.
  const smallW = Math.max(2, Math.round(width / 8) * 2)
  const smallH = Math.max(2, Math.round(height / 8) * 2)
  return [
    `${input}split[${prefix}f][${prefix}g]`,
    // Straight to the small size (review of #1727: covering the full frame first upscaled a 16:9 clip
    // to ~3400×1920 every frame, doubling render time).
    `[${prefix}g]scale=${smallW}:${smallH}:force_original_aspect_ratio=increase,crop=${smallW}:${smallH},gblur=sigma=6,eq=brightness=-0.06,scale=${width}:${height},setsar=1[${prefix}bg]`,
    `[${prefix}f]scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,setsar=1[${prefix}fg]`,
    `[${prefix}bg][${prefix}fg]overlay=(W-w)/2:(H-h)/2${out}`,
  ]
}
