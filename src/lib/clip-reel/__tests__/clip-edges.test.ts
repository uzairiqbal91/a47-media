import { describe, expect, it } from 'vitest'

import {
  cleanByStored,
  cleanEnd,
  cleanEndsOf,
  cleanStart,
  cleanWindow,
  clipBreaks,
  edgeFaults,
  mergedSentenceEnds,
  sentencesOf,
  storedBreaksOf,
} from '../clip-edges'
import { parseSceneTimes, sceneSearchSpans } from '../scene-cuts'

/** Words one per 0.4 s from `from`, the last ending its sentence. */
const said = (from: number, text: string) => text.split(' ').map((t, i) => ({ text: t, start: from + i * 0.4, end: from + i * 0.4 + 0.35 }))

// Andre's example: "VideoClaw turns raw footage into ads." ends at ~9 s; the next sentence runs to ~18 s.
const words = [
  ...said(6.5, 'VideoClaw turns raw footage into ads.'), // 6.5 – 8.85
  ...said(9.5, 'It also converts written articles into short mini documentaries for you in seconds and then posts them everywhere at once with one click.'), // 9.5 – 18.65
  ...said(20, 'That is the launch.'), // 20 – 21.55
]

describe('sentencesOf', () => {
  it('ends a sentence at a full stop or a long pause', () => {
    const s = sentencesOf([...said(0, 'one two'), ...said(3, 'three four.')])
    expect(s).toHaveLength(2)
    expect(s[0]).toMatchObject({ start: 0 })
    expect(s[1].end).toBeCloseTo(3.75)
  })
})

describe('cleanWindow — words win', () => {
  const breaks = clipBreaks(words, [])
  it('runs on to finish the sentence (15 s limit, sentence ends 18 s: Andre chose 18 s)', () => {
    const w = cleanWindow({ startSeconds: 6.5, endSeconds: 15 }, breaks, { duration: 30, min: 3, max: 60 })
    expect(w.endSeconds).toBeGreaterThan(18.29)
    expect(w.endSeconds).toBeLessThan(20)
  })
  it('a start inside a sentence goes back to its first word', () => {
    expect(cleanStart(12, breaks, 30)).toBeCloseTo(9.5 - 0.12)
  })
  it('a start that may not go back (the slide before ends there) moves on to the next sentence', () => {
    expect(cleanStart(12, breaks, 30, 11)).toBeCloseTo(20 - 0.12)
  })
  it('past the hard limit, goes back to the last sentence that fits', () => {
    expect(cleanEnd(15, 6.5, breaks, 30, 8)).toBeCloseTo(8.85 + 0.32, 1)
  })
  it('a clip shorter than its minimum runs on to it, and ends cleanly from there (here: the pause before the next sentence)', () => {
    const w = cleanWindow({ startSeconds: 6.5, endSeconds: 7 }, breaks, { duration: 30, min: 3, max: 60 })
    expect(w).toMatchObject({ startSeconds: 6.38, endSeconds: 9.38 })
    // A minimum that falls inside the next sentence: it finishes.
    expect(cleanWindow({ startSeconds: 6.5, endSeconds: 7 }, breaks, { duration: 30, min: 5, max: 60 }).endSeconds).toBeGreaterThan(18.64)
  })
  it('no speech and no scene changes: the times are kept', () => {
    expect(cleanWindow({ startSeconds: 2, endSeconds: 9 }, clipBreaks([], []), { duration: 30, min: 3, max: 60 })).toMatchObject({ startSeconds: 2, endSeconds: 9, moved: false })
  })
})

describe('cleanWindow — scene changes in the quiet', () => {
  it('ends on a scene change in the quiet after the sentence, never a sliver into the next shot', () => {
    const breaks = clipBreaks(words, [19.2])
    expect(cleanEnd(15, 6.5, breaks, 30, 60)).toBeCloseTo(19.16)
  })
  it('a scene change in the middle of a sentence never cuts it (words win)', () => {
    const breaks = clipBreaks(words, [12])
    expect(cleanEnd(12, 6.5, breaks, 30, 60)).toBeGreaterThan(18.29)
  })
  it('starts on the new shot when it begins just before the words', () => {
    const breaks = clipBreaks(words, [9.2])
    expect(cleanStart(10, breaks, 30)).toBeCloseTo(9.24)
  })
  it('a video with no speech snaps to the nearest scene change', () => {
    const breaks = clipBreaks([], [4.1, 11.9])
    const w = cleanWindow({ startSeconds: 3.5, endSeconds: 12.5 }, breaks, { duration: 30, min: 3, max: 60 })
    expect(w.startSeconds).toBeCloseTo(4.14)
    expect(w.endSeconds).toBeCloseTo(11.86)
  })
})

describe('edgeFaults', () => {
  it('names a cut word, a cut sentence and a scene sliver', () => {
    const f = edgeFaults({ startSeconds: 10.1, endSeconds: 15 }, words, [14.6])
    expect(f).toMatchObject({ startCutsSentence: true, endCutsSentence: true, endSliver: true })
    const clean = cleanWindow({ startSeconds: 10.1, endSeconds: 15 }, clipBreaks(words, [14.6]), { duration: 30, min: 3, max: 60 })
    expect(edgeFaults(clean, words, [14.6])).toEqual({ startCutsWord: false, endCutsWord: false, startCutsSentence: false, endCutsSentence: false, startSliver: false, endSliver: false })
  })
})

describe('stored breaks', () => {
  const stored = { from: 0, to: 30, ...clipBreaks(words, [19.2]) }
  it('reads back only whole breaks', () => {
    expect(storedBreaksOf({ breaks: stored })).toEqual(stored)
    expect(storedBreaksOf({ breaks: { from: 0 } })).toBeNull()
    expect(storedBreaksOf(null)).toBeNull()
  })
  it('a clutter trim\'s later start never goes back before it', () => {
    const w = cleanByStored({ startSeconds: 12, endSeconds: 25 }, stored, { duration: 30, min: 3, max: 60, floor: 12 })
    expect(w.startSeconds).toBeGreaterThanOrEqual(12)
    expect(w.startSeconds).toBeCloseTo(19.24) // the new shot just before the next sentence
  })
  it('a window outside what was heard is unchanged', () => {
    expect(cleanByStored({ startSeconds: 25, endSeconds: 40 }, stored, { duration: 60, min: 3, max: 60 })).toEqual({ startSeconds: 25, endSeconds: 40 })
  })
  it('the clean ends inside a window, in the video\'s own time', () => {
    expect(cleanEndsOf(stored, { startSeconds: 6, endSeconds: 22 })).toEqual([9.18, 19, 19.16, 21.9])
    expect(cleanEndsOf(null, { startSeconds: 6, endSeconds: 22 })).toBeUndefined()
  })
  it('the transcript\'s sentence ends replace the model\'s inside what was heard', () => {
    expect(mergedSentenceEnds([5, 9.4, 40], { ...stored, from: 6, to: 30 })).toEqual([5, 8.85, 18.65, 21.55, 40])
  })
})

describe('scene search', () => {
  it('reads only the stretches around the edges, merged', () => {
    expect(sceneSearchSpans([10, 12, 40], 41)).toEqual([{ from: 7.5, to: 14.5 }, { from: 37.5, to: 41 }])
  })
  it('reads ffmpeg\'s scene times', () => {
    expect(parseSceneTimes('[Parsed_showinfo_2] n:0 pts:1 pts_time:1.2 pos:1\n[Parsed_showinfo_2] n:1 pts_time:3.966667')).toEqual([1.2, 3.966667])
  })
})

describe('review of #1704', () => {
  it('a clean window that would drop under the minimum keeps the window it was given', () => {
    // Outro at 40; the last sentence (37–42) runs over the end card: cleaning would give 11.5 s.
    const breaks = clipBreaks([...said(25, 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four twenty-five twenty-six end.'), ...said(37, 'a b c d e f g h i j k l.')], [])
    expect(cleanWindow({ startSeconds: 25, endSeconds: 40 }, breaks, { duration: 40, min: 15, max: 60 })).toMatchObject({ startSeconds: 25, endSeconds: 40, moved: false })
  })
  it('ENG-1440 — the window it was given still never starts before the slide before ended', () => {
    // Speech to ~34 s, then two shot changes leave no clean 3 s after 34.33: the window as asked, from the floor on.
    const breaks = clipBreaks(said(27, 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen end.'), [35.5, 37.5])
    expect(cleanWindow({ startSeconds: 27.2, endSeconds: 34 }, breaks, { duration: 42.43, min: 3, max: 60, floor: 34.33 })).toMatchObject({ startSeconds: 34.33, endSeconds: 34, moved: true })
    expect(cleanWindow({ startSeconds: 27.2, endSeconds: 40 }, breaks, { duration: 42.43, min: 3, max: 60, floor: 34.33 }).startSeconds).toBeGreaterThanOrEqual(34.33)
  })
  it('a payoff the clean window would lose keeps the window it was given', () => {
    const breaks = clipBreaks([...said(22, 'a b c d e f g h i j k l m n o p q r s t u v w x y z.'), ...said(79, 'and that is it.')], [])
    expect(cleanWindow({ startSeconds: 30, endSeconds: 88 }, breaks, { duration: 120, min: 15, max: 60, keep: 85 })).toMatchObject({ startSeconds: 30, endSeconds: 88 })
  })
  it('splits sentences on Urdu, Hindi, Arabic and CJK full stops', () => {
    expect(sentencesOf([...said(0, 'یہ پہلا جملہ۔'), ...said(2, 'یہ دوسرا')])).toHaveLength(2)
    expect(sentencesOf([...said(0, '第一句。'), ...said(1, '第二句')])).toHaveLength(2)
  })
  it('a stretch where no words were heard keeps the model\'s sentence ends', () => {
    expect(mergedSentenceEnds([12, 30], { from: 0, to: 60, sentences: [], cuts: [20] })).toEqual([12, 30])
  })
  it('a clean early end keeps a breath after the last word and one frame before a new shot', () => {
    const stored = { from: 0, to: 30, ...clipBreaks(words, [19.2]) }
    expect(cleanEndsOf(stored, { startSeconds: 6, endSeconds: 22 })).toEqual([9.18, 19, 19.16, 21.9])
  })
})

describe('assessment, 15 Oct', () => {
  it('a burst of quick shot changes is one break: the end goes before its first change', () => {
    const breaks = clipBreaks(said(30, 'a b c.'), [42.87, 43.3, 43.43])
    expect(cleanEnd(43.6, 30, { ...breaks, sentences: [...breaks.sentences, { start: 43.68, end: 46 }] }, 93, 60)).toBeCloseTo(42.83)
  })
  it('a shot that changes as the last word finishes ends the clip there, with no glimpse of the next', () => {
    // "you." ends at 17.65; the picture changes at 17.62: the clip ends on that change.
    const breaks = clipBreaks([...said(16.1, 'Let me show you.'), ...said(18.5, 'Next one.')], [17.62])
    expect(cleanEnd(17.3, 12, breaks, 93, 60)).toBeCloseTo(17.62)
    // Earlier in the word, the word wins: it finishes.
    expect(cleanEnd(17.3, 12, clipBreaks([...said(16.1, 'Let me show you.'), ...said(18.5, 'Next one.')], [17.5]), 93, 60)).toBeGreaterThan(17.64)
  })
})
