import { Easing } from 'remotion';

/** Spring config presets — biased toward bouncy/energetic TikTok/Reels style */
export const springs = {
  /** ★ DEFAULT — visible bounce, punchy. Use for most entrances. */
  pop: { damping: 8, mass: 0.5 },
  /** Fast settle, slight overshoot. Lower thirds, subtle elements. */
  snappy: { damping: 15, mass: 0.5 },
  /** Strong bounce. Data reveals, CTAs, attention-grabbers. */
  bouncy: { damping: 6, mass: 0.8 },
  /** Gentle, no bounce. Background elements, watermarks. */
  smooth: { damping: 30, mass: 1 },
  /** Maximum overshoot. Logo reveals, hero moments. */
  elastic: { damping: 4, mass: 0.4 },
} as const;

export type SpringPreset = keyof typeof springs;

/** Easing curves for interpolate() — use when spring physics isn't needed */
export const easings = {
  /** Decelerating — most entrances */
  easeOut: Easing.out(Easing.cubic),
  /** Accelerating — most exits */
  easeIn: Easing.in(Easing.cubic),
  /** Smooth both ways */
  easeInOut: Easing.inOut(Easing.cubic),
  /** Cartoon bounce at end */
  bounce: Easing.bounce,
  /** Springy overshoot */
  elastic: Easing.elastic(1),
} as const;

export type EasingPreset = keyof typeof easings;
