// @vitest-environment node
/**
 * ENG-1180 (A10) — subtitles of what people say: only with speech and nothing burned in already;
 * a few words at a time, never across a pause or a sentence; in a band clear of the headline, logo,
 * faces and on-screen text; one overlay track; the transcription's cost recorded.
 */
import { describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ execArgs: [] as string[][] }))
vi.mock('node:child_process', async (orig) => {
  const real = await orig<typeof import('node:child_process')>()
  const execFile = (...args: unknown[]) => {
    io.execArgs.push(args[1] as string[])
    const cb = args[args.length - 1] as (e: Error | null, out: { stdout: string; stderr: string }) => void
    cb(null, { stdout: '', stderr: '' })
  }
  return { ...real, execFile }
})
vi.mock('node:fs/promises', async (orig) => ({ ...(await orig<typeof import('node:fs/promises')>()), readFile: vi.fn(async () => Buffer.from('audio')) }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), ffmpegBinaryPath: () => '/bin/ffmpeg' }))

import { planReelLayout } from '../brand-reel-layout'
import { buildBrandReelArgs } from '../compose-brand-reel'
import { cachedSubtitleWords, clearSubtitleBand, joinedSubtitleSkipReason, ownSubtitleSpans, wordsOutside, mergeShortEntries, subtitleBand, subtitleWordsCache, subtitleCues, subtitleFrames, subtitleSkipReason, transcribeReelWindow, garbledWords, wordsFromWhisper, SUBTITLE_BAND_HEIGHT } from '../reel-subtitles'
import { BUILT_IN_RECIPES, describeRecipe, reelStyleRecipeSchema } from '../reel-style-recipe'
import { REEL_SAFE_RECT, boxesOverlap, boxBottom } from '../reel-safe-zone'

const w = (text: string, start: number, end = start + 0.3) => ({ text, start, end })

describe('when there are subtitles', () => {
  it('speech, and nothing burned in during the window', () => {
    const window = { startSeconds: 10, endSeconds: 30 }
    expect(subtitleSkipReason({ language: 'en', spoken_words: 'hello there' }, window)).toBeNull()
    expect(subtitleSkipReason({ language: 'none', spoken_words: '' }, window)).toBe('no_speech')
    expect(subtitleSkipReason(null, window)).toBe('no_speech')
    expect(subtitleSkipReason({ language: 'en', spoken_words: 'hi', clutter: [{ kind: 'captions', from_seconds: 12, to_seconds: 20 }] }, window)).toBe('already_captioned')
    // Captions only outside the window do not count.
    expect(subtitleSkipReason({ language: 'en', spoken_words: 'hi', clutter: [{ kind: 'captions', from_seconds: 31, to_seconds: 40 }] }, window)).toBeNull()
  })

  it('a recipe says none unless the brand shows them; the sentence says so when it does', () => {
    expect(reelStyleRecipeSchema.parse({}).subtitles.show).toBe(false)
    expect(BUILT_IN_RECIPES.headline_top.subtitles.show).toBe(false)
    const on = reelStyleRecipeSchema.parse({ ...BUILT_IN_RECIPES.headline_top, subtitles: { show: true, style: 'word_highlight', box: 'box' } })
    expect(describeRecipe(on)).toMatch(/Subtitles of what people say, the spoken word lit up, on a dark box\.$/)
  })
})

describe('ENG-1199 — several clips joined', () => {
  const clip = (analysis: Record<string, unknown> | null, crop: { top: number; bottom: number } | null = null) => ({ analysis: analysis as never, crop, window: { startSeconds: 0, endSeconds: 20 } })
  it('subtitled when any clip speaks; not when a clip still shows captions; a cropped-off caption does not count', () => {
    expect(joinedSubtitleSkipReason([clip({ language: 'none', spoken_words: '' }), clip({ language: 'en', spoken_words: 'hi' })])).toBeNull()
    expect(joinedSubtitleSkipReason([clip({ language: 'none', spoken_words: '' }), clip(null)])).toBe('no_speech')
    const captioned = { language: 'en', spoken_words: 'hi', clutter: [{ kind: 'captions', top: 0.05, bottom: 0.12, from_seconds: 0, to_seconds: 20 }] }
    expect(joinedSubtitleSkipReason([clip(captioned)])).toBe('already_captioned')
    expect(joinedSubtitleSkipReason([clip(captioned, { top: 0.14, bottom: 0 })])).toBeNull()
  })
  it('a band clear of boxes drawn on the frame and frame bands', () => {
    const band = clearSubtitleBand([{ x: 65, y: 1000, width: 950, height: 248 }], [{ top: 700, bottom: 900 }])!
    // Clear of the drawn box (with its gap) and of the frame band; the gap between them is too small, so it sits above.
    expect(band.y + band.height).toBeLessThanOrEqual(700)
    expect(band.y).toBeGreaterThanOrEqual(269)
    expect(clearSubtitleBand([], [{ top: 0, bottom: 1920 }])).toBeNull()
  })
})

describe('words and cues', () => {
  it('Whisper chunks → words in the window, from the reel\'s start', () => {
    expect(wordsFromWhisper([{ text: ' Hello', timestamp: [0.5, 0.9] }, { text: 'late', timestamp: [40, 41] }, { text: '', timestamp: [1, 2] }], 0, 30))
      .toEqual([{ text: 'Hello', start: 0.5, end: 0.9 }])
    expect(wordsFromWhisper(null, 0, 30)).toEqual([])
  })

  it('at most 4 words, never across a pause or a sentence end; each holds a moment, never into the next', () => {
    const cues = subtitleCues([w('One', 0), w('two', 0.4), w('three', 0.8), w('four', 1.2), w('five', 1.6), w('after', 3.5), w('pause.', 3.9), w('New', 4.3)])
    expect(cues.map((c) => c.words.map((x) => x.text).join(' '))).toEqual(['One two three four', 'five', 'after pause.', 'New'])
    expect(cues[0].end).toBeLessThanOrEqual(cues[1].start)
    expect(cues[1].end - cues[1].start).toBeGreaterThanOrEqual(0.5)
    expect(subtitleCues([w('a', 0), w('b', 0.4)], [0.35]).length).toBe(2)
  })

  it('lines: one image a cue; word_highlight: one a word, back to back', () => {
    const cues = subtitleCues([w('One', 0), w('two', 0.4), w('three', 0.8)])
    expect(subtitleFrames(cues, 'lines')).toEqual([{ cue: 0, lit: null, from: 0, to: cues[0].end }])
    const lit = subtitleFrames(cues, 'word_highlight')
    expect(lit.map((f) => [f.lit, f.from, f.to])).toEqual([[0, 0, 0.4], [1, 0.4, 0.8], [2, 0.8, cues[0].end]])
  })
})

describe('ENG-1202 — kept words', () => {
  it('kept in the clip\'s time; reused for a window inside what was transcribed, from the new start', () => {
    const cache = subtitleWordsCache('u/clip.mp4', 10, 20, [w('Hello', 1), w('there', 15)])
    expect(cache).toMatchObject({ storage_path: 'u/clip.mp4', from: 10, to: 30, words: [{ text: 'Hello', start: 11 }, { text: 'there', start: 25 }] })
    // A trim to 12–27 s: the words inside it, timed from 12 s.
    expect(cachedSubtitleWords(cache, 'u/clip.mp4', 12, 15)).toEqual([{ text: 'there', start: 13, end: 13.3 }])
  })
  it('never for another clip, a window past what was transcribed, or nothing kept', () => {
    const cache = subtitleWordsCache('u/clip.mp4', 10, 20, [w('Hello', 1)])
    expect(cachedSubtitleWords(cache, 'u/other.mp4', 10, 20)).toBeNull()
    expect(cachedSubtitleWords(cache, 'u/clip.mp4', 5, 20)).toBeNull()
    expect(cachedSubtitleWords(cache, 'u/clip.mp4', 10, 25)).toBeNull()
    expect(cachedSubtitleWords(null, 'u/clip.mp4', 10, 20)).toBeNull()
    expect(cachedSubtitleWords(cache, null, 10, 20)).toBeNull()
    // Transcribed and silent: an empty list is still an answer (no second call).
    expect(cachedSubtitleWords(subtitleWordsCache('u/clip.mp4', 10, 20, []), 'u/clip.mp4', 10, 20)).toEqual([])
  })
})

describe('the track', () => {
  it('an entry shorter than one 1/25 s step is folded into its neighbour, the total kept', () => {
    const merged = mergeShortEntries([{ seconds: 0.02 }, { seconds: 1 }, { seconds: 0.03 }, { seconds: 2 }])
    expect(merged).toHaveLength(2)
    expect(merged[0].seconds).toBeCloseTo(1.05)
    expect(merged[1].seconds).toBe(2)
  })
})

describe('where they sit', () => {
  const layout = planReelLayout({ template: 'headline_top', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: [140], logo: null })

  it('the lowest band in the safe zone, clear of the headline', () => {
    const band = subtitleBand(layout)!
    expect(boxBottom(band)).toBeLessThanOrEqual(boxBottom(REEL_SAFE_RECT))
    expect(band.y).toBeGreaterThanOrEqual(REEL_SAFE_RECT.y)
    expect(band.height).toBe(SUBTITLE_BAND_HEIGHT)
    expect(boxesOverlap(band, layout.headline!.box)).toBe(false)
  })

  it('never over a face; none when nothing is clear', () => {
    const faced = planReelLayout({ template: 'headline_top', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: [140], logo: null, keepClear: [{ top: 0.5, bottom: 0.66, kind: 'face' }] })
    const band = subtitleBand(faced, [{ top: 0.5, bottom: 0.66, kind: 'face' }])!
    expect(boxBottom(band) <= 960 || band.y >= 1267).toBe(true)
    const blocked = planReelLayout({ template: 'headline_top', sourceWidth: 1080, sourceHeight: 1920, headlineHeights: [140], logo: null, keepClear: [{ top: 0.1, bottom: 0.95, kind: 'face' }] })
    expect(subtitleBand(blocked, [{ top: 0.1, bottom: 0.95, kind: 'face' }])).toBeNull()
  })

  it('one more input: the track, over the brand layer, before an end card', () => {
    const args = buildBrandReelArgs({ clipPath: 'in.mp4', overlayPath: 'o.png', outPath: 'out.mp4', groundHex: '#000000', startSeconds: 0, durationSeconds: 20, layout, subtitles: { listPath: 'subs.ffconcat', y: 1000 }, endCard: { path: 'card.png', seconds: 2 } })
    const joined = args.join(' ')
    expect(joined).toContain('-f concat -safe 0 -i subs.ffconcat')
    expect(joined).toContain('[base][1:v]overlay=0:0:eof_action=repeat:format=auto[branded]')
    expect(joined).toContain('[2:v]format=rgba,setpts=PTS-STARTPTS[subs]')
    expect(joined).toContain('[branded][subs]overlay=0:1000:eof_action=pass:format=auto[v]')
    // The card's input comes after the track's.
    expect(joined).toContain('[3:v]fps=')
  })
})

describe('transcribeReelWindow', () => {
  function service() {
    const removed: string[][] = []
    const uploads: string[][] = []
    const inserted: Array<Record<string, unknown>> = []
    return {
      removed, inserted, uploads,
      client: {
        storage: { from: () => ({
          upload: async (path: string, _b: unknown, opts: { contentType: string }) => { uploads.push([path, opts.contentType]); return { error: null } },
          createSignedUrl: async () => ({ data: { signedUrl: 'https://signed/audio.m4a' }, error: null }),
          remove: async (paths: string[]) => { removed.push(paths); return { error: null } },
        }) },
        from: () => ({ insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null } } }),
      } as never,
    }
  }
  const params = { clipPath: '/clip.mp4', startSeconds: 12, durationSeconds: 20, workDir: '/tmp', workspaceId: 'ws-1', ownerUserId: 'u-1', planItemId: '44444444-4444-4444-8444-444444444444', externalId: 'reel-1:reel-subtitles:1:1', language: 'en', budgetMs: 120_000 }

  const or = (words: unknown[], cost = 0.0005) => new Response(JSON.stringify({ text: 'x', words, usage: { cost, seconds: 20 } }))
  const route = (handlers: Record<string, () => Response | Promise<Response>>) => vi.fn(async (url: string) => {
    const hit = Object.entries(handlers).find(([host]) => url.includes(host))
    if (!hit) throw new Error(`unexpected ${url}`)
    return hit[1]()
  })
  const keys = () => { process.env.OPENROUTER_API_KEY = 'or'; process.env.FAL_KEY = 'fal'; process.env.ELEVENLABS_API_KEY = 'el' }

  const garbled = [{ word: 'The', start: 18.52, end: 18.54 }, { word: 'President', start: 18.54, end: 18.56 }, { word: 'President', start: 18.56, end: 18.58 }, { word: 'Trump', start: 18.58, end: 18.6 }]

  it('ENG-1317 — fal\'s Whisper first: the signed link, its cost recorded, the upload deleted', async () => {
    keys()
    const s = service()
    const fetchImpl = route({ 'fal.run': () => new Response(JSON.stringify({ chunks: [{ text: 'Hi', timestamp: [0.2, 0.5] }] })) })
    const out = await transcribeReelWindow(s.client, params, { fetchImpl: fetchImpl as never })
    expect(out).toMatchObject({ ok: true, words: [{ text: 'Hi', start: 0.2, end: 0.5 }], costs: [{ provider: 'fal', recorded: true }] })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(io.execArgs[0]).toEqual(expect.arrayContaining(['-ss', '12.000', '-t', '20.000', '-vn']))
    expect(JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toMatchObject({ audio_url: 'https://signed/audio.m4a', chunk_level: 'word', language: 'en' })
    expect(s.inserted[0]).toMatchObject({ provider: 'fal', operation: 'reel_subtitles', external_id: 'reel-1:reel-subtitles:1:1', plan_item_id: '44444444-4444-4444-8444-444444444444' })
    expect(s.removed).toHaveLength(1)
    // WAV: the private bucket refuses audio/mp4 (review, 9 Oct).
    expect(s.uploads[0][1]).toBe('audio/wav')
    expect(io.execArgs[0]).toContain('pcm_s16le')
  })

  it('ENG-1317 — fal locked for a top-up (15 Oct): Whisper through OpenRouter, the audio inline, its reported cost', async () => {
    keys()
    const s = service()
    const fetchImpl = route({ 'fal.run': () => new Response('{"detail":"User is locked. Reason: TOP_UP."}', { status: 403 }), 'openrouter.ai': () => or([{ word: 'Hi', start: 0.2, end: 0.5 }]) })
    const out = await transcribeReelWindow(s.client, params, { fetchImpl: fetchImpl as never })
    expect(out).toMatchObject({ ok: true, words: [{ text: 'Hi', start: 0.2, end: 0.5 }] })
    expect(out.costs.map((c) => c.provider)).toEqual(['fal', 'openrouter'])
    const body = JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body as string)
    expect(body).toMatchObject({ model: 'openai/whisper-large-v3', input_audio: { format: 'wav' }, response_format: 'verbose_json', timestamp_granularities: ['word'], language: 'en', provider: { order: ['together'], allow_fallbacks: false } })
    expect(s.inserted[1]).toMatchObject({ provider: 'openrouter', basis: 'reported', cost_usd: 0.0005 })
  })

  it('ENG-1317 — a garbled OpenRouter answer is not used: ElevenLabs Scribe v2 hears it', async () => {
    keys()
    const fetchImpl = route({
      'fal.run': () => new Response('{"detail":"User is locked. Reason: TOP_UP."}', { status: 403 }),
      'openrouter.ai': () => or(garbled, 0.0006),
      'api.elevenlabs.io': () => new Response(JSON.stringify({ words: [{ text: 'Hi', start: 0.2, end: 0.5, type: 'word' }, { text: ' ', start: 0.5, end: 0.6, type: 'spacing' }] })),
    })
    const out = await transcribeReelWindow(service().client, params, { fetchImpl: fetchImpl as never })
    expect(out).toMatchObject({ ok: true, words: [{ text: 'Hi', start: 0.2, end: 0.5 }] })
    expect(out.ok && out.words).toHaveLength(1)
    expect(out.costs.map((c) => c.provider)).toEqual(['fal', 'openrouter', 'elevenlabs'])
    const form = (fetchImpl.mock.calls[2] as unknown as [string, RequestInit])[1].body as FormData
    expect(form.get('model_id')).toBe('scribe_v2')
    expect(form.get('timestamps_granularity')).toBe('word')
  })

  it('ENG-1317 — garbledWords: blinks or one word over and over; ordinary speech passes (PURE)', () => {
    expect(garbledWords(garbled.map((g) => ({ text: g.word, start: g.start, end: g.end })))).toBe(true)
    expect(garbledWords([w('no', 1), w('no', 1.3), w('no', 1.6), w('no', 1.9)])).toBe(true)
    expect(garbledWords([w('That\'s', 0), w('another', 0.3), w('thing', 0.6), w('we', 0.9), w('discussed', 1.2)])).toBe(false)
    expect(garbledWords([w('Hi', 0)])).toBe(false)
  })

  it('ENG-1317 — all three failing: each says why; a long window is not sent inline', async () => {
    keys()
    const fetchImpl = route({ 'fal.run': () => new Response('{"detail":"User is locked. Reason: TOP_UP."}', { status: 403 }), 'openrouter.ai': () => new Response('x', { status: 500 }), 'api.elevenlabs.io': () => new Response('quota', { status: 401 }) })
    const out = await transcribeReelWindow(service().client, params, { fetchImpl: fetchImpl as never })
    expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/fal: HTTP 403 .*TOP_UP.*openrouter: HTTP 500.*elevenlabs: HTTP 401/) })
    const long = route({ 'fal.run': () => new Response('locked', { status: 403 }), 'api.elevenlabs.io': () => new Response(JSON.stringify({ words: [] })) })
    expect(await transcribeReelWindow(service().client, { ...params, durationSeconds: 900 }, { fetchImpl: long as never })).toMatchObject({ ok: true })
    expect(long.mock.calls.map((c) => (c as unknown as [string])[0])).not.toContainEqual(expect.stringContaining('openrouter'))
  })

  it('a call that timed out is still recorded; with no time left, none is made', async () => {
    keys()
    delete process.env.OPENROUTER_API_KEY
    delete process.env.ELEVENLABS_API_KEY
    const out = await transcribeReelWindow(service().client, params, { fetchImpl: vi.fn(async () => { throw new Error('The operation was aborted due to timeout') }) as never })
    expect(out).toMatchObject({ ok: false, costs: [{ provider: 'fal' }] })
    const fetchImpl = vi.fn()
    expect(await transcribeReelWindow(service().client, { ...params, budgetMs: 1_000 }, { fetchImpl: fetchImpl as never })).toMatchObject({ ok: false, reason: expect.stringMatching(/no time/) })
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('render — subtitles never cost the reel', () => {
  it('a reel the subtitles break is made again without them; the cover avoids subtitle frames', async () => {
    const composeCalls: Array<Record<string, unknown>> = []
    vi.resetModules()
    vi.doMock('../compose-brand-reel', () => ({
      composeBrandReel: vi.fn(async (p: Record<string, unknown>) => {
        composeCalls.push(p)
        if (p.subtitles) throw new Error('ffmpeg: concat input refused')
        return { path: 'out.mp4', durationSeconds: 10, fileSizeBytes: 1, hasAudio: true }
      }),
    }))
    const { renderBrandReel } = await import('../render-brand-reel')
    const { BUILT_IN_RECIPES: R } = await import('../reel-style-recipe')
    const recipe = { ...R.headline_top, subtitles: { show: true, style: 'lines' as const, box: 'none' as const, highlight: 'accent' as const, case: 'as_written' as const } }
    const { mkdtemp } = await import('node:fs/promises')
    const { tmpdir } = await import('node:os')
    const dir = await mkdtemp(`${tmpdir()}/sub-`)
    const out = await renderBrandReel({
      clipPath: 'in.mp4', workDir: dir, outPath: `${dir}/r.mp4`, sourceWidth: 1080, sourceHeight: 1920, startSeconds: 0, durationSeconds: 10,
      template: 'headline_top', headline: 'Metro line opens', recipe, spokenWords: [w('Hello', 0.5), w('there', 0.9)],
      branding: { colors: { groundHex: '#101820', accentHex: '#e4572e', inkHex: '#ffffff' }, fontSource: 'template_default', logo: null, logoSource: 'none' } as never,
    })
    expect(composeCalls).toHaveLength(2)
    expect(composeCalls[1].subtitles).toBeUndefined()
    expect(out.subtitles).toEqual({ leftOut: 'failed' })
    vi.doUnmock('../compose-brand-reel')
  })
})

describe('ENG-1280 — a video style\'s own size and words per cue', () => {
  const said = ['Meta', 'just', 'shipped', 'Muse', 'to', 'everyone', 'today'].map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 }))
  it('cues hold the style\'s words per cue (3), not the reel drawer\'s 4', () => {
    expect(subtitleCues(said, [], 3).map((c) => c.words.length)).toEqual([3, 3, 1])
    expect(subtitleCues(said).map((c) => c.words.length)).toEqual([4, 3])
  })
  it('the reel drawer still splits a 4-word run over 30 characters (morning reels unchanged)', () => {
    const long = ['Abcdefgh', 'Ijklmnop', 'Qrstuvwx', 'Yzab'].map((text, i) => ({ text, start: i * 0.3, end: i * 0.3 + 0.25 })) // 31 characters
    expect(subtitleCues(long).map((c) => c.words.length)).toEqual([3, 1])
  })
  it('the A47 News reel (clip at y 1100–1920): two lines are not clear under the safe area, one line is', async () => {
    const { kitSubtitleAvoid } = await import('../compose-kit-page')
    const avoid = kitSubtitleAvoid({ x: 0, y: 1100, width: 1080, height: 820 }, 1920, [])
    const lineHeight = Math.round(46 * 1.22)
    expect(clearSubtitleBand(avoid.boxes, avoid.bands, 2 * lineHeight + 44)).toBeNull()
    const one = clearSubtitleBand(avoid.boxes, avoid.bands, lineHeight + 44)
    expect(one).not.toBeNull()
    expect(one!.y).toBeGreaterThanOrEqual(1100)
  })
})

describe('ENG-1294 — a clip\'s own subtitles switch ours off (Andre, 14 Oct)', () => {
  const speech = { language: 'English', spoken_words: 'We launch today.' }
  const window = { startSeconds: 5, endSeconds: 25 }
  it('subtitles in the window: already captioned; outside it or none: ours come on', () => {
    expect(subtitleSkipReason({ ...speech, subtitles: [{ from_seconds: null, to_seconds: null }] }, window)).toBe('already_captioned')
    expect(subtitleSkipReason({ ...speech, subtitles: [{ from_seconds: 30, to_seconds: 40 }] }, window)).toBeNull()
    expect(subtitleSkipReason({ ...speech, subtitles: [] }, window)).toBeNull()
    expect(subtitleSkipReason({ ...speech }, window)).toBeNull()
  })
  it('in a montage, a clip\'s own subtitles count even under a crop (they are never cropped off)', () => {
    const clip = { analysis: { ...speech, clutter: [], subtitles: [{ top: 0.85, bottom: 0.95, from_seconds: null, to_seconds: null }] }, crop: { top: 0, bottom: 0.2 }, window }
    expect(joinedSubtitleSkipReason([clip])).toBe('already_captioned')
  })
  it('a montage with one own-subtitled clip and one without: ours come on, left off over that clip only (review of #1680)', () => {
    const own = { analysis: { ...speech, clutter: [], subtitles: [{ top: 0.85, bottom: 0.95, from_seconds: null, to_seconds: null }] }, crop: null, window }
    const plain = { analysis: { ...speech, clutter: [] }, crop: null, window }
    expect(joinedSubtitleSkipReason([own, plain])).toBeNull()
    const spans = ownSubtitleSpans([{ seconds: 8, ownSubtitles: true }, { seconds: 6, ownSubtitles: false }, { seconds: 5, ownSubtitles: true }], 2)
    expect(spans).toEqual([{ from: 2, to: 10 }, { from: 16, to: 21 }])
    const words = [{ text: 'a', start: 3, end: 3.4 }, { text: 'b', start: 11, end: 11.5 }, { text: 'c', start: 9.8, end: 10.4 }, { text: 'd', start: 17, end: 17.3 }]
    // "c" straddles the cut: it belongs where its middle (10.1 s) falls.
    expect(wordsOutside(words, spans).map((w) => w.text)).toEqual(['b', 'c'])
  })
})

describe('ENG-1504 (V6) — a song\'s lyrics are not subtitled', () => {
  it('a clip whose words are sung gets no subtitles; spoken words still do', async () => {
    const { subtitleSkipReason } = await import('../reel-subtitles')
    const window = { startSeconds: 0, endSeconds: 20 }
    expect(subtitleSkipReason({ language: 'Arabic', spoken_words: 'ya habibi ya nour el ein', sung: true }, window)).toBe('no_speech')
    expect(subtitleSkipReason({ language: 'Arabic', spoken_words: 'the food here is great', sung: false }, window)).toBeNull()
    expect(subtitleSkipReason({ language: 'Arabic', spoken_words: 'the food here is great' }, window)).toBeNull()
  })

  it('the watch is asked whether the words are sung, and never to translate lyrics', async () => {
    const { REEL_WATCH_SYSTEM, reelWatchReplySchema, REEL_WATCH_EXAMPLE } = await import('../reel-watch')
    expect(REEL_WATCH_SYSTEM).toContain('- sung: true when the words heard in your window are mostly SUNG')
    expect(REEL_WATCH_SYSTEM).toContain('(never a song\'s lyrics)')
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, sung: true }).sung).toBe(true)
    expect(reelWatchReplySchema.parse({ ...REEL_WATCH_EXAMPLE, sung: 'maybe' }).sung).toBe(false)
  })
})
