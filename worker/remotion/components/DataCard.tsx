import React from 'react';
import { AbsoluteFill, useCurrentFrame, useVideoConfig, spring } from 'remotion';
import { fadeEnvelope, counter } from '../motion/animate.js';
import { springs } from '../motion/easing.js';

export interface DataCardProps {
  value: string;
  label: string;
  startFrame: number;
  endFrame: number;
  accentColor?: string;
  textColor?: string;
  /** If value is purely numeric, animate counting up from 0 */
  animateCounter?: boolean;
  /** Duration of counter animation in frames */
  counterDuration?: number;
  /** Unit to append after the number (e.g., "km", "%", "M") */
  unit?: string;
  /** Prefix before the number (e.g., "$", "#") */
  prefix?: string;
}

export const DataCard: React.FC<DataCardProps> = ({
  value,
  label,
  startFrame,
  endFrame,
  accentColor = '#FF3366',
  textColor = '#FFFFFF',
  animateCounter = true,
  counterDuration = 20,
  unit = '',
  prefix = '',
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (frame < startFrame || frame > endFrame) return null;

  const envelope = fadeEnvelope(frame, startFrame, endFrame, 8);

  // Scale pop entrance
  const scaleProgress = spring({
    frame: Math.max(0, frame - startFrame),
    fps,
    config: springs.bouncy,
  });
  const scale = 0.6 + 0.4 * scaleProgress;

  // Counter animation for numeric values
  const numericValue = parseFloat(value.replace(/[^0-9.]/g, ''));
  const isNumeric = !isNaN(numericValue) && animateCounter;

  let displayValue: string;
  if (isNumeric) {
    const current = counter(frame, startFrame + 4, counterDuration, 0, numericValue);
    // Preserve decimal places from original
    const decimals = value.includes('.') ? value.split('.')[1]?.replace(/[^0-9]/g, '').length || 0 : 0;
    displayValue = `${prefix}${decimals > 0 ? current.toFixed(decimals) : current.toLocaleString()}${unit}`;
  } else {
    displayValue = `${prefix}${value}${unit}`;
  }

  // Label slides up slightly after value appears
  const labelProgress = spring({
    frame: Math.max(0, frame - startFrame - 6),
    fps,
    config: springs.snappy,
  });
  const labelY = (1 - labelProgress) * 20;
  const labelOpacity = labelProgress;

  return (
    <AbsoluteFill style={{ opacity: envelope }}>
      <div
        style={{
          position: 'absolute',
          top: '40%',
          left: '50%',
          transform: `translate(-50%, -50%) scale(${scale})`,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {/* Value */}
        <div
          style={{
            fontSize: 72,
            fontWeight: 900,
            fontFamily: 'Inter, system-ui, sans-serif',
            color: textColor,
            textShadow: `0 0 40px ${accentColor}60, 0 4px 16px rgba(0,0,0,0.6)`,
            letterSpacing: '-0.02em',
            lineHeight: 1,
          }}
        >
          {displayValue}
        </div>

        {/* Accent line */}
        <div
          style={{
            width: 60,
            height: 4,
            backgroundColor: accentColor,
            borderRadius: 2,
            opacity: labelOpacity,
          }}
        />

        {/* Label */}
        <div
          style={{
            fontSize: 22,
            fontWeight: 600,
            fontFamily: 'Inter, system-ui, sans-serif',
            color: accentColor,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            opacity: labelOpacity,
            transform: `translateY(${labelY}px)`,
          }}
        >
          {label}
        </div>
      </div>
    </AbsoluteFill>
  );
};
