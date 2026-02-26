import React from 'react';
import { AbsoluteFill, OffthreadVideo, staticFile } from 'remotion';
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

export interface MasterCompositionProps {
  videoSrc: string;
  elements: OverlayElement[];
}

/**
 * Unified composition that renders a video with any combination
 * of overlay elements on top. Each element type maps to its
 * specialized component.
 */
export const MasterComposition: React.FC<MasterCompositionProps> = ({
  videoSrc,
  elements,
}) => {
  return (
    <AbsoluteFill>
      <OffthreadVideo src={staticFile(videoSrc)} />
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
