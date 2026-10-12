/**
 * ENG-1265 (V1) — the ready-made video styles shown in Brand setup (Andre, 13 Oct): cream editorial,
 * Evolving AI (carousel and reel) and A47 News reel. Measured off the hand-made samples of 12–13 Oct
 * (https://claude.ai/artifact/RrZSfmJ1FVVMxz5ZpCu72T), which copied the references' layouts in a
 * client's own colours. Positions are written in pixels on the format's canvas and stored as
 * fractions. PURE.
 */
import { VIDEO_CANVAS, videoKitSchema, type KitPage, type VideoFormat, type VideoKit } from './video-kit'

export const VIDEO_PRESET_IDS = ['cream_editorial', 'evolving_carousel', 'evolving_reel', 'a47_reel'] as const
export type VideoPresetId = (typeof VIDEO_PRESET_IDS)[number]

export const VIDEO_PRESET_NAMES: Record<VideoPresetId, string> = {
  cream_editorial: 'Cream editorial',
  evolving_carousel: 'Evolving AI carousel',
  evolving_reel: 'Evolving AI reel',
  a47_reel: 'A47 News reel',
}

/** A brand with no saved style (Andre, 13 Oct): cream editorial; reels, which it has no reel page for, use the Evolving AI reel. */
export const DEFAULT_VIDEO_PRESET: Record<VideoFormat, VideoPresetId> = {
  carousel: 'cream_editorial',
  reel: 'evolving_reel',
}

const box = (format: VideoFormat) => (x: number, y: number, width: number, height: number) => {
  const { width: W, height: H } = VIDEO_CANVAS[format]
  const r = (v: number) => Math.round(v * 10000) / 10000
  // No clamping: a box measured past the canvas fails the schema (and the tests), not silently shrinks.
  return { x: r(x / W), y: r(y / H), width: r(width / W), height: r(height / H) }
}
const c = box('carousel')
const r = box('reel')

const CREAM = '#f3eee4'
const MONO_GREY = '#9a948a'

/** Cream editorial (sebastianhardy_ / aluncreative): cream paper, red rule and numbers, framed media. */
function creamInside(): KitPage {
  return {
    background: { kind: 'solid', colours: [CREAM] },
    media: { box: c(70, 560, 940, 560), radiusPx: 18, border: '#d9d4ca' },
    scrims: [],
    rules: [{ box: c(70, 58, 56, 5), colour: 'accent' }, { box: c(70, 1170, 940, 1), colour: '#d8d2c6' }],
    logo: { box: c(70, 150, 30, 30), shape: 'circle', backing: '#ffffff' },
    texts: [
      { content: 'page_count', box: c(760, 46, 250, 28), align: 'right', verticalAlign: 'top', family: 'monospace', weight: 500, sizePx: 20, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: MONO_GREY, prefix: 'none', maxLines: 1, shadow: false },
      { content: 'stat', box: c(112, 152, 898, 28), align: 'left', verticalAlign: 'center', family: 'monospace', weight: 500, sizePx: 19, lineHeight: 1.2, letterSpacingEm: 0, case: 'lower', italic: false, skewDeg: 0, colour: '#6f6a62', prefix: 'none', maxLines: 1, shadow: false },
      { content: 'number', box: c(70, 205, 130, 100), align: 'left', verticalAlign: 'top', family: 'serif', weight: 300, sizePx: 92, lineHeight: 1, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: 'accent', prefix: 'none', maxLines: 1, shadow: false },
      { content: 'headline', box: c(205, 218, 805, 170), align: 'left', verticalAlign: 'top', family: 'sans', weight: 800, sizePx: 54, lineHeight: 1.1, letterSpacingEm: -0.028, case: 'as_written', italic: false, skewDeg: 0, colour: '#141414', prefix: 'none', maxLines: 3, shadow: false },
      { content: 'body', box: c(70, 400, 920, 150), align: 'left', verticalAlign: 'top', family: 'sans', weight: 400, sizePx: 25, lineHeight: 1.36, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#3b3833', prefix: 'none', maxLines: 4, shadow: false },
      { content: 'stat', box: c(70, 1188, 600, 26), align: 'left', verticalAlign: 'top', family: 'monospace', weight: 500, sizePx: 18, lineHeight: 1.2, letterSpacingEm: 0, case: 'upper', italic: false, skewDeg: 0, colour: '#7b756b', prefix: 'none', maxLines: 1, shadow: false },
      { content: 'brand_name', box: c(680, 1188, 330, 26), align: 'right', verticalAlign: 'top', family: 'monospace', weight: 500, sizePx: 18, lineHeight: 1.2, letterSpacingEm: 0, case: 'upper', italic: false, skewDeg: 0, colour: '#7b756b', prefix: 'none', maxLines: 1, shadow: false },
    ],
  }
}

const CREAM_EDITORIAL: VideoKit = {
  version: 1,
  format: 'carousel',
  pages: {
    cover: {
      background: { kind: 'solid', colours: ['#000000'] },
      media: { box: c(0, 0, 1080, 1350), radiusPx: 0 },
      scrims: [{ box: c(0, 590, 1080, 760), toward: 'bottom', colour: '#000000', opacity: 0.92 }],
      rules: [],
      texts: [
        { content: 'page_count', box: c(760, 36, 280, 28), align: 'right', verticalAlign: 'top', family: 'monospace', weight: 500, sizePx: 20, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 1, shadow: false },
        { content: 'headline', box: c(60, 880, 960, 200), align: 'center', verticalAlign: 'bottom', family: 'sans', weight: 800, sizePx: 66, lineHeight: 1.09, letterSpacingEm: -0.023, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', highlight: { colour: '#ffd23f', style: 'text' }, prefix: 'none', maxLines: 4, shadow: false },
        { content: 'dek', box: c(60, 1090, 960, 70), align: 'center', verticalAlign: 'top', family: 'sans', weight: 600, sizePx: 26, lineHeight: 1.3, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#e7e7e7', prefix: 'none', maxLines: 2, shadow: false },
        { content: 'brand_name', box: c(48, 1282, 480, 28), align: 'left', verticalAlign: 'top', family: 'monospace', weight: 500, sizePx: 17, lineHeight: 1.2, letterSpacingEm: 0.06, case: 'upper', italic: false, skewDeg: 0, colour: '#cfcfcf', prefix: 'none', maxLines: 1, shadow: false },
        { content: 'static', text: 'SAVE FOR LATER', box: c(552, 1282, 480, 28), align: 'right', verticalAlign: 'top', family: 'monospace', weight: 500, sizePx: 17, lineHeight: 1.2, letterSpacingEm: 0.06, case: 'upper', italic: false, skewDeg: 0, colour: '#cfcfcf', prefix: 'none', maxLines: 1, shadow: false },
      ],
    },
    inside: creamInside(),
    end: {
      background: { kind: 'solid', colours: [CREAM] },
      scrims: [],
      rules: [{ box: c(70, 58, 56, 5), colour: 'accent' }],
      logo: { box: c(485, 860, 110, 110), shape: 'circle', backing: '#ffffff' },
      texts: [
        { content: 'page_count', box: c(760, 46, 250, 28), align: 'right', verticalAlign: 'top', family: 'monospace', weight: 500, sizePx: 20, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: MONO_GREY, prefix: 'none', maxLines: 1, shadow: false },
        { content: 'cta_title', box: c(90, 420, 900, 260), align: 'center', verticalAlign: 'center', family: 'serif', weight: 300, sizePx: 120, lineHeight: 1, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: 'accent', prefix: 'none', maxLines: 2, shadow: false },
        { content: 'cta_body', box: c(120, 700, 840, 120), align: 'center', verticalAlign: 'top', family: 'sans', weight: 500, sizePx: 32, lineHeight: 1.375, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#3b3833', prefix: 'none', maxLines: 3, shadow: false },
      ],
    },
  },
  subtitles: { show: true, style: 'lines', box: 'none', colour: '#ffffff', highlight: 'accent', case: 'as_written', wordsPerCue: 3, sizePx: 40 },
  pacing: { minSeconds: 5, maxSeconds: 30 },
}

/** Evolving AI: full-bleed cover with a huge caps headline; black inside pages with light streaks, logo top right, a wide video box. */
const EVOLVING_CAROUSEL: VideoKit = {
  version: 1,
  format: 'carousel',
  pages: {
    cover: {
      background: { kind: 'solid', colours: ['#000000'] },
      media: { box: c(0, 0, 1080, 1350), radiusPx: 0 },
      scrims: [{ box: c(0, 570, 1080, 780), toward: 'bottom', colour: '#000000', opacity: 1 }],
      rules: [{ box: c(36, 861, 380, 2), colour: '#ffffff' }, { box: c(664, 861, 380, 2), colour: '#ffffff' }],
      texts: [
        { content: 'brand_name', box: c(416, 848, 248, 28), align: 'center', verticalAlign: 'center', family: 'sans', weight: 800, sizePx: 22, lineHeight: 1.2, letterSpacingEm: 0, case: 'upper', italic: false, skewDeg: 0, colour: '#ffffff', highlight: { colour: 'accent', style: 'block' }, prefix: 'none', maxLines: 1, shadow: false },
        { content: 'headline', box: c(24, 892, 1032, 360), align: 'center', verticalAlign: 'top', family: 'sans', weight: 800, sizePx: 72, lineHeight: 1.09, letterSpacingEm: -0.013, case: 'upper', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 5, shadow: false },
        { content: 'static', text: 'SWIPE FOR MORE', box: c(0, 1290, 1080, 30), align: 'center', verticalAlign: 'top', family: 'sans', weight: 800, sizePx: 22, lineHeight: 1.2, letterSpacingEm: 0.04, case: 'upper', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 1, shadow: false },
      ],
    },
    inside: {
      background: { kind: 'streaks', colours: ['#000000'] },
      media: { box: c(0, 438, 1080, 608), radiusPx: 0 },
      scrims: [],
      rules: [],
      logo: { box: c(726, 10, 84, 84), shape: 'circle', backing: '#ffffff' },
      texts: [
        { content: 'brand_name', box: c(824, 22, 236, 34), align: 'left', verticalAlign: 'top', family: 'sans', weight: 700, sizePx: 28, lineHeight: 1.15, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 1, shadow: false },
        { content: 'kicker', box: c(824, 58, 236, 28), align: 'left', verticalAlign: 'top', family: 'sans', weight: 400, sizePx: 21, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#bdbdbd', prefix: 'none', maxLines: 1, shadow: false },
        { content: 'headline', box: c(40, 200, 1000, 70), align: 'left', verticalAlign: 'top', family: 'sans', weight: 700, sizePx: 31, lineHeight: 1.25, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'number_dot', maxLines: 2, shadow: false },
        { content: 'body', box: c(40, 282, 992, 150), align: 'left', verticalAlign: 'top', family: 'sans', weight: 400, sizePx: 30, lineHeight: 1.3, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#f2f2f2', prefix: 'none', maxLines: 4, shadow: false },
      ],
    },
    end: {
      background: { kind: 'streaks', colours: ['#000000'] },
      scrims: [],
      rules: [],
      texts: [
        { content: 'cta_title', box: c(70, 300, 940, 280), align: 'left', verticalAlign: 'top', family: 'sans', weight: 500, sizePx: 76, lineHeight: 1.16, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', highlight: { colour: 'accent', style: 'text' }, prefix: 'none', maxLines: 3, shadow: false },
        { content: 'cta_body', box: c(0, 1220, 1080, 60), align: 'center', verticalAlign: 'top', family: 'sans', weight: 500, sizePx: 40, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 1, shadow: false },
      ],
    },
  },
  subtitles: { show: true, style: 'lines', box: 'none', colour: '#ffffff', highlight: 'accent', case: 'as_written', wordsPerCue: 3, sizePx: 40 },
  pacing: { minSeconds: 6, maxSeconds: 60 },
}

/** Evolving AI single reel (Ben Affleck clip): black, avatar and name, one-line caption, a wide clip, subtitles in it. */
const EVOLVING_REEL: VideoKit = {
  version: 1,
  format: 'reel',
  pages: {
    reel: {
      background: { kind: 'solid', colours: ['#000000'] },
      media: { box: r(0, 650, 1080, 760), radiusPx: 0 },
      scrims: [],
      rules: [],
      logo: { box: r(58, 420, 92, 92), shape: 'circle', backing: '#ffffff' },
      texts: [
        { content: 'brand_name', box: r(168, 428, 700, 42), align: 'left', verticalAlign: 'top', family: 'sans', weight: 700, sizePx: 34, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 1, shadow: false },
        { content: 'kicker', box: r(168, 472, 700, 34), align: 'left', verticalAlign: 'top', family: 'sans', weight: 400, sizePx: 28, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#9a9a9a', prefix: 'none', maxLines: 1, shadow: false },
        { content: 'headline', box: r(58, 540, 964, 100), align: 'left', verticalAlign: 'top', family: 'sans', weight: 500, sizePx: 36, lineHeight: 1.28, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 2, shadow: false },
      ],
    },
  },
  subtitles: { show: true, style: 'lines', box: 'none', colour: '#ffffff', highlight: 'accent', case: 'as_written', wordsPerCue: 3, sizePx: 46 },
  pacing: { minSeconds: 10, maxSeconds: 90 },
}

/** A47 News reel: a still photo with the logo tile and a serif headline on top, the moving clip below. */
const A47_REEL: VideoKit = {
  version: 1,
  format: 'reel',
  pages: {
    reel: {
      background: { kind: 'solid', colours: ['#000000'] },
      still: { box: r(0, 0, 1080, 1100), radiusPx: 0 },
      media: { box: r(0, 1100, 1080, 820), radiusPx: 0 },
      scrims: [{ box: r(0, 540, 1080, 560), toward: 'bottom', colour: '#000000', opacity: 0.85 }],
      rules: [],
      logo: { box: r(84, 250, 150, 150), shape: 'tile', backing: '#ffffff' },
      texts: [
        { content: 'headline', box: r(84, 700, 912, 360), align: 'left', verticalAlign: 'bottom', family: 'serif', weight: 700, sizePx: 64, lineHeight: 1.16, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 4, shadow: false },
      ],
    },
  },
  subtitles: { show: true, style: 'lines', box: 'none', colour: '#ffffff', highlight: 'accent', case: 'as_written', wordsPerCue: 3, sizePx: 46 },
  pacing: { minSeconds: 7, maxSeconds: 40 },
}

const PRESET_SOURCE: Record<VideoPresetId, VideoKit> = {
  cream_editorial: CREAM_EDITORIAL,
  evolving_carousel: EVOLVING_CAROUSEL,
  evolving_reel: EVOLVING_REEL,
  a47_reel: A47_REEL,
}

/** Validated once at load, so a typo in a preset fails on import (and in the tests), not mid-render. */
const PRESETS = Object.fromEntries(
  VIDEO_PRESET_IDS.map((id) => [id, videoKitSchema.parse(PRESET_SOURCE[id])]),
) as Record<VideoPresetId, VideoKit>

/** A preset kit (a copy: callers may change it, e.g. switch subtitles off). PURE. */
export function videoPreset(id: VideoPresetId): VideoKit {
  return structuredClone(PRESETS[id])
}

export function isVideoPresetId(value: unknown): value is VideoPresetId {
  return typeof value === 'string' && (VIDEO_PRESET_IDS as readonly string[]).includes(value)
}

export function presetRef(id: VideoPresetId): string {
  return `preset:${id}`
}

export function presetIdOf(ref: string | null | undefined): VideoPresetId | null {
  if (!ref?.startsWith('preset:')) return null
  const id = ref.slice('preset:'.length)
  return isVideoPresetId(id) ? id : null
}
