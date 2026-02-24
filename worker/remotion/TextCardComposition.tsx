import React from 'react';
import { AbsoluteFill, OffthreadVideo, staticFile } from 'remotion';
import { TextCard } from './TextCard.js';
import type { TextCardItem } from './TextCard.js';

export interface TextCardCompositionProps {
  videoSrc: string;
  textCards: TextCardItem[];
}

export const TextCardComposition: React.FC<TextCardCompositionProps> = ({
  videoSrc,
  textCards,
}) => {
  return (
    <AbsoluteFill>
      <OffthreadVideo src={staticFile(videoSrc)} />
      {textCards.map((card, i) => (
        <TextCard key={i} card={card} />
      ))}
    </AbsoluteFill>
  );
};
