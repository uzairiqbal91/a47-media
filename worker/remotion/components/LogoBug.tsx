import React from 'react';
import { AbsoluteFill, useCurrentFrame } from 'remotion';
import { fadeIn, fadeOut } from '../motion/animate.js';

export interface LogoBugProps {
  text: string;
  position?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
  startFrame: number;
  endFrame: number;
  fontSize?: number;
  color?: string;
  bgColor?: string;
}

export const LogoBug: React.FC<LogoBugProps> = ({
  text,
  position = 'top-right',
  startFrame,
  endFrame,
  fontSize = 14,
  color = 'rgba(255, 255, 255, 0.8)',
  bgColor = 'rgba(0, 0, 0, 0.4)',
}) => {
  const frame = useCurrentFrame();

  if (frame < startFrame || frame > endFrame) return null;

  const enterOpacity = fadeIn(frame, startFrame, 15);
  const exitOpacity = fadeOut(frame, endFrame, 15);
  const opacity = Math.min(enterOpacity, exitOpacity);

  const posStyle = getCornerStyle(position);

  return (
    <AbsoluteFill style={{ opacity }}>
      <div
        style={{
          position: 'absolute',
          ...posStyle,
          backgroundColor: bgColor,
          backdropFilter: 'blur(8px)',
          borderRadius: 6,
          padding: '6px 12px',
        }}
      >
        <span
          style={{
            fontSize,
            fontWeight: 700,
            fontFamily: 'Inter, system-ui, sans-serif',
            color,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
          }}
        >
          {text}
        </span>
      </div>
    </AbsoluteFill>
  );
};

function getCornerStyle(
  position: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left',
): React.CSSProperties {
  switch (position) {
    case 'top-right':
      return { top: '4%', right: '4%' };
    case 'top-left':
      return { top: '4%', left: '4%' };
    case 'bottom-right':
      return { bottom: '4%', right: '4%' };
    case 'bottom-left':
      return { bottom: '4%', left: '4%' };
  }
}
