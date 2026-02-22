import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from 'remotion';
import { fadeEnvelope, slideIn, slideOut } from '../motion/animate.js';

export interface LowerThirdProps {
  name: string;
  role?: string;
  startFrame: number;
  endFrame: number;
  accentColor?: string;
  textColor?: string;
  bgColor?: string;
}

export const LowerThird: React.FC<LowerThirdProps> = ({
  name,
  role,
  startFrame,
  endFrame,
  accentColor = '#FF3366',
  textColor = '#FFFFFF',
  bgColor = 'rgba(0, 0, 0, 0.75)',
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (frame < startFrame || frame > endFrame) return null;

  const opacity = fadeEnvelope(frame, startFrame, endFrame, 6);

  // Accent bar slides in from left first
  const barSlideX = slideIn(frame, fps, startFrame, 'left', 400, 'snappy');
  // Text container slides in slightly later (staggered by 4 frames)
  const textSlideX = slideIn(frame, fps, startFrame + 4, 'left', 300, 'pop');

  // Exit slide
  const exitOffset = frame > endFrame - 10
    ? slideOut(frame, fps, endFrame, 'left', 400, 10)
    : 0;

  return (
    <AbsoluteFill style={{ opacity }}>
      {/* Accent bar */}
      <div
        style={{
          position: 'absolute',
          bottom: '12%',
          left: '4%',
          width: 6,
          height: role ? 72 : 52,
          backgroundColor: accentColor,
          borderRadius: 3,
          transform: `translateX(${barSlideX + exitOffset}px)`,
        }}
      />

      {/* Text container */}
      <div
        style={{
          position: 'absolute',
          bottom: '12%',
          left: 'calc(4% + 18px)',
          transform: `translateX(${textSlideX + exitOffset}px)`,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        {/* Background pill */}
        <div
          style={{
            backgroundColor: bgColor,
            backdropFilter: 'blur(12px)',
            borderRadius: 8,
            padding: '10px 24px',
            display: 'inline-flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          {/* Name */}
          <div
            style={{
              fontSize: 28,
              fontWeight: 800,
              fontFamily: 'Inter, system-ui, sans-serif',
              color: textColor,
              letterSpacing: '0.02em',
              lineHeight: 1.2,
            }}
          >
            {name}
          </div>

          {/* Role / subtitle */}
          {role && (
            <div
              style={{
                fontSize: 16,
                fontWeight: 500,
                fontFamily: 'Inter, system-ui, sans-serif',
                color: accentColor,
                letterSpacing: '0.08em',
                textTransform: 'uppercase',
                lineHeight: 1.3,
              }}
            >
              {role}
            </div>
          )}
        </div>
      </div>
    </AbsoluteFill>
  );
};
