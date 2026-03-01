import React from 'react';
import { AbsoluteFill, OffthreadVideo, Sequence, staticFile } from 'remotion';
import { VideoClip } from './components/VideoClip.js';
import { LowerThird } from './components/LowerThird.js';
import type { LowerThirdProps } from './components/LowerThird.js';
import { TitleCard } from './components/TitleCard.js';
import type { TitleCardProps } from './components/TitleCard.js';
import { TikTokCaption } from './components/TikTokCaption.js';
import type { TikTokCaptionProps } from './components/TikTokCaption.js';
import { DataCard } from './components/DataCard.js';
import type { DataCardProps } from './components/DataCard.js';
import { LogoBug } from './components/LogoBug.js';
import type { LogoBugProps } from './components/LogoBug.js';
import { LottieOverlay } from './LottieOverlay.js';
import type { LottieOverlayItem } from './LottieOverlay.js';

// ── Unified Overlay Element Types ───────────────────────────────────────

export type OverlayElement =
  | ({ type: 'lower-third' } & LowerThirdProps)
  | ({ type: 'title-card' } & TitleCardProps)
  | ({ type: 'caption' } & TikTokCaptionProps)
  | ({ type: 'data-card' } & DataCardProps)
  | ({ type: 'logo-bug' } & LogoBugProps)
  | ({ type: 'lottie' } & { item: LottieOverlayItem });

// ── Video Segment (matches worker/types.ts VideoSegment) ────────────────

interface VideoSegment {
  type: 'oncam' | 'broll';
  clipPath: string;
  durationInFrames: number;
  startFrame: number;
  isHorizontal?: boolean;
}

export interface MasterCompositionProps {
  videoSrc?: string;             // Legacy: single pre-stitched video
  segments?: VideoSegment[];     // New: individual clip timeline
  elements: OverlayElement[];
}

/**
 * Unified composition that renders video segments with overlay elements.
 *
 * Supports two modes:
 *   1. Legacy: single `videoSrc` (pre-stitched by FFmpeg)
 *   2. Segments: per-clip `<Sequence>` blocks with `<VideoClip>` for B-roll
 *      (blur background for horizontal clips) and `<OffthreadVideo>` for on-cam.
 */
export const MasterComposition: React.FC<MasterCompositionProps> = ({
  videoSrc,
  segments,
  elements,
}) => {
  return (
    <AbsoluteFill>
      {/* Video layer */}
      {segments && segments.length > 0 ? (
        // New: per-segment rendering with blur for horizontal B-roll
        segments.map((seg, i) => (
          <Sequence
            key={`seg-${i}`}
            from={seg.startFrame}
            durationInFrames={seg.durationInFrames}
          >
            {seg.type === 'broll' ? (
              <VideoClip clipPath={seg.clipPath} volume={1} />
            ) : (
              <AbsoluteFill>
                <OffthreadVideo
                  src={staticFile(seg.clipPath)}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              </AbsoluteFill>
            )}
          </Sequence>
        ))
      ) : videoSrc ? (
        // Legacy: single pre-stitched video
        <OffthreadVideo src={staticFile(videoSrc)} />
      ) : null}

      {/* Overlay layer (unchanged) */}
      {elements.map((element, i) => (
        <OverlayRenderer key={`${element.type}-${i}`} element={element} />
      ))}
    </AbsoluteFill>
  );
};

const OverlayRenderer: React.FC<{ element: OverlayElement }> = ({ element }) => {
  switch (element.type) {
    case 'lower-third': {
      const { type: _, ...props } = element;
      return <LowerThird {...props} />;
    }
    case 'title-card': {
      const { type: _, ...props } = element;
      return <TitleCard {...props} />;
    }
    case 'caption': {
      const { type: _, ...props } = element;
      return <TikTokCaption {...props} />;
    }
    case 'data-card': {
      const { type: _, ...props } = element;
      return <DataCard {...props} />;
    }
    case 'logo-bug': {
      const { type: _, ...props } = element;
      return <LogoBug {...props} />;
    }
    case 'lottie': {
      return <LottieOverlay item={element.item} />;
    }
  }
};
