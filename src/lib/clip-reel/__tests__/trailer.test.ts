/**
 * ENG-1835 (Aurum, 2 Nov: "a 30-second teaser … quick cuts of short clips that build hype" came back as
 * one long clip, twice) — a trailer: 6–8 cuts of 2–5 s from across the episode, a music bed ducked
 * under the speakers, a whoosh on every cut and a riser and hit into a "Watch the full episode" card.
 */
import { describe, expect, it, vi } from 'vitest'

import type { TranscriptLine } from '@/lib/ingest/youtube-moment'
import { buildKitVideoArgs, buildTrailerSoundArgs, trailerFrameSegments } from '../compose-kit-page'
import { asksForTrailer, fitHighlights, highlightLimitSeconds, highlightShape, trailerCutsSeconds, trailerMomentAimSeconds, TRAILER } from '../highlight-reel'
import { cutsSecondsOf } from '../styled-video-maker'
import { trailerCutTimes, trailerMusic, trailerSoundSteps } from '../trailer-sound'
import { highlightSystem, readTalkHighlights, TRAILER_SPARE_MOMENTS } from '../youtube-storyboard'

describe('asking for a trailer', () => {
  it('reads a trailer, teaser, promo or quick cuts; never a plain reel or a highlight reel', () => {
    for (const ask of [
      'make a 30-second teaser of this podcast https://youtu.be/abc, fast paced, quick cuts of short clips that build hype',
      'a trailer for this episode', 'cut a promo video from this', 'quick cuts from the interview', 'a sizzle reel of this talk',
    ]) expect(asksForTrailer(ask)).toBe(true)
    for (const ask of ['a reel about this video', 'a highlight reel of this video', 'https://youtube.com/watch?v=trailer']) expect(asksForTrailer(ask)).toBe(false)
  })

  it('30 s unless the operator names a length; their length is the trailer\'s', () => {
    expect(highlightLimitSeconds('a teaser of this', TRAILER.defaultSeconds)).toBe(30)
    expect(highlightLimitSeconds('a 45-second teaser of this', TRAILER.defaultSeconds)).toBe(45)
    expect(highlightLimitSeconds('a 20 sec trailer', TRAILER.defaultSeconds)).toBe(20)
    // A highlight reel keeps its own 60 s default.
    expect(highlightLimitSeconds('a highlight reel of this')).toBe(60)
  })
})

describe('a trailer\'s cuts', () => {
  it('ENG-1872 — 6–8 planned cuts of 2–5 s fill the length asked for; the end card plays after them', () => {
    const shape = highlightShape({ maxSeconds: 30, trailer: true })
    expect(shape).toMatchObject({ min: 5, max: 8, momentMin: 2, momentMax: 5, cutsSeconds: 30 })
    expect(TRAILER.plannedMin).toBe(6)
    // Only past Instagram's 60 s does the card come out of the cuts' time.
    expect(trailerCutsSeconds(60)).toBe(57.5)
    expect(trailerCutsSeconds(45)).toBe(45)
    expect(highlightShape({ maxSeconds: 60 })).toMatchObject({ min: 3, max: 5, cutsSeconds: 60 })
    const ranked = Array.from({ length: 10 }, (_, i) => ({ startSeconds: i * 100, endSeconds: i * 100 + 2.8 }))
    expect(fitHighlights(ranked, shape.cutsSeconds, 0.5, shape.max)).toHaveLength(8)
    expect(cutsSecondsOf({ moments: { url: '', slides: 8, subtitles: [], highlight: { maxSeconds: 30, trailer: true } } } as never)).toBe(30)
    expect(cutsSecondsOf({ moments: { url: '', slides: 5, subtitles: [], highlight: { maxSeconds: 60 } } } as never)).toBe(60)
  })

  it('ENG-1872 — a 30 s trailer asks for 2–4 s cuts, so 6–8 fit (prod, 4 Nov: 4–5 s picks kept only 5, 23.5 s in all)', () => {
    const shape = highlightShape({ maxSeconds: 30, trailer: true })
    expect(shape.momentAim).toBe(4)
    expect(fitHighlights(Array.from({ length: 8 }, (_, i) => ({ startSeconds: i * 100, endSeconds: i * 100 + 4 })), shape.cutsSeconds, 0.5, shape.max)).toHaveLength(6)
    // Six cuts at the aim, run-ons included, fit; and so do eight of the shortest.
    const at = (seconds: number, n: number) => Array.from({ length: n }, (_, i) => ({ startSeconds: i * 100, endSeconds: i * 100 + seconds }))
    expect(fitHighlights(at(3.5, 8), shape.cutsSeconds, 0.5, shape.max).length).toBeGreaterThanOrEqual(6)
    expect(fitHighlights(at(2.5, 8), shape.cutsSeconds, 0.5, shape.max)).toHaveLength(8)
    // The prod pick: 4–5 s moments fit only 5.
    expect(fitHighlights(at(4.6, 8), shape.cutsSeconds, 0.5, shape.max)).toHaveLength(5)
    // A longer trailer keeps the full 2–5 s; a short one never asks for less than 2.5 s.
    expect(trailerMomentAimSeconds(highlightShape({ maxSeconds: 60, trailer: true }).cutsSeconds)).toBe(5)
    expect(trailerMomentAimSeconds(highlightShape({ maxSeconds: 20, trailer: true }).cutsSeconds)).toBe(2.5)
  })

  it('the transcript pick asks for 8 hype moments of 2–4 s spread across the whole video, and keeps them in the order said', () => {
    const shape = highlightShape({ maxSeconds: 30, trailer: true })
    const system = highlightSystem(30, shape)
    expect(system).toContain('TRAILER')
    expect(system).toContain('Pick the 8 moments')
    expect(system).toContain('2–4 seconds')
    expect(system).toContain('a different part of it each')
    const lines: TranscriptLine[] = Array.from({ length: 360 }, (_, i) => ({ start: i * 10, end: i * 10 + 10, text: `Line ${i} says something bold about the money we lost.` }))
    const cut = (n: number, seconds = 2.8) => ({ start: n * 300, end: n * 300 + seconds, quote: `Line ${n * 30} says something bold`, shows: `Cut ${n}` })
    const got = readTalkHighlights({ headline: 'The episode', body: 'Why watch.', moments: [cut(9), cut(1), cut(5), cut(3, 12), cut(7), cut(2), cut(8), cut(4), cut(6), cut(10)] }, lines, 30, shape)
    // A 12 s moment is no trailer cut; the strongest 8 that fit, in the order said.
    expect(got.moments.map((m) => m.startSeconds)).toEqual([300, 600, 1200, 1500, 1800, 2100, 2400, 2700])
  })
})

describe('ENG-1909 — a trailer keeps spares (prod, 5 Nov: 6 cuts, 0 spares, 4 copies cut off, failed)', () => {
  const lines: TranscriptLine[] = Array.from({ length: 360 }, (_, i) => ({ start: i * 10, end: i * 10 + 10, text: `Line ${i} says something bold about the money we lost.` }))
  const cut = (n: number, seconds: number) => ({ start: n * 300, end: n * 300 + seconds, quote: `Line ${n * 30} says something bold`, shows: `Cut ${n}` })

  it('a spare longer than the shortest cut is kept (up to the cut length asked for); the picks the fit left out come first', () => {
    const shape = highlightShape({ maxSeconds: 30, trailer: true })
    // 8 picks: the fit keeps 7 of 3.5 s and one of 2 s (a 2 s cut made every 3 s spare "too long" before).
    const picks = [cut(1, 3.5), cut(2, 3.5), cut(3, 3.5), cut(4, 3.5), cut(5, 3.5), cut(6, 3.5), cut(7, 2), cut(8, 4), cut(9, 3)]
    const got = readTalkHighlights({ headline: 'h', body: 'b', moments: picks, spares: [cut(10, 3), cut(11, 3)] }, lines, 30, shape)
    expect(got.moments.length).toBeGreaterThanOrEqual(6)
    expect(got.spares.length).toBeGreaterThanOrEqual(2)
    expect(got.spares.length).toBeLessThanOrEqual(TRAILER_SPARE_MOMENTS)
    // Each spare is no longer than the cut length the picker was asked for (4 s for 30 s), and overlaps nothing kept.
    for (const spare of got.spares) {
      expect(spare.endSeconds - spare.startSeconds).toBeLessThanOrEqual(shape.momentAim!)
      expect(got.moments.some((m) => spare.startSeconds < m.endSeconds && spare.endSeconds > m.startSeconds)).toBe(false)
    }
    // A 5 s spare (longer than asked) is never one.
    const long = readTalkHighlights({ headline: 'h', body: 'b', moments: picks.slice(0, 7), spares: [cut(10, 5)] }, lines, 30, shape)
    expect(long.spares.some((m) => m.endSeconds - m.startSeconds > 4)).toBe(false)
  })

  it('the trailer prompt asks for 3 spares; a highlight reel keeps its 2', () => {
    expect(highlightSystem(30, highlightShape({ maxSeconds: 30, trailer: true }))).toContain(`Also ${TRAILER_SPARE_MOMENTS} spare moments`)
    expect(highlightSystem(30, highlightShape({ maxSeconds: 30 }))).toContain('Also 2 spare moments')
  })
})

describe('a trailer\'s sound', () => {
  it('a whoosh lands on every cut after the first', () => {
    expect(trailerCutTimes([3, 4, 2.5])).toEqual([3, 7])
  })

  it('the bed is ducked under the speech, effects on the cuts and the card, the mix at −14 LUFS', () => {
    const steps = trailerSoundSteps({ speech: '[s]', out: '[a]', speechSeconds: 27, totalSeconds: 29.5, cuts: [3, 7, 11], musicInput: 9, endCard: true }).join(';')
    expect(steps).toContain('[9:a]')
    expect(steps).toContain('sidechaincompress=')
    expect(steps.match(/anoisesrc=/g)).toHaveLength(4)
    expect(steps).toContain('sine=f=52')
    expect(steps).toContain('adelay=27000|27000')
    expect(steps).toContain('loudnorm=I=-14:TP=-1.5')
    // No bed: the speech key goes to a sink, nothing else changes.
    expect(trailerSoundSteps({ speech: '[s]', out: '[a]', speechSeconds: 27, totalSeconds: 27, cuts: [3], musicInput: null, endCard: false }).join(';')).toContain('[tkey]anullsink')
  })

  it('the end card plays after the cuts, and the video runs the cuts plus the card', () => {
    const segments = [0, 10].map((t) => ({ path: '/c.mp4', startSeconds: t, endSeconds: t + 3, crop: { x: 0, y: 0, width: 640, height: 360 }, fit: 'cover', hasAudio: true }))
    const args = buildKitVideoArgs({ canvas: { width: 1080, height: 1920 }, mediaBox: { x: 0, y: 420, width: 1080, height: 1080 }, segments: segments as never, pagePath: '/p.png', outPath: '/o.mp4', trailer: { soundPath: '/sound.wav', endCard: { path: '/card.png', seconds: 2.5 } } })
    const graph = args[args.indexOf('-filter_complex') + 1]
    expect(graph).toContain('[vmain][tcard]concat=n=2:v=1:a=0[v]')
    expect(args[args.indexOf('-t', args.indexOf('-map')) + 1]).toBe('8.500')
    expect(args).not.toContain('-stream_loop')
    // Staging fix: the picture pass takes the finished sound; no clip sound, no lookahead filter in it.
    expect(graph).toContain('[w0][w1]concat=n=2:v=1:a=0[mv]')
    expect(graph).not.toMatch(/\[\d+:a\]aresample=44100,aformat/)
    expect(graph).not.toContain('loudnorm')
    expect(graph).toContain(`[${args.filter((a) => a === '-i').length - 1}:a]aresample=44100,apad=whole_dur=8.500,atrim=duration=8.500[a]`)
    // A plain reel is unchanged.
    const plain = buildKitVideoArgs({ canvas: { width: 1080, height: 1920 }, mediaBox: { x: 0, y: 420, width: 1080, height: 1080 }, segments: segments as never, pagePath: '/p.png', outPath: '/o.mp4' })
    expect(plain[plain.indexOf('-filter_complex') + 1]).not.toContain('sidechaincompress')
  })

  it('the sound is made in a pass of its own: sound only, the bed ducked, effects, −14 LUFS, cuts plus the card long', () => {
    const segments = [0, 10].map((t, i) => ({ path: '/c.mp4', startSeconds: t, endSeconds: t + 3, crop: { x: 0, y: 0, width: 640, height: 360 }, fit: 'cover', hasAudio: i === 0 }))
    const args = buildTrailerSoundArgs({ segments: segments as never, musicPath: '/m.mp3', endCardSeconds: 2.5, outPath: '/s.wav' })
    const graph = args[args.indexOf('-filter_complex') + 1]
    // Every clip is read for its sound only.
    expect(args.filter((a) => a === '-vn')).toHaveLength(2)
    expect(graph).not.toContain(':v]')
    // The silent clip is silence in the join; the bed is the input after it.
    expect(graph).toContain('[a0][a1]concat=n=2:v=0:a=1[ma]')
    expect(graph).toContain('[2:a]aformat=sample_rates=44100')
    expect(graph).toContain('[3:a]aresample=44100')
    expect(graph).toContain('sidechaincompress=')
    expect(graph).toContain('loudnorm=I=-14:TP=-1.5')
    expect(graph).toContain('[triser]')
    expect(args[args.indexOf('-t', args.indexOf('-map')) + 1]).toBe('8.500')
    expect(args).toContain('pcm_s16le')
    // No bed, no card: no music input, no riser.
    const bare = buildTrailerSoundArgs({ segments: segments as never, musicPath: null, endCardSeconds: 0, outPath: '/s.wav' })
    expect(bare).not.toContain('/m.mp3')
    expect(bare[bare.indexOf('-filter_complex') + 1]).not.toContain('[triser]')
  })

  it('review: every cut is whole frames and held to its length in the picture, the sound pinned to stereo', () => {
    const aligned = trailerFrameSegments([{ startSeconds: 7.91, endSeconds: 10.58 }, { startSeconds: 8, endSeconds: 8.001 }])
    expect(aligned[0].endSeconds - aligned[0].startSeconds).toBeCloseTo(80 / 30, 9)
    expect(aligned[1].endSeconds - aligned[1].startSeconds).toBeCloseTo(1 / 30, 9)
    const segments = trailerFrameSegments([0, 10].map((t) => ({ path: '/c.mp4', startSeconds: t, endSeconds: t + 2.5, crop: { x: 0, y: 0, width: 640, height: 360 }, fit: 'cover', hasAudio: true })))
    const args = buildKitVideoArgs({ canvas: { width: 1080, height: 1920 }, mediaBox: { x: 0, y: 420, width: 1080, height: 1080 }, segments: segments as never, pagePath: '/p.png', outPath: '/o.mp4', trailer: { soundPath: '/sound.wav', endCard: null } })
    const graph = args[args.indexOf('-filter_complex') + 1]
    expect(graph).toContain('[v1]tpad=stop_mode=clone:stop_duration=0.2,trim=duration=2.500,setpts=PTS-STARTPTS[w1]')
    expect(graph).toContain('[w0][w1]concat=n=2:v=1:a=0[mv]')
    const sound = buildTrailerSoundArgs({ segments: segments as never, musicPath: null, endCardSeconds: 0, outPath: '/s.wav' })
    expect(sound[sound.indexOf('-filter_complex') + 1]).toMatch(/aformat=sample_fmts=s16:channel_layouts=stereo\[a\]$/)
    expect(sound.slice(sound.indexOf('-ac'), sound.indexOf('-ac') + 2)).toEqual(['-ac', '2'])
  })

  it('the music never holds the trailer: a slow, failed or unconfigured call is no bed', async () => {
    const slow = vi.fn(() => new Promise<never>(() => {}))
    expect(await trailerMusic({ brief: 'x', seconds: 30, timeoutMs: 5_000, attribution: { workspaceId: 'w' }, externalId: 'r', create: slow as never })).toBeNull()
    const broken = vi.fn(async () => { throw new Error('provider_not_configured') })
    expect(await trailerMusic({ brief: 'x', seconds: 30, timeoutMs: 30_000, attribution: { workspaceId: 'w' }, externalId: 'r', create: broken as never })).toBeNull()
  })
})

describe('review — what is not a trailer, and an 8-cut trailer is a request that reads back', () => {
  it('a trailer that is the subject, a promo code, a short clip or a fast-paced reel is no trailer ask', () => {
    for (const ask of ['make a short clip of this podcast', 'use the promo code SAVE20 in the caption', 'make a reel about the new GTA 6 trailer', 'a fast-paced reel of this']) expect(asksForTrailer(ask)).toBe(false)
    for (const ask of ['a 30-second teaser of this podcast', 'cut a promo video from this', 'turn this into a trailer', 'make a punchy teaser']) expect(asksForTrailer(ask)).toBe(true)
  })

  it('a trailer page of 8 cuts is stored and read back', async () => {
    const { highlightReelPage } = await import('../highlight-reel')
    const { styledPageSchema } = await import('../styled-request')
    const clip = { postUrl: 'https://youtu.be/x', platform: 'youtube', account: 'Pod', url: 'https://youtu.be/x', storagePath: 'p', storageProvider: 'supabase', width: 1920, height: 1080, window: { startSeconds: 0, endSeconds: 3 }, clean: { x: 0, y: 0, width: 1, height: 1 }, focus: { x: 0.5, y: 0.5 }, hasAudio: true, shows: 'cut' }
    const template = { role: 'reel', kind: 'video', headline: 'h', body: 'b', clipMoment: '', moreClips: [], alternates: [] }
    const page = highlightReelPage(template as never, Array.from({ length: 8 }, (_, i) => ({ ...clip, window: { startSeconds: i * 100, endSeconds: i * 100 + 3 } })) as never, { headline: 'h', body: 'b' }, 8)
    expect(page.moreClips).toHaveLength(7)
    const read = styledPageSchema.safeParse(page)
    expect(read.success).toBe(true)
    expect(read.success && read.data.moreClips).toHaveLength(7)
  })
})
