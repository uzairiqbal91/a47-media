/**
 * ENG-1317 (Andre, 14 Oct) — "the videos are cut at sections where the words are said halfway, or a
 * visual is cut halfway". Every clip edge, in every video we make (reels, video carousels, morning
 * videos), lands on a clean break:
 *
 *  - words win: a clip never starts or ends inside a sentence. The end runs on to finish the sentence
 *    (up to the hard limit: 60 s, Instagram's), or, past it, goes back to the last sentence that fits;
 *  - scenes next: in the quiet between sentences (or in a video with no speech), an edge moves onto a
 *    real scene change nearby, so no slide opens or closes on a sliver of another shot.
 *
 * The times come from a word-by-word transcript and the scene changes ffmpeg finds, never the
 * watching model's own clock (it drifts: ENG-1297). Everything here is PURE.
 */
import type { SpokenWord } from './reel-subtitles'

export interface Sentence {
  start: number
  end: number
}

/** What a clip's edges are placed by: the video's sentences and its scene changes, in its own time. */
export interface ClipBreaks {
  sentences: Sentence[]
  /** Seconds where the picture changes to a new shot. */
  cuts: number[]
}

/** A pause this long ends a sentence even without a full stop (Whisper drops some). */
const SENTENCE_PAUSE_SECONDS = 0.8
/** Room kept before the first word and after the last, so a clip neither clips a breath nor a word. */
const LEAD_SECONDS = 0.12
const TAIL_SECONDS = 0.35
/** How far an edge may move to land on a scene change. */
const SCENE_REACH_SECONDS = 1.5
/** A scene this close to an edge, inside the clip, is a sliver: what Andre saw as "a visual cut halfway". */
export const SCENE_SLIVER_SECONDS = 1
/** How far into a sentence's last word a shot change may fall and still end the clip there. */
const WORD_TAIL_OVERLAP_SECONDS = 0.05
/** One frame, so an edge on a scene change keeps the old shot's last frame out (or the new one's first in). */
const FRAME_SECONDS = 0.04

const round = (t: number) => Math.round(t * 100) / 100

/** The transcript's sentences: one ends at a full stop, question or exclamation mark, or a long pause. */
export function sentencesOf(words: readonly SpokenWord[]): Sentence[] {
  const sentences: Sentence[] = []
  let current: Sentence | null = null
  for (const word of [...words].sort((a, b) => a.start - b.start)) {
    if (current && word.start - current.end > SENTENCE_PAUSE_SECONDS) {
      sentences.push(current)
      current = null
    }
    current = current ? { start: current.start, end: Math.max(current.end, word.end) } : { start: word.start, end: word.end }
    // Latin, Urdu (۔), Hindi (।), Arabic (؟) and CJK full stops (review of #1704).
    if (/[.!?…۔।؟。？！]["')\]」』]*$/.test(word.text.trim())) {
      sentences.push(current)
      current = null
    }
  }
  if (current) sentences.push(current)
  return sentences
}

export function clipBreaks(words: readonly SpokenWord[], cuts: readonly number[]): ClipBreaks {
  return { sentences: sentencesOf(words), cuts: [...new Set(cuts.filter(Number.isFinite).map(round))].sort((a, b) => a - b) }
}

/** The breaks moved into a clip's own time (a clip starting `offset` seconds into the source). */
export function shiftBreaks(breaks: ClipBreaks, offset: number): ClipBreaks {
  return {
    sentences: breaks.sentences.map((s) => ({ start: s.start - offset, end: s.end - offset })),
    cuts: breaks.cuts.map((c) => c - offset),
  }
}

const inside = (s: Sentence, t: number) => t > s.start - LEAD_SECONDS + 0.001 && t < s.end - 0.001
/** The quiet around `t`: from the end of the speech before it to the start of the speech after it. */
function quietAround(breaks: ClipBreaks, t: number, duration: number): { from: number; to: number } {
  const before = breaks.sentences.filter((s) => s.end <= t + 0.001).at(-1)
  const after = breaks.sentences.find((s) => s.start >= t - 0.001)
  return { from: before?.end ?? 0, to: after?.start ?? duration }
}
const nearestCut = (cuts: readonly number[], t: number, from: number, to: number) =>
  cuts.filter((c) => c >= from && c <= to && Math.abs(c - t) <= SCENE_REACH_SECONDS)
    .reduce<number | null>((best, c) => (best == null || Math.abs(c - t) < Math.abs(best - t) ? c : best), null)
/**
 * A burst of quick shot changes (a flash, a whip transition) is one break: an end goes back to the
 * burst's first change and a start on to its last, so no sliver of it shows (assessment, 15 Oct:
 * changes at 42.9, 43.3 and 43.4 s).
 */
function outsideBurst(cuts: readonly number[], cut: number, direction: 'back' | 'on', from: number, to: number): number {
  let at = cut
  for (;;) {
    const next = cuts.find((c) => c !== at && c >= from && c <= to && (direction === 'back' ? c < at && at - c < SCENE_SLIVER_SECONDS : c > at && c - at < SCENE_SLIVER_SECONDS))
    if (next == null) return at
    at = next
  }
}

/**
 * A clean start at or near `t`: never inside a sentence (back to its start, or on to the next one when
 * going back would cross `floor`, the end of the slide before), then onto a scene change in the quiet
 * before the words when one is near.
 */
export function cleanStart(t: number, breaks: ClipBreaks, duration: number, floor = 0): number {
  let at = Math.max(floor, Math.min(t, duration))
  const within = breaks.sentences.find((s) => inside(s, at))
  if (within) {
    if (within.start >= floor - 0.001) at = Math.max(floor, within.start)
    else {
      const next = breaks.sentences.find((s) => s.start >= within.end)
      if (next) at = next.start
    }
  }
  const quiet = quietAround(breaks, at, duration)
  const from = Math.max(floor, quiet.from)
  const near = nearestCut(breaks.cuts, at, from, quiet.to)
  const cut = near == null ? null : outsideBurst(breaks.cuts, near, 'on', from, quiet.to)
  if (cut != null) return round(cut + FRAME_SECONDS > quiet.to ? cut : cut + FRAME_SECONDS)
  const opensSpeech = breaks.sentences.some((s) => Math.abs(s.start - at) < 0.001)
  return round(opensSpeech ? Math.max(from, at - LEAD_SECONDS) : at)
}

/**
 * A clean end at or near `t` for a clip starting at `start`: the sentence it falls in finishes (up to
 * `start + max`), else the clip goes back to the last sentence that fits; then onto a scene change in
 * the quiet after the words when one is near (never into the next words).
 */
export function cleanEnd(t: number, start: number, breaks: ClipBreaks, duration: number, max: number): number {
  const ceiling = Math.min(duration, start + max)
  let at = Math.min(t, ceiling)
  const within = breaks.sentences.find((s) => s.start < at - 0.001 && at < s.end - 0.001 && s.start >= start - 0.001)
    ?? breaks.sentences.find((s) => s.start < at - 0.001 && at < s.end - 0.001)
  if (within) {
    if (within.end <= ceiling) at = within.end
    else {
      const earlier = breaks.sentences.filter((s) => s.end <= ceiling && s.end > start + 0.5 && s.end <= at).at(-1)
      // No sentence of this clip fits: the hard limit is the only edge left.
      at = earlier ? earlier.end : ceiling
    }
  }
  const quiet = quietAround(breaks, at, duration)
  const to = Math.min(quiet.to, ceiling)
  const closesSpeech = breaks.sentences.some((s) => Math.abs(s.end - at) < 0.001)
  // A shot that changes as the last word finishes (its last few hundredths) is the end: no tail into it.
  const from = Math.max(closesSpeech ? quiet.from - WORD_TAIL_OVERLAP_SECONDS : quiet.from, start + 0.5)
  const near = nearestCut(breaks.cuts, at, from, to)
  const cut = near == null ? null : outsideBurst(breaks.cuts, near, 'back', from, to)
  // On the shot change itself when it falls in the last word's final hundredths (that frame is the new
  // shot's, so it is not shown); else a frame before it.
  if (cut != null) return round(Math.max(start + 0.5, cut < quiet.from ? cut : cut - FRAME_SECONDS))
  return round(closesSpeech ? Math.min(to, at + TAIL_SECONDS, at + Math.max(0, (quiet.to - at) / 2)) : at)
}

/**
 * The window with both edges clean, at least `min` long when the video allows (the end then runs on
 * to the next clean end), never past `start + max`. `floor` keeps it after the slide before; `keep` is
 * a moment that must stay inside (a reel's payoff).
 *
 * A clean window that would break what the window already held (its minimum length, its `keep`) is not
 * used: the window is returned as it was, never before `floor` (review of #1704: an 11 s reel, a
 * payoff cut off; ENG-1440).
 */
export function cleanWindow(
  window: { startSeconds: number; endSeconds: number },
  breaks: ClipBreaks,
  limits: { duration: number; min: number; max: number; floor?: number; keep?: number | null },
): { startSeconds: number; endSeconds: number; moved: boolean } {
  const start = cleanStart(window.startSeconds, breaks, limits.duration, limits.floor ?? 0)
  let end = cleanEnd(Math.max(window.endSeconds, start + 0.5), start, breaks, limits.duration, limits.max)
  // Too short: on to the minimum, and from there to its clean end (a sentence it falls in finishes).
  if (end - start < limits.min) end = Math.max(end, cleanEnd(Math.min(limits.duration, start + limits.min), start, breaks, limits.duration, limits.max))
  const held = window.endSeconds - window.startSeconds >= limits.min - 0.01
  const keep = limits.keep
  if ((held && end - start < limits.min - 0.01) || (keep != null && keep >= window.startSeconds && keep <= window.endSeconds && (keep < start || keep > end - 1))) {
    // ENG-1440 (prod, 19 Oct) — the window as asked still never starts before `floor` (the slide
    // before's end): returned whole, a 27.2–34 s slide sat inside the 26.86–34.33 s one before it, and
    // the carousel showed the same seconds twice. It may then end at or before its start: callers check
    // the length and drop what is too short.
    const from = Math.max(window.startSeconds, limits.floor ?? 0)
    return { startSeconds: round(from), endSeconds: window.endSeconds, moved: from > window.startSeconds }
  }
  return {
    startSeconds: start,
    endSeconds: round(end),
    moved: Math.abs(start - window.startSeconds) > 0.05 || Math.abs(end - window.endSeconds) > 0.05,
  }
}

/**
 * The clean places a clip (in its own time, `0` = the window's start) may end before its window's
 * end: each sentence end inside it, and each scene change in a quiet stretch. The maker uses them when
 * a reel's clips must share a time limit, so the last one is never cut mid-sentence.
 */
export function cleanEndsWithin(breaks: ClipBreaks, length: number): number[] {
  // Each with the room `cleanEnd` keeps: a breath after the last word (never into the next), one
  // frame before a new shot.
  const ends = breaks.sentences.filter((s) => s.end > 0.5 && s.end <= length + 0.001).map((s) => {
    const next = breaks.sentences.find((n) => n.start >= s.end)?.start ?? Infinity
    return Math.min(length, s.end + TAIL_SECONDS, s.end + Math.max(0, (next - s.end) / 2))
  })
  const quietCuts = breaks.cuts.filter((c) => c > 0.5 && c <= length && !breaks.sentences.some((s) => c > s.start && c < s.end)).map((c) => c - FRAME_SECONDS)
  return [...new Set([...ends, ...quietCuts].map(round))].sort((a, b) => a - b)
}

/**
 * What is wrong with a window's edges, to score how a watch cut a video (the model assessment) and to
 * record it on the clip: a word or sentence cut at either edge, and a scene sliver (under a second of
 * another shot) at either edge.
 */
export function edgeFaults(window: { startSeconds: number; endSeconds: number }, words: readonly SpokenWord[], cuts: readonly number[]): {
  startCutsWord: boolean
  endCutsWord: boolean
  startCutsSentence: boolean
  endCutsSentence: boolean
  startSliver: boolean
  endSliver: boolean
} {
  const { startSeconds: a, endSeconds: b } = window
  const sentences = sentencesOf(words)
  const cutsWord = (t: number) => words.some((w) => t > w.start + 0.05 && t < w.end - 0.05)
  const cutsSentence = (t: number) => sentences.some((s) => t > s.start + 0.05 && t < s.end - 0.05)
  return {
    startCutsWord: cutsWord(a),
    endCutsWord: cutsWord(b),
    startCutsSentence: cutsSentence(a),
    endCutsSentence: cutsSentence(b),
    startSliver: cuts.some((c) => c > a + 0.08 && c < a + SCENE_SLIVER_SECONDS && c < b),
    endSliver: cuts.some((c) => c < b - 0.08 && c > b - SCENE_SLIVER_SECONDS && c > a),
  }
}

/** The breaks kept on a clip's analysis: the stretch of the video they cover, in its own time. */
export interface StoredBreaks extends ClipBreaks {
  from: number
  to: number
}

/** The breaks kept on an analysis, when they are whole. PURE. */
export function storedBreaksOf(analysis: unknown): StoredBreaks | null {
  const b = (analysis as { breaks?: Partial<StoredBreaks> } | null | undefined)?.breaks
  if (!b || typeof b.from !== 'number' || typeof b.to !== 'number' || !Array.isArray(b.sentences) || !Array.isArray(b.cuts)) return null
  return {
    from: b.from,
    to: b.to,
    sentences: b.sentences.filter((s) => typeof s?.start === 'number' && typeof s.end === 'number'),
    cuts: b.cuts.filter((c): c is number => typeof c === 'number'),
  }
}

/**
 * The window with clean edges by the kept breaks, when they cover it (else unchanged). For a step
 * after the watch that moves an edge: a clutter trim, a page's time limit. PURE.
 */
export function cleanByStored(
  window: { startSeconds: number; endSeconds: number },
  breaks: StoredBreaks | null,
  /** `floor`: the start may not go earlier (a clutter trim's start: what is before it must not show). */
  limits: { duration: number; min: number; max: number; floor?: number },
): { startSeconds: number; endSeconds: number } {
  if (!breaks || window.startSeconds < breaks.from - 0.05 || window.endSeconds > breaks.to + 0.05) return window
  const cleaned = cleanWindow(window, breaks, { ...limits, duration: Math.min(limits.duration, breaks.to) })
  return { startSeconds: cleaned.startSeconds, endSeconds: cleaned.endSeconds }
}

/**
 * The sentence ends the transcript heard, with the model's own outside the transcribed stretch. A
 * stretch with no words heard keeps the model's (it may be music, or a transcript that missed). PURE.
 */
export function mergedSentenceEnds(modelEnds: readonly number[], breaks: StoredBreaks): number[] {
  if (!breaks.sentences.length) return [...modelEnds]
  const outside = modelEnds.filter((t) => t < breaks.from || t > breaks.to)
  return [...outside, ...breaks.sentences.map((s) => Math.round(s.end * 100) / 100)].sort((a, b) => a - b)
}

/** The clean places a window may end early, in the video's own seconds (none when unknown). PURE. */
export function cleanEndsOf(breaks: StoredBreaks | null, window: { startSeconds: number; endSeconds: number }): number[] | undefined {
  if (!breaks) return undefined
  const ends = cleanEndsWithin(shiftBreaks(breaks, window.startSeconds), window.endSeconds - window.startSeconds)
  return ends.length ? ends.map((t) => round(t + window.startSeconds)) : undefined
}
