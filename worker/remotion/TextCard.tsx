import React from 'react';
import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';

export interface TextCardItem {
  headline: string;
  subtitle?: string;
  startFrame: number;
  endFrame: number;
}

export const TextCard: React.FC<{ card: TextCardItem }> = ({ card }) => {
  const frame = useCurrentFrame();
  const { headline, subtitle, startFrame, endFrame } = card;

  if (frame < startFrame || frame > endFrame) return null;

  const relativeFrame = frame - startFrame;
  const totalFrames = endFrame - startFrame;

  // Fade in over 8 frames (~0.27s at 30fps)
  const fadeIn = interpolate(relativeFrame, [0, 8], [0, 1], {
    extrapolateRight: 'clamp',
  });

  // Fade out over last 6 frames
  const fadeOut = interpolate(
    relativeFrame,
    [totalFrames - 6, totalFrames],
    [1, 0],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  const opacity = Math.min(fadeIn, fadeOut);

  // Scale up entrance
  const scale = interpolate(relativeFrame, [0, 8], [0.85, 1], {
    extrapolateRight: 'clamp',
  });

  // Subtle upward drift for subtitle
  const subtitleY = interpolate(relativeFrame, [4, 12], [15, 0], {
    extrapolateRight: 'clamp',
  });

  const subtitleOpacity = interpolate(relativeFrame, [4, 12], [0, 1], {
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill>
      {/* Dark gradient overlay for text readability */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background:
            'linear-gradient(180deg, transparent 30%, rgba(0,0,0,0.4) 60%, rgba(0,0,0,0.75) 100%)',
          opacity,
        }}
      />

      {/* Text container */}
      <div
        style={{
          position: 'absolute',
          bottom: '15%',
          left: '8%',
          right: '8%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 16,
          opacity,
          transform: `scale(${scale})`,
        }}
      >
        {/* Headline */}
        <div
          style={{
            fontSize: 58,
            fontWeight: 900,
            fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
            color: 'white',
            textAlign: 'center',
            lineHeight: 1.15,
            letterSpacing: '-0.03em',
            textTransform: 'uppercase',
            textShadow: '0 3px 12px rgba(0,0,0,0.6)',
            maxWidth: '100%',
            wordBreak: 'break-word',
          }}
        >
          {headline}
        </div>

        {/* Subtitle */}
        {subtitle && (
          <div
            style={{
              fontSize: 28,
              fontWeight: 500,
              fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
              color: 'rgba(255,255,255,0.9)',
              textAlign: 'center',
              lineHeight: 1.4,
              letterSpacing: '-0.01em',
              textShadow: '0 2px 6px rgba(0,0,0,0.5)',
              maxWidth: '90%',
              opacity: Math.min(subtitleOpacity, fadeOut),
              transform: `translateY(${subtitleY}px)`,
            }}
          >
            {subtitle}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};
