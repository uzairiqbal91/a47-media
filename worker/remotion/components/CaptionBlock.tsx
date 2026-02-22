import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig, spring } from 'remotion';
import { fadeEnvelope } from '../motion/animate.js';
import { springs } from '../motion/easing.js';

export interface WordChunk {
  text: string;
  startFrame: number;
  endFrame: number;
}

export interface CaptionBlockProps {
  chunks: WordChunk[];
  style?: 'highlight' | 'pill' | 'plain';
  highlightColor?: string;
  textColor?: string;
  dimColor?: string;
  fontSize?: number;
}

export const CaptionBlock: React.FC<CaptionBlockProps> = ({
  chunks,
  style = 'highlight',
  highlightColor = '#FF3366',
  textColor = '#FFFFFF',
  dimColor = 'rgba(255, 255, 255, 0.4)',
  fontSize = 32,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (chunks.length === 0) return null;

  // Find which chunk is active
  const activeIdx = chunks.findIndex(
    (c) => frame >= c.startFrame && frame <= c.endFrame,
  );

  // If no chunk is active, find the most recent one (between chunks)
  const globalStart = chunks[0].startFrame;
  const globalEnd = chunks[chunks.length - 1].endFrame;

  if (frame < globalStart || frame > globalEnd) return null;

  // Only show the ACTIVE chunk (single line, 3-4 words)
  const displayIdx = activeIdx >= 0
    ? activeIdx
    : chunks.findIndex((c, i) => {
        const next = chunks[i + 1];
        return frame > c.endFrame && next && frame < next.startFrame;
      });

  // If we can't find any chunk to display, show nothing
  if (displayIdx < 0) return null;

  const activeChunk = chunks[displayIdx];
  const chunkOpacity = fadeEnvelope(frame, activeChunk.startFrame, activeChunk.endFrame, 4);

  return (
    <AbsoluteFill style={{ opacity: chunkOpacity }}>
      <div
        style={{
          position: 'absolute',
          bottom: '18%',
          left: '5%',
          right: '5%',
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        {style === 'pill' ? (
          <PillWord
            text={activeChunk.text}
            isActive={true}
            isPast={false}
            highlightColor={highlightColor}
            textColor={textColor}
            dimColor={dimColor}
            fontSize={fontSize}
            frame={frame}
            fps={fps}
            startFrame={activeChunk.startFrame}
          />
        ) : style === 'highlight' ? (
          <HighlightWord
            text={activeChunk.text}
            isActive={true}
            isPast={false}
            highlightColor={highlightColor}
            textColor={textColor}
            dimColor={dimColor}
            fontSize={fontSize}
            frame={frame}
            fps={fps}
            startFrame={activeChunk.startFrame}
          />
        ) : (
          <span
            style={{
              fontSize,
              fontWeight: 900,
              fontFamily: 'Inter, system-ui, sans-serif',
              color: textColor,
              textShadow: '0 2px 8px rgba(0,0,0,0.8)',
            }}
          >
            {activeChunk.text}
          </span>
        )}
      </div>
    </AbsoluteFill>
  );
};

const HighlightWord: React.FC<{
  text: string;
  isActive: boolean;
  isPast: boolean;
  highlightColor: string;
  textColor: string;
  dimColor: string;
  fontSize: number;
  frame: number;
  fps: number;
  startFrame: number;
}> = ({ text, isActive, isPast, highlightColor, textColor, dimColor, fontSize, frame, fps, startFrame }) => {
  // Scale pop when becoming active
  const scale = isActive
    ? spring({
        frame: frame - startFrame,
        fps,
        config: springs.snappy,
      }) * 0.1 + 1
    : 1;

  return (
    <span
      style={{
        fontSize,
        fontWeight: isActive ? 900 : 700,
        fontFamily: 'Inter, system-ui, sans-serif',
        color: isActive ? highlightColor : isPast ? textColor : dimColor,
        textShadow: isActive
          ? `0 0 20px ${highlightColor}40, 0 2px 8px rgba(0,0,0,0.8)`
          : '0 2px 8px rgba(0,0,0,0.8)',
        transform: `scale(${scale})`,
        display: 'inline-block',
      }}
    >
      {text}
    </span>
  );
};

const PillWord: React.FC<{
  text: string;
  isActive: boolean;
  isPast: boolean;
  highlightColor: string;
  textColor: string;
  dimColor: string;
  fontSize: number;
  frame: number;
  fps: number;
  startFrame: number;
}> = ({ text, isActive, isPast, highlightColor, textColor, dimColor, fontSize, frame, fps, startFrame }) => {
  const scale = isActive
    ? spring({
        frame: frame - startFrame,
        fps,
        config: springs.snappy,
      }) * 0.08 + 1
    : 1;

  return (
    <span
      style={{
        fontSize,
        fontWeight: 800,
        fontFamily: 'Inter, system-ui, sans-serif',
        color: isActive ? textColor : isPast ? textColor : dimColor,
        backgroundColor: isActive ? highlightColor : isPast ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.3)',
        padding: '4px 14px',
        borderRadius: 8,
        transform: `scale(${scale})`,
        display: 'inline-block',
        textShadow: '0 1px 4px rgba(0,0,0,0.5)',
      }}
    >
      {text}
    </span>
  );
};
