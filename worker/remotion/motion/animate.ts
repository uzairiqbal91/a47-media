import { interpolate, spring } from 'remotion';
import { springs, easings } from './easing.js';
import type { SpringPreset, EasingPreset } from './easing.js';

// ── Fade ────────────────────────────────────────────────────────────────

export function fadeIn(
  frame: number,
  start: number,
  durationFrames = 8,
  easing?: EasingPreset,
): number {
  return interpolate(frame, [start, start + durationFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easing ? easings[easing] : undefined,
  });
}

export function fadeOut(
  frame: number,
  end: number,
  durationFrames = 8,
  easing?: EasingPreset,
): number {
  return interpolate(frame, [end - durationFrames, end], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easing ? easings[easing] : undefined,
  });
}

/** Combined fade envelope: fade in at start, sustain, fade out at end */
export function fadeEnvelope(
  frame: number,
  start: number,
  end: number,
  fadeDuration = 8,
): number {
  return Math.min(
    fadeIn(frame, start, fadeDuration),
    fadeOut(frame, end, fadeDuration),
  );
}

// ── Slide ───────────────────────────────────────────────────────────────

export type SlideDirection = 'left' | 'right' | 'up' | 'down';

export function slideIn(
  frame: number,
  fps: number,
  start: number,
  direction: SlideDirection = 'left',
  distance = 200,
  preset: SpringPreset = 'pop',
): number {
  const config = springs[preset];
  const progress = spring({
    frame: frame - start,
    fps,
    config,
  });

  const sign = direction === 'right' || direction === 'down' ? 1 : -1;
  return distance * sign * (1 - progress);
}

export function slideOut(
  frame: number,
  fps: number,
  end: number,
  direction: SlideDirection = 'right',
  distance = 200,
  durationFrames = 10,
): number {
  const progress = interpolate(frame, [end - durationFrames, end], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easings.easeIn,
  });

  const sign = direction === 'right' || direction === 'down' ? 1 : -1;
  return distance * sign * progress;
}

// ── Scale ───────────────────────────────────────────────────────────────

export function scaleIn(
  frame: number,
  fps: number,
  start: number,
  from = 0,
  preset: SpringPreset = 'pop',
): number {
  const config = springs[preset];
  const progress = spring({
    frame: frame - start,
    fps,
    config,
  });
  return from + (1 - from) * progress;
}

/** Scale pop: 1 → peak → 1 (like a heartbeat) */
export function scalePop(
  frame: number,
  fps: number,
  start: number,
  peak = 1.2,
  preset: SpringPreset = 'bouncy',
): number {
  const config = springs[preset];
  const progress = spring({
    frame: frame - start,
    fps,
    config,
  });
  // Spring overshoots past 1, so we map 0→peak at frame 0, then settle to 1
  return 1 + (peak - 1) * (1 - progress);
}

// ── Stagger ─────────────────────────────────────────────────────────────

/** Frame offset for staggered animation (per word/character index) */
export function stagger(index: number, delayFrames = 2): number {
  return index * delayFrames;
}

// ── Typewriter ──────────────────────────────────────────────────────────

/** Returns the visible substring for a typewriter effect */
export function typewriter(
  frame: number,
  text: string,
  start: number,
  charsPerFrame = 0.5,
): string {
  const elapsed = Math.max(0, frame - start);
  const charCount = Math.min(text.length, Math.floor(elapsed * charsPerFrame));
  return text.slice(0, charCount);
}

// ── Counter ─────────────────────────────────────────────────────────────

/** Animated number counter: counts from `from` to `to` over duration */
export function counter(
  frame: number,
  start: number,
  durationFrames: number,
  from: number,
  to: number,
): number {
  const progress = interpolate(frame, [start, start + durationFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: easings.easeOut,
  });
  return Math.round(from + (to - from) * progress);
}
