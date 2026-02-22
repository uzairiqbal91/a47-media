import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig, spring } from 'remotion';
import { fadeEnvelope, stagger } from '../motion/animate.js';
import { springs } from '../motion/easing.js';
import type { SpringPreset } from '../motion/easing.js';

export interface TitleCardProps {
  text: string;
  startFrame: number;
  endFrame: number;
  animation?: 'stagger' | 'typewriter' | 'fade';
  fontSize?: number;
  color?: string;
  accentColor?: string;
  align?: 'center' | 'left';
  staggerDelay?: number;
  springPreset?: SpringPreset;
  dimBackground?: boolean;
}

export const TitleCard: React.FC<TitleCardProps> = ({
  text,
  startFrame,
  endFrame,
  animation = 'stagger',
  fontSize = 48,
  color = '#FFFFFF',
  accentColor = '#FF3366',
  align = 'center',
  staggerDelay = 3,
  springPreset = 'pop',
  dimBackground = false,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (frame < startFrame || frame > endFrame) return null;

  const envelope = fadeEnvelope(frame, startFrame, endFrame, 8);
  const words = text.split(' ');

  return (
    <AbsoluteFill style={{ opacity: envelope }}>
      {/* Optional background dim */}
      {dimBackground && (
        <AbsoluteFill
          style={{
            backgroundColor: 'rgba(0, 0, 0, 0.4)',
            backdropFilter: 'blur(4px)',
          }}
        />
      )}

      <div
        style={{
          position: 'absolute',
          top: '50%',
          left: align === 'center' ? '50%' : '8%',
          transform: align === 'center' ? 'translate(-50%, -50%)' : 'translateY(-50%)',
          width: '84%',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: align === 'center' ? 'center' : 'flex-start',
          gap: `6px ${fontSize * 0.3}px`,
        }}
      >
        {animation === 'stagger' && words.map((word, i) => (
          <StaggerWord
            key={i}
            word={word}
            index={i}
            frame={frame}
            fps={fps}
            startFrame={startFrame}
            staggerDelay={staggerDelay}
            springPreset={springPreset}
            fontSize={fontSize}
            color={color}
          />
        ))}

        {animation === 'typewriter' && (
          <TypewriterText
            text={text}
            frame={frame}
            startFrame={startFrame}
            fontSize={fontSize}
            color={color}
            accentColor={accentColor}
          />
        )}

        {animation === 'fade' && (
          <span
            style={{
              fontSize,
              fontWeight: 900,
              fontFamily: 'Inter, system-ui, sans-serif',
              color,
              textShadow: '0 4px 16px rgba(0,0,0,0.6)',
              textAlign: align,
              lineHeight: 1.2,
            }}
          >
            {text}
          </span>
        )}
      </div>
    </AbsoluteFill>
  );
};

const StaggerWord: React.FC<{
  word: string;
  index: number;
  frame: number;
  fps: number;
  startFrame: number;
  staggerDelay: number;
  springPreset: SpringPreset;
  fontSize: number;
  color: string;
}> = ({ word, index, frame, fps, startFrame, staggerDelay, springPreset, fontSize, color }) => {
  const delay = stagger(index, staggerDelay);
  const wordStart = startFrame + delay;

  const progress = spring({
    frame: Math.max(0, frame - wordStart),
    fps,
    config: springs[springPreset],
  });

  const translateY = (1 - progress) * 40;
  const opacity = progress;
  const scale = 0.8 + 0.2 * progress;

  return (
    <span
      style={{
        fontSize,
        fontWeight: 900,
        fontFamily: 'Inter, system-ui, sans-serif',
        color,
        textShadow: '0 4px 16px rgba(0,0,0,0.6)',
        transform: `translateY(${translateY}px) scale(${scale})`,
        opacity,
        display: 'inline-block',
        lineHeight: 1.2,
      }}
    >
      {word}
    </span>
  );
};

const TypewriterText: React.FC<{
  text: string;
  frame: number;
  startFrame: number;
  fontSize: number;
  color: string;
  accentColor: string;
}> = ({ text, frame, startFrame, fontSize, color, accentColor }) => {
  const elapsed = Math.max(0, frame - startFrame);
  const charsPerFrame = 0.6;
  const visibleChars = Math.min(text.length, Math.floor(elapsed * charsPerFrame));
  const visibleText = text.slice(0, visibleChars);
  const showCursor = visibleChars < text.length;

  return (
    <span
      style={{
        fontSize,
        fontWeight: 900,
        fontFamily: 'Inter, system-ui, sans-serif',
        color,
        textShadow: '0 4px 16px rgba(0,0,0,0.6)',
        lineHeight: 1.2,
      }}
    >
      {visibleText}
      {showCursor && (
        <span
          style={{
            color: accentColor,
            fontWeight: 400,
            marginLeft: 2,
          }}
        >
          |
        </span>
      )}
    </span>
  );
};
