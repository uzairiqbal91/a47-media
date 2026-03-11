import React from 'react';
import { AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig, spring } from 'remotion';
import type { Caption } from '@remotion/captions';

export interface TikTokCaptionProps {
  /** Word-level captions with absolute ms timestamps */
  captions?: Caption[] | null;
  /** Active word highlight color (default: gold #FFD700) */
  highlightColor?: string;
}

/**
 * TikTok-style word-by-word captions.
 * Shows exactly ONE word at a time with a spring pop-in animation,
 * gold highlight color, and semi-transparent black pill background.
 */
export const TikTokCaption: React.FC<TikTokCaptionProps> = ({
  captions,
  highlightColor = '#FFD700',
}) => {
  const { fps } = useVideoConfig();

  if (!captions || captions.length === 0) return null;

  return (
    <AbsoluteFill>
      {captions.map((caption, index) => {
        const startFrame = Math.round((caption.startMs / 1000) * fps);
        const nextCaption = captions[index + 1];
        // Show until next word starts, or for own duration if last word
        const endFrame = nextCaption
          ? Math.round((nextCaption.startMs / 1000) * fps)
          : startFrame + Math.round(((caption.endMs - caption.startMs) / 1000) * fps);
        const durationInFrames = Math.max(1, endFrame - startFrame);

        return (
          <Sequence key={index} from={startFrame} durationInFrames={durationInFrames}>
            <SingleWord text={caption.text.trim()} highlightColor={highlightColor} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

// ── Single Word Display ─────────────────────────────────────────────

const SingleWord: React.FC<{ text: string; highlightColor: string }> = ({
  text,
  highlightColor,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Spring pop-in when word appears
  const scale =
    spring({
      frame,
      fps,
      config: { damping: 15, mass: 0.5, stiffness: 200 },
    }) * 0.15 + 1;

  return (
    <AbsoluteFill
      style={{
        justifyContent: 'flex-end',
        alignItems: 'center',
        paddingBottom: 350,
      }}
    >
      <div
        style={{
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          borderRadius: 12,
          padding: '8px 24px',
        }}
      >
        <span
          style={{
            fontSize: 52,
            fontWeight: 800,
            fontFamily: "'Inter', 'Montserrat', 'Poppins', system-ui, sans-serif",
            textTransform: 'uppercase',
            color: highlightColor,
            transform: `scale(${scale})`,
            display: 'inline-block',
            textShadow: '2px 2px 4px rgba(0, 0, 0, 0.8)',
          }}
        >
          {text}
        </span>
      </div>
    </AbsoluteFill>
  );
};
