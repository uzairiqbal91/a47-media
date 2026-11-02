/**
 * ENG-1835 (Aurum, 2 Nov: "a 30-second teaser … quick cuts of short clips that build hype" came back as
 * one long clip, twice) — a trailer: 6–8 cuts of 2–5 s from across the episode, a music bed ducked
 * under the speakers, a whoosh on every cut and a riser and hit into a "Watch the full episode" card.
 */
import { describe, expect, it, vi } from 'vitest'

import type { TranscriptLine } from '@/lib/ingest/youtube-moment'
import { buildKitVideoArgs } from '../compose-kit-page'
import { asksForTrailer, fitHighlights, highlightLimitSeconds, highlightShape, TRAILER } from '../highlight-reel'
import { cutsSecondsOf } from '../styled-video-maker'
import { trailerCutTimes, trailerMusic, trailerSoundSteps } from '../trailer-sound'
import { highlightSystem, readTalkHighlights } from '../youtube-storyboard'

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
  it('5–8 cuts of 2–5 s, inside its time less the end card', () => {
    const shape = highlightShape({ maxSeconds: 30, trailer: true })
    expect(shape).toMatchObject({ min: 5, max: 8, momentMin: 2, momentMax: 5, cutsSeconds: 27.5 })
    expect(highlightShape({ maxSeconds: 60 })).toMatchObject({ min: 3, max: 5, cutsSeconds: 60 })
    const ranked = Array.from({ length: 10 }, (_, i) => ({ startSeconds: i * 100, endSeconds: i * 100 + 2.8 }))
    expect(fitHighlights(ranked, shape.cutsSeconds, 0.5, shape.max)).toHaveLength(8)
    expect(cutsSecondsOf({ moments: { url: '', slides: 8, subtitles: [], highlight: { maxSeconds: 30, trailer: true } } } as never)).toBe(27.5)
    expect(cutsSecondsOf({ moments: { url: '', slides: 5, subtitles: [], highlight: { maxSeconds: 60 } } } as never)).toBe(60)
  })

  it('the transcript pick asks for 8 hype moments of 2–5 s spread across the whole video, and keeps them in the order said', () => {
    const shape = highlightShape({ maxSeconds: 30, trailer: true })
    const system = highlightSystem(30, shape)
    expect(system).toContain('TRAILER')
    expect(system).toContain('Pick the 8 moments')
    expect(system).toContain('2–5 seconds')
    expect(system).toContain('a different part of it each')
    const lines: TranscriptLine[] = Array.from({ length: 360 }, (_, i) => ({ start: i * 10, end: i * 10 + 10, text: `Line ${i} says something bold about the money we lost.` }))
    const cut = (n: number, seconds = 2.8) => ({ start: n * 300, end: n * 300 + seconds, quote: `Line ${n * 30} says something bold`, shows: `Cut ${n}` })
    const got = readTalkHighlights({ headline: 'The episode', body: 'Why watch.', moments: [cut(9), cut(1), cut(5), cut(3, 12), cut(7), cut(2), cut(8), cut(4), cut(6), cut(10)] }, lines, 30, shape)
    // A 12 s moment is no trailer cut; the strongest 8 that fit, in the order said.
    expect(got.moments.map((m) => m.startSeconds)).toEqual([300, 600, 1200, 1500, 1800, 2100, 2400, 2700])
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
    const args = buildKitVideoArgs({ canvas: { width: 1080, height: 1920 }, mediaBox: { x: 0, y: 420, width: 1080, height: 1080 }, segments: segments as never, pagePath: '/p.png', outPath: '/o.mp4', trailer: { musicPath: '/m.mp3', endCard: { path: '/card.png', seconds: 2.5 } } })
    const graph = args[args.indexOf('-filter_complex') + 1]
    expect(graph).toContain('[vmain][tcard]concat=n=2:v=1:a=0[v]')
    expect(args[args.indexOf('-t', args.indexOf('-map')) + 1]).toBe('8.500')
    expect(args).not.toContain('-stream_loop')
    // A plain reel is unchanged.
    const plain = buildKitVideoArgs({ canvas: { width: 1080, height: 1920 }, mediaBox: { x: 0, y: 420, width: 1080, height: 1080 }, segments: segments as never, pagePath: '/p.png', outPath: '/o.mp4' })
    expect(plain[plain.indexOf('-filter_complex') + 1]).not.toContain('sidechaincompress')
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
