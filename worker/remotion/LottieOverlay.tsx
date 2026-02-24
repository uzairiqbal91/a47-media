import React, { useEffect, useState } from 'react';
import { Lottie, LottieAnimationData } from '@remotion/lottie';
import {
  AbsoluteFill,
  cancelRender,
  continueRender,
  delayRender,
  staticFile,
  useCurrentFrame,
  interpolate,
} from 'remotion';

export interface LottieOverlayItem {
  /** Filename of the Lottie JSON in the public dir */
  lottieFile: string;
  startFrame: number;
  endFrame: number;
  /** Position on screen */
  position: 'center' | 'bottom' | 'top' | 'lower-third';
  /** Scale factor (1 = 100%) */
  scale?: number;
  /** Playback speed (1 = normal, 2 = 2x fast) */
  playbackRate?: number;
  /** Loop the animation? */
  loop?: boolean;
  /** Optional text to overlay on top of the Lottie (e.g., name/title for lower thirds) */
  text?: string;
  textStyle?: React.CSSProperties;
  /** Recolor all strokes/fills in the Lottie. Hex string like '#FF0000' */
  colorOverride?: string;
}

/**
 * Recolor all stroke (ty:'st') and fill (ty:'fl') colors in a Lottie JSON.
 * Works by deep-walking the shape tree and replacing static color values.
 */
function recolorLottie(data: LottieAnimationData, hexColor: string): LottieAnimationData {
  const [r, g, b] = hexToRgb01(hexColor);
  const clone = JSON.parse(JSON.stringify(data));
  for (const layer of clone.layers || []) {
    walkShapes(layer.shapes, r, g, b);
  }
  return clone;
}

function walkShapes(shapes: any[], r: number, g: number, b: number) {
  if (!shapes) return;
  for (const s of shapes) {
    // Stroke or fill with static color
    if ((s.ty === 'st' || s.ty === 'fl') && s.c && s.c.a === 0) {
      s.c.k = [r, g, b, 1];
    }
    // Recurse into groups
    if (s.it) walkShapes(s.it, r, g, b);
  }
}

function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.substring(0, 2), 16) / 255,
    parseInt(h.substring(2, 4), 16) / 255,
    parseInt(h.substring(4, 6), 16) / 255,
  ];
}

export const LottieOverlay: React.FC<{ item: LottieOverlayItem }> = ({ item }) => {
  const frame = useCurrentFrame();
  const {
    lottieFile,
    startFrame,
    endFrame,
    position,
    scale = 1,
    playbackRate = 1,
    loop = false,
    text,
    textStyle,
    colorOverride,
  } = item;

  const [handle] = useState(() => delayRender(`Loading Lottie: ${lottieFile}`));
  const [animationData, setAnimationData] = useState<LottieAnimationData | null>(null);

  useEffect(() => {
    fetch(staticFile(lottieFile))
      .then((res) => res.json() as Promise<LottieAnimationData>)
      .then((json) => {
        const finalData = colorOverride ? recolorLottie(json, colorOverride) : json;
        setAnimationData(finalData);
        continueRender(handle);
      })
      .catch((err) => {
        cancelRender(err);
      });
  }, [handle, lottieFile, colorOverride]);

  // Not visible outside time range
  if (frame < startFrame || frame > endFrame) return null;
  if (!animationData) return null;

  // Fade in over 8 frames, fade out over 8 frames
  const fadeIn = interpolate(frame, [startFrame, startFrame + 8], [0, 1], {
    extrapolateRight: 'clamp',
  });
  const fadeOut = interpolate(frame, [endFrame - 8, endFrame], [1, 0], {
    extrapolateLeft: 'clamp',
  });
  const opacity = Math.min(fadeIn, fadeOut);

  const positionStyles = getPositionStyles(position);

  return (
    <AbsoluteFill style={{ opacity }}>
      <div
        style={{
          position: 'absolute',
          ...positionStyles,
          transform: `scale(${scale})`,
          transformOrigin: position === 'top' ? 'top center' : 'bottom center',
        }}
      >
        <Lottie
          animationData={animationData}
          playbackRate={playbackRate}
          loop={loop}
          style={{ width: '100%', height: '100%' }}
        />
        {text && (
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              color: 'white',
              fontSize: 28,
              fontWeight: 700,
              fontFamily: 'Inter, system-ui, sans-serif',
              textShadow: '0 1px 4px rgba(0,0,0,0.5)',
              whiteSpace: 'nowrap',
              ...textStyle,
            }}
          >
            {text}
          </div>
        )}
      </div>
    </AbsoluteFill>
  );
};

function getPositionStyles(position: LottieOverlayItem['position']): React.CSSProperties {
  switch (position) {
    case 'top':
      return { top: '5%', left: '10%', right: '10%', height: '20%' };
    case 'center':
      return { top: '30%', left: '15%', right: '15%', height: '40%' };
    case 'bottom':
      return { bottom: '5%', left: '10%', right: '10%', height: '20%' };
    case 'lower-third':
      return { bottom: '8%', left: '5%', right: '5%', height: '15%' };
  }
}
