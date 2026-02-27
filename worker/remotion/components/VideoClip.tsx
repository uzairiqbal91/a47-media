import React from 'react';
import {
  AbsoluteFill,
  OffthreadVideo,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  interpolate,
} from 'remotion';

export interface VideoClipProps {
  /** Filename relative to Remotion publicDir (e.g. "s0_broll_0.mp4") */
  clipPath: string;
  /** Dark overlay opacity for text readability. Default 0 (overlays handled separately). */
  overlayOpacity?: number;
  /** Slow Ken Burns zoom on background layer. Default false (safe inside Sequence). */
  kenBurns?: boolean;
  /** Foreground audio volume 0–1. Default 0 (audio baked via FFmpeg). */
  volume?: number;
}

/**
 * B-roll clip with blurred background fill for landscape videos.
 *
 * Three-layer layout so landscape (16:9) clips inside a portrait (9:16) frame
 * are never cropped:
 *   Background — blurred cover, fills letterbox bars, optional Ken Burns zoom
 *   Foreground — objectFit:contain (no crop, centred)
 *   Overlay   — optional dark tint for caption readability
 *
 * Portrait clips are unaffected — contain already fills the frame, so the
 * blur layer is hidden behind the foreground.
 */
export const VideoClip: React.FC<VideoClipProps> = ({
  clipPath,
  overlayOpacity = 0,
  kenBurns = false,
  volume = 0,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();

  // Ken Burns: slow zoom 1.0 → 1.15, background container only.
  // Multiplied by 1.15 so blur edge halos never reach the frame border.
  const kenBurnsScale = kenBurns
    ? interpolate(frame, [0, durationInFrames], [1.0, 1.15], {
        extrapolateRight: 'clamp',
      })
    : 1;
  const bgScale = kenBurnsScale * 1.15;

  const src = staticFile(clipPath);

  return (
    <AbsoluteFill>
      {/* Layer 1: Background — blurred cover, fills letterbox bars */}
      <AbsoluteFill
        style={{
          filter: 'blur(30px)',
          transform: `scale(${bgScale})`,
          overflow: 'hidden',
        }}
      >
        <OffthreadVideo
          src={src}
          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          muted
        />
      </AbsoluteFill>

      {/* Layer 2: Foreground — contained, no crop */}
      <AbsoluteFill>
        <OffthreadVideo
          src={src}
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
          volume={volume}
        />
      </AbsoluteFill>

      {/* Layer 3: Dark overlay for text readability */}
      {overlayOpacity > 0 && (
        <AbsoluteFill
          style={{ backgroundColor: `rgba(0, 0, 0, ${overlayOpacity})` }}
        />
      )}
    </AbsoluteFill>
  );
};
