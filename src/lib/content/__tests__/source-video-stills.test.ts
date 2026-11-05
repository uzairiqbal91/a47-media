/**
 * ENG-1820 (4/4) — stills from the YouTube video a carousel was made from: at the quotes' moments,
 * one frame read from each section's file (no re-encode), repeats of one shot dropped, stored once per
 * run, claimed against a second render, hard-stopped at the deadline, and never a failure of the deck.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { deckStillChoices, framesInSection, slidesShowingStill, slidesWithoutPicturePlace, hashDistance, offsetInSection, quotedSpeakers, speakerAt, stillFrameFilter, stillTimes, videoStillsForDeck, youtubeVideoSource, MAX_VIDEO_STILL_CANDIDATES, MAX_VIDEO_STILLS, MAX_VIDEO_STILLS_FOR_PANELS, SECTION_CONCURRENCY, type StillDeps } from '@/lib/content/source-video-stills'
import { VERBATIM_QUOTES_LABEL, VIDEO_SUMMARY_LABEL } from '@/lib/ingest/youtube-quote-bank-format'
import type { Source } from '@/lib/content/sources'

const EXCERPT = `[Spoken on camera] ${VERBATIM_QUOTES_LABEL} [45:22] Gary Ting: "a" [12:05] Gary Ting: "b" [1:02:03] (speaker not named): "c" ${VIDEO_SUMMARY_LABEL} [00:00] Intro. [20:00] Prep. [30:10] Scrutiny. [50:00] Control.`
const VIDEO: Source = { url: 'https://www.youtube.com/watch?v=EqhHiUJE8d0', source_class: 'video', source_name: 'Aurum Story', title: 'The Real Price of Going Public', excerpt: EXCERPT }
const NEWS: Source = { url: 'https://www.reuters.com/x' }

function fakeStorage(stored: Array<{ name: string; created_at?: string }> = []) {
  const uploads: string[] = []
  const bucket = {
    list: vi.fn(async () => ({ data: stored, error: null })),
    upload: vi.fn(async (path: string) => { uploads.push(path); return { error: null } }),
    // The bucket is private: only a signed URL reaches the matcher.
    createSignedUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://cdn.example/A47/${path}?token=t` }, error: null })),
  }
  return { client: { storage: { from: vi.fn(() => bucket) } } as unknown as SupabaseClient, uploads }
}

// Rows of a 64x64 Hadamard matrix: every two are 32 bits apart, so every frame is a different shot.
const SHOTS = Array.from({ length: 64 }, (_, i) => Array.from({ length: 64 }, (_, j) => {
  let bits = i & j, ones = 0
  while (bits) { ones += bits & 1; bits >>= 1 }
  return String(ones % 2)
}).join(''))
let shot = 0
function deps(over: Partial<StillDeps> = {}): StillDeps {
  return {
    runSection: vi.fn(async () => ({ ok: true as const, fileUrl: 'https://api.apify.com/kv/s.mp4', runId: 'r', costUsd: 0.065 })),
    grabFrames: vi.fn(async (_url: string, offsets: number[]) => offsets.map(() => Buffer.from('jpg'))),
    // Every frame a different shot unless a test says otherwise.
    frameHash: vi.fn(async () => SHOTS[shot++ % SHOTS.length]),
    ...over,
  }
}
const ok = (deadline = Date.now() + 120_000) => ({ runId: 'run-1', workspaceId: 'ws', deadline })

describe('pure parts', () => {
  it('finds the pasted YouTube video; a news page or a TikTok is not one', () => {
    expect(youtubeVideoSource([NEWS, VIDEO])).toMatchObject({ id: 'EqhHiUJE8d0', channel: 'Aurum Story' })
    expect(youtubeVideoSource([NEWS, { url: 'https://www.tiktok.com/@a/video/1', source_class: 'video' }])).toBeNull()
  })

  it('the exact quotes\' moments first, in order; topped up from the summary, spread, never two within 20 s', () => {
    expect(stillTimes(EXCERPT, 3)).toEqual([725, 2722, 3723])
    expect(stillTimes(EXCERPT, 4)).toEqual([0, 725, 2722, 3723])
    expect(stillTimes('[Spoken on camera] no times', 3)).toEqual([])
  })

  it('ENG-1893 — with quoteMoments, one quote per slide and the panels\' moments spread over the video (Andre: "spread across video")', () => {
    // 3 slides, 8 panels: the 3 quotes, then 5 evenly over 0–1:02:03 (the excerpt's first to last timestamp).
    expect(stillTimes(EXCERPT, 8, 3)).toEqual([372, 725, 1117, 1862, 2606, 2722, 3351, 3723])
    // Fewer quotes than slides: topped up from the summary, as before.
    expect(stillTimes(EXCERPT, 6, 4)).toEqual([0, 725, 931, 2722, 2792, 3723])
    // Never two within 20 s; quoteMoments at or above count is the old behaviour.
    const spread = stillTimes(EXCERPT, 8, 3)
    spread.forEach((t, i) => i > 0 && expect(t - spread[i - 1]).toBeGreaterThanOrEqual(20))
    expect(stillTimes(EXCERPT, 3, 3)).toEqual(stillTimes(EXCERPT, 3))
    expect(stillTimes('[Spoken on camera] no times', 8, 3)).toEqual([])
  })

  it('the frame is read two seconds into its section (a cheap 4K decode), the moment before the quote', () => {
    expect(offsetInSection(2722)).toBe(1.5)
    expect(offsetInSection(0)).toBe(0.5)
    expect(quotedSpeakers(EXCERPT)).toEqual(['Gary Ting'])
    expect(hashDistance('1011', '0001')).toBe(2)
  })

  it('ENG-1893 — three frames a second apart from each section, all inside its ~4 s file', () => {
    expect(framesInSection(2722)).toEqual([{ offset: 1.5, moment: 2722.5 }, { offset: 2.5, moment: 2723.5 }, { offset: 3.5, moment: 2724.5 }])
    // A quote at 0 s: the section starts at 0 and runs 3 s.
    expect(framesInSection(0)).toEqual([{ offset: 0.5, moment: 0.5 }, { offset: 1.5, moment: 1.5 }, { offset: 2.5, moment: 2.5 }])
  })
})

describe('videoStillsForDeck', () => {
  it('runs a section per moment, reads its frames in one pass, stores them, credits the channel and links the moment', async () => {
    const { client, uploads } = fakeStorage()
    const d = deps()
    const stills = await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: client, deps: d })
    // ENG-1893 — 3 paid sections, 3 frames each, capped at 8: every section's first frame is kept.
    expect(d.runSection).toHaveBeenCalledTimes(3)
    expect(stills).toHaveLength(MAX_VIDEO_STILL_CANDIDATES)
    expect(uploads[0]).toBe('Graphic/run-1/video-stills/claim.json')
    expect(uploads.at(-1)).toBe('Graphic/run-1/video-stills/done.json')
    const names = uploads.slice(1, -1).map((path) => path.replace('Graphic/run-1/video-stills/', ''))
    expect(names).toEqual(expect.arrayContaining(['still-725.jpg', 'still-2722.jpg', 'still-3723.jpg', 'still-726.jpg', 'still-2723.jpg', 'still-3724.jpg']))
    expect(new Set(names).size).toBe(names.length)
    expect(stills.find((s) => s.sourceUrl.endsWith('t=2722'))).toEqual({
      imageUrl: 'https://cdn.example/A47/Graphic/run-1/video-stills/still-2722.jpg?token=t',
      sourceUrl: 'https://youtu.be/EqhHiUJE8d0?t=2722',
      sourceName: 'Still from Aurum Story (YouTube)',
      // The right-person check reads this: the title, the channel and the speakers the quotes name.
      pageText: 'The Real Price of Going Public — Aurum Story — Gary Ting',
      // ENG-1907 — cut at Gary Ting's own quote: the right-person check may take him as the one on screen.
      quotedSpeaker: 'Gary Ting',
    })
    expect(d.grabFrames).toHaveBeenCalledWith('https://api.apify.com/kv/s.mp4', [1.5, 2.5, 3.5])
    expect(d.runSection).toHaveBeenCalledWith(VIDEO.url, { startSeconds: 2722, endSeconds: 2724 }, expect.objectContaining({ marginSeconds: 1, sink: expect.objectContaining({ runId: 'run-1', workspaceId: 'ws' }) }))
  })

  it('ENG-1893 — a stacked-panel deck asks for one quote moment per slide and spreads the rest over the video', async () => {
    const d = deps()
    await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 8, maxSections: MAX_VIDEO_STILLS_FOR_PANELS, quoteMoments: 3, serviceClient: fakeStorage().client, deps: d })
    const asked = (d.runSection as ReturnType<typeof vi.fn>).mock.calls.map((call) => (call[1] as { startSeconds: number }).startSeconds).sort((a, b) => a - b)
    expect(asked).toEqual(stillTimes(EXCERPT, 8, 3))
  })

  it('ENG-1893 — 4 sections at most by default; a stacked-panel deck may ask for up to 8 (one moment per panel)', async () => {
    const many = `[Spoken on camera] ${VERBATIM_QUOTES_LABEL} ` + Array.from({ length: 10 }, (_, i) => `[${10 + i * 5}:00] Gary Ting: "q${i}"`).join(' ') + ` ${VIDEO_SUMMARY_LABEL} [00:00] Intro.`
    const video = { ...VIDEO, excerpt: many }
    const usual = deps()
    await videoStillsForDeck({ ...ok(), sources: [video], count: 8, serviceClient: fakeStorage().client, deps: usual })
    expect(usual.runSection).toHaveBeenCalledTimes(MAX_VIDEO_STILLS)
    const panels = deps()
    await videoStillsForDeck({ ...ok(), sources: [video], count: 8, maxSections: MAX_VIDEO_STILLS_FOR_PANELS, serviceClient: fakeStorage().client, deps: panels })
    expect(panels.runSection).toHaveBeenCalledTimes(8)
    // Never past the panel cap, whatever is asked.
    const over = deps()
    await videoStillsForDeck({ ...ok(), sources: [video], count: 10, maxSections: 20, serviceClient: fakeStorage().client, deps: over })
    expect(over.runSection).toHaveBeenCalledTimes(MAX_VIDEO_STILLS_FOR_PANELS)
  })

  it('ENG-1893 (staging 149df6c3) — one moment that throws loses only itself; at most 4 run at once; the reasons are recorded', async () => {
    const many = `[Spoken on camera] ${VERBATIM_QUOTES_LABEL} ` + Array.from({ length: 8 }, (_, i) => `[${10 + i * 5}:00] Gary Ting: "q${i}"`).join(' ') + ` ${VIDEO_SUMMARY_LABEL} [00:00] Intro.`
    let running = 0
    let most = 0
    let calls = 0
    const d = deps({
      runSection: vi.fn(async () => {
        const call = ++calls
        running++
        most = Math.max(most, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running--
        if (call === 2) throw new Error('Apify: start refused')
        if (call === 3) return { ok: false as const, code: 'vendor_error' as const, reason: 'Its moment could not be downloaded: the download failed.' }
        return { ok: true as const, fileUrl: 'https://api.apify.com/kv/s.mp4', runId: 'r', costUsd: 0.065 }
      }),
    })
    const storage = fakeStorage()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stills = await videoStillsForDeck({ ...ok(), sources: [{ ...VIDEO, excerpt: many }], count: 8, maxSections: MAX_VIDEO_STILLS_FOR_PANELS, serviceClient: storage.client, deps: d })
    expect(d.runSection).toHaveBeenCalledTimes(8)
    expect(most).toBeLessThanOrEqual(SECTION_CONCURRENCY)
    // Six of eight moments came back; the cap keeps every moment's first frame.
    expect(new Set(stills.map((still) => still.sourceUrl.split('t=')[1])).size).toBeGreaterThanOrEqual(6)
    expect(warn).toHaveBeenCalledWith('[video-stills] moments gave no frame', expect.objectContaining({ tried: 8, failures: expect.arrayContaining([
      expect.objectContaining({ reason: 'Apify: start refused' }),
      expect.objectContaining({ reason: expect.stringContaining('could not be downloaded') }),
    ]) }))
    warn.mockRestore()
  })

  it('repeats of one shot are dropped (a static podcast camera), within a section and across', async () => {
    const { client } = fakeStorage()
    const same = deps({ frameHash: vi.fn(async () => '0101'.repeat(16)) })
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: client, deps: same })).toHaveLength(1)
    // ENG-1893 — two shots per section (its 1st and 3rd frames are the 2nd's camera): 2 stills a section.
    let n = 0
    const twoShots = deps({ frameHash: vi.fn(async () => SHOTS[[0, 1, 0, 2, 3, 2, 4, 5, 4][n++ % 9]]) })
    const got = await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: fakeStorage().client, deps: twoShots })
    expect(got).toHaveLength(6)
  })

  it('a later render reuses what is stored; an export never runs; a fresh claim by another render pays nothing', async () => {
    const d = deps()
    const stored = fakeStorage([{ name: 'still-2722.jpg' }, { name: 'still-725.jpg' }, { name: 'claim.json' }])
    expect((await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: stored.client, deps: d })).map((s) => s.sourceUrl))
      .toEqual(['https://youtu.be/EqhHiUJE8d0?t=725', 'https://youtu.be/EqhHiUJE8d0?t=2722'])
    // ENG-1893 — every frame stored (several per section) is read back, an export too, up to the cap.
    const frames = ['still-725.jpg', 'still-726.jpg', 'still-727.jpg', 'still-2722.jpg', 'still-2723.jpg', 'done.json', 'claim.json'].map((name) => ({ name }))
    const replayed = await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: fakeStorage(frames).client, deps: d, storedOnly: true })
    expect(replayed.map((s) => s.sourceUrl.split('t=')[1])).toEqual(['725', '726', '727', '2722', '2723'])
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `still-${100 + i}.jpg` }))
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: fakeStorage(many).client, deps: d })).toHaveLength(MAX_VIDEO_STILL_CANDIDATES)
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: fakeStorage().client, deps: d, storedOnly: true })).toEqual([])
    const claimed = fakeStorage([{ name: 'claim.json', created_at: new Date().toISOString() }])
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: claimed.client, deps: d })).toEqual([])
    expect(d.runSection).not.toHaveBeenCalled()
    // A finished attempt that got nothing is never paid for again.
    const done = fakeStorage([{ name: 'claim.json', created_at: new Date(Date.now() - 60 * 60_000).toISOString() }, { name: 'done.json' }])
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: done.client, deps: d })).toEqual([])
    expect(d.runSection).not.toHaveBeenCalled()
    // A claim from a render that died long ago (no done marker) does not block a retry.
    const stale = fakeStorage([{ name: 'claim.json', created_at: new Date(Date.now() - 60 * 60_000).toISOString() }])
    // One section, its three frames (ENG-1893).
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 1, serviceClient: stale.client, deps: d })).toHaveLength(3)
  })

  it('the deadline is a hard stop: a section still running is abandoned and what is done is used', async () => {
    const { client } = fakeStorage()
    const slow = deps({
      runSection: vi.fn()
        .mockResolvedValueOnce({ ok: true, fileUrl: 'u1', runId: 'r', costUsd: 0.06 })
        .mockImplementation(() => new Promise(() => {})) as never,
    })
    const t0 = Date.now()
    const stills = await videoStillsForDeck({ ...ok(Date.now() + 200), sources: [VIDEO], count: 3, serviceClient: client, deps: slow })
    expect(Date.now() - t0).toBeLessThan(2_000)
    // The one section that finished, its three frames (ENG-1893).
    expect(stills).toHaveLength(3)
  })

  it('a failed section or frame is one still fewer; no video source is none; never throws; capped', async () => {
    const d = deps({
      runSection: vi.fn()
        .mockResolvedValueOnce({ ok: false, code: 'vendor_error', reason: 'down' })
        .mockResolvedValue({ ok: true, fileUrl: 'u', runId: 'r', costUsd: 0.06 }) as never,
      grabFrames: vi.fn()
        .mockResolvedValueOnce([null, null, null])
        .mockResolvedValue([Buffer.from('j'), null, null]) as never,
    })
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: fakeStorage().client, deps: d })).toHaveLength(1)
    expect(await videoStillsForDeck({ ...ok(), sources: [NEWS], count: 3, serviceClient: fakeStorage().client, deps: d })).toEqual([])
    const boom = deps({ runSection: vi.fn(async () => { throw new Error('apify') }) as never })
    expect(await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, serviceClient: fakeStorage().client, deps: boom })).toEqual([])
    const many = `${VERBATIM_QUOTES_LABEL} ${Array.from({ length: 12 }, (_, i) => `[${i * 2 + 1}:00] X: "q"`).join(' ')}`
    const capped = deps()
    expect((await videoStillsForDeck({ ...ok(), sources: [{ ...VIDEO, excerpt: many }], count: 12, serviceClient: fakeStorage().client, deps: capped })).length).toBe(MAX_VIDEO_STILL_CANDIDATES)
    // The paid sections stay capped: more frames, never more vendor runs.
    expect(capped.runSection).toHaveBeenCalledTimes(MAX_VIDEO_STILLS)
  })

  it('is wired into the renderer: after the illustrations-only decision, into the MATCHED pool, not the forced operator one', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync('src/lib/content/render-html-carousel.ts', 'utf8')
    expect(source.indexOf('videoStillsForDeck({')).toBeGreaterThan(source.indexOf("const illustrationsOnly = photoPolicy === 'illustrations_only'"))
    expect(source).toContain('const startVideoStills = (count: number, maxSections?: number, quoteMoments?: number) => (expectedWorkspaceId && !illustrationsOnly')
    // ENG-1893 — a copied look waits for the spot reading and takes one moment per panel.
    // ENG-1936 step 4 — every other deck (a morning one too): half its stills at quotes, half from the shot map.
    expect(source).toContain('const oneStillPerSlide = () => startVideoStills(storedSlides.length, undefined, Math.ceil(Math.min(MAX_VIDEO_STILLS, storedSlides.length) / 2))')
    expect(source).toContain('let videoStills: Promise<VideoStill[]> | null = stillsPerPanel ? null : oneStillPerSlide()')
    expect(source).toContain('startVideoStills(panels, MAX_VIDEO_STILLS_FOR_PANELS, storedSlides.length)')
    const pool = source.slice(source.indexOf('const verifiedCandidates: CarouselImageCandidate[]'), source.indexOf('const verifiedCandidates: CarouselImageCandidate[]') + 900)
    expect(pool).toContain('...videoStillRows')
    // ENG-1893 — the id prefix the subject gate reads a still by (`isSourceVideoStillCandidate`).
    expect(pool).toContain('id: `${SOURCE_VIDEO_STILL_ID_PREFIX}${index + 1}`')
    expect(source).toContain('SOURCE_VIDEO_STILL_ID_PREFIX,')
    expect(pool).toContain('.filter((candidate) => !excludedPages.has(candidate.sourceUrl))')
    expect(source).not.toContain('...pinnedPhotoRows.map((entry) => entry.row), ...videoStillRows]')
  })
})

describe('ENG-1874 — a still leaves out the frame edges where a channel logo sits', () => {
  it('keeps the middle of the frame and drops a top-right channel bug (prod, 4 Nov: Aurum Story "AS | DM" from x 85%, to y 13%)', () => {
    const filter = stillFrameFilter()
    const crop = /^crop=iw\*([\d.]+):ih\*([\d.]+):iw\*([\d.]+):ih\*([\d.]+),scale=1440:1440:force_original_aspect_ratio=decrease$/.exec(filter)
    expect(crop).not.toBeNull()
    const [w, h, x, y] = crop!.slice(1).map(Number)
    // Kept box: [x, x + w] × [y, y + h] of the frame, centred.
    expect(x + w).toBeLessThanOrEqual(0.85)
    expect(y).toBeGreaterThanOrEqual(0.13)
    expect(x).toBeCloseTo(1 - (x + w))
    expect(y).toBeCloseTo(1 - (y + h))
    // The speakers in the middle stay: at least two thirds of each side.
    expect(w).toBeGreaterThanOrEqual(0.66)
    expect(h).toBeGreaterThanOrEqual(0.66)
  })
})

describe('ENG-1907 — each still knows whose quote it was cut at', () => {
  const excerpt = `${VERBATIM_QUOTES_LABEL}\n[13:42] Dennis Tan: "We have to be as factual as possible."\n[20:51] Gary Ting: "That's it."\n[1:03:22] (speaker not named): "Thank you."\n${VIDEO_SUMMARY_LABEL}\n[25:00] A summary line.`
  it('the bank\'s named speaker at that moment (within 2 s); none for an unnamed or summary-only moment', () => {
    expect(speakerAt(excerpt, 13 * 60 + 42)).toBe('Dennis Tan')
    expect(speakerAt(excerpt, 20 * 60 + 52)).toBe('Gary Ting')
    // A frame read 3 s into the quote's section is still that quote's; 5 s in is not.
    expect(speakerAt(excerpt, 13 * 60 + 45)).toBe('Dennis Tan')
    expect(speakerAt(excerpt, 13 * 60 + 47)).toBeUndefined()
    expect(speakerAt(excerpt, 3600 + 3 * 60 + 22)).toBeUndefined()
    expect(speakerAt(excerpt, 25 * 60)).toBeUndefined()
    expect(speakerAt('no bank here', 10)).toBeUndefined()
  })
})

describe('ENG-1936 — a several-panel deck takes its further moments from the video\'s shot map', () => {
  const groupShotsFor = async () => (await import('@/lib/content/video-shot-map')).groupShots
  // Frames every 10 s. Shot 0 is where the quotes are (720–730, 2720–2730, 3720–3730); shots 1
  // (around 400 s and 3300 s) and 2 (around 1500 s and 4000 s) are the ones the quotes do not show.
  const mapWith = async () => {
    const groupShots = await groupShotsFor()
    const hash = (n: number) => '0'.repeat(n * 16) + '1'.repeat(16) + '0'.repeat(64 - n * 16 - 16)
    const runs: Array<[number, number]> = [[72, 0], [73, 0], [272, 0], [273, 0], [372, 0], [373, 0], [39, 1], [40, 1], [41, 1], [330, 1], [150, 2], [400, 2]]
    const frames = runs.map(([index, shot]) => ({ index, at: index * 10, hash: hash(shot), flat: false })).sort((a, b) => a.index - b.index)
    const shots = groupShots(frames)
    return { frames, shots, labels: new Map(shots.map((_, s) => [s, { people: ['Gary Ting'], graphic: false }])), record: { status: 'mapped' as const, ms: 9 } }
  }

  it('one quote moment per slide, then a moment of each shot the quotes do not show; the map is recorded in the done file', async () => {
    const map = await mapWith()
    const readShotMap = vi.fn(async () => map)
    const d = deps({ readShotMap: readShotMap as never })
    const storage = fakeStorage()
    await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 5, maxSections: MAX_VIDEO_STILLS_FOR_PANELS, quoteMoments: 3, shotMap: true, serviceClient: storage.client, deps: d })
    expect(readShotMap).toHaveBeenCalledWith(expect.objectContaining({ videoId: 'EqhHiUJE8d0', names: expect.arrayContaining(['Gary Ting']) }))
    const asked = (d.runSection as ReturnType<typeof vi.fn>).mock.calls.map((call) => (call[1] as { startSeconds: number }).startSeconds).sort((a, b) => a - b)
    // The three quotes (725, 2722, 3723), then the shots the quotes do not show: 400 s (the middle of
    // shot 1's longest run) and 1500 s (shot 2).
    expect(asked).toEqual([400, 725, 1500, 2722, 3723])
    expect(storage.uploads.some((path) => path.endsWith('done.json'))).toBe(true)
  })

  it('ENG-1936 step 4 — a one-still-per-slide deck (a morning one) pays the same 4 sections: 2 at quotes, 2 from shots the quotes miss', async () => {
    const readShotMap = vi.fn(async () => mapWith())
    const d = deps({ readShotMap: readShotMap as never })
    await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 6, quoteMoments: 2, shotMap: true, serviceClient: fakeStorage().client, deps: d })
    expect(readShotMap).toHaveBeenCalledTimes(1)
    const asked = (d.runSection as ReturnType<typeof vi.fn>).mock.calls.map((call) => (call[1] as { startSeconds: number }).startSeconds)
    expect(asked).toHaveLength(4)
    expect(asked.filter((at) => [725, 2722, 3723].includes(at))).toHaveLength(2)
  })

  it('a map that cannot be read falls back to the spread moments; no map for one quote per panel, stored stills, an export, or when switched off', async () => {
    const failed = vi.fn(async () => ({ record: { status: 'failed' as const, reason: 'no storyboard', ms: 3 } }))
    const d = deps({ readShotMap: failed as never })
    await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 8, maxSections: MAX_VIDEO_STILLS_FOR_PANELS, quoteMoments: 3, shotMap: true, serviceClient: fakeStorage().client, deps: d })
    const asked = (d.runSection as ReturnType<typeof vi.fn>).mock.calls.map((call) => (call[1] as { startSeconds: number }).startSeconds).sort((a, b) => a - b)
    expect(asked).toEqual(stillTimes(EXCERPT, 8, 3))

    const never = vi.fn()
    // As many quote moments as sections: nothing for a map to add.
    await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 3, quoteMoments: 3, shotMap: true, serviceClient: fakeStorage().client, deps: deps({ readShotMap: never as never }) })
    // Stored stills (a repaint) and an export never map or pay.
    await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 8, maxSections: 8, quoteMoments: 3, shotMap: true, serviceClient: fakeStorage([{ name: 'still-725.jpg' }]).client, deps: deps({ readShotMap: never as never }) })
    await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 8, maxSections: 8, quoteMoments: 3, shotMap: true, storedOnly: true, serviceClient: fakeStorage().client, deps: deps({ readShotMap: never as never }) })
    // The off switch.
    vi.stubEnv('VIDEO_SHOT_MAP_DISABLED', '1')
    try {
      await videoStillsForDeck({ ...ok(), sources: [VIDEO], count: 8, maxSections: 8, quoteMoments: 3, shotMap: true, serviceClient: fakeStorage().client, deps: deps({ readShotMap: never as never }) })
    } finally {
      vi.unstubAllEnvs()
    }
    expect(never).not.toHaveBeenCalled()
  })
})

describe('ENG-1936 step 6 — deckStillChoices (the stills "Fix slides" offers)', () => {
  it('the run\'s stored stills, in video order, signed, each with its moment\'s credit link; nothing without a video', async () => {
    const storage = fakeStorage([{ name: 'still-3723.jpg' }, { name: 'claim.json' }, { name: 'still-725.jpg' }, { name: 'done.json' }])
    const stills = await deckStillChoices({ serviceClient: storage.client, runId: 'run-1', sources: [NEWS, VIDEO] })
    expect(stills.map((s) => [s.name, s.at, s.sourceUrl])).toEqual([['still-725.jpg', 725, 'https://youtu.be/EqhHiUJE8d0?t=725'], ['still-3723.jpg', 3723, 'https://youtu.be/EqhHiUJE8d0?t=3723']])
    expect(stills[0]).toMatchObject({ imageUrl: 'https://cdn.example/A47/Graphic/run-1/video-stills/still-725.jpg?token=t', credit: 'Still from Aurum Story (YouTube)' })
    expect(await deckStillChoices({ serviceClient: storage.client, runId: 'run-1', sources: [VIDEO], only: 'still-725.jpg' })).toHaveLength(1)
    expect(await deckStillChoices({ serviceClient: storage.client, runId: 'run-1', sources: [NEWS] })).toEqual([])
  })
})

describe('ENG-1936 step 6 — slidesShowingStill', () => {
  it('finds a still by its moment link or its stored file, never by a near name', () => {
    const metadata = { slides: [
      { position: 3, content_asset: { source_url: 'https://youtu.be/X?t=4204' } },
      { position: 4, photo_desk: { outcome: 'placed', image_url: 'https://h/A47/Graphic/r/video-stills/still-2440.jpg?token=t' } },
      { position: 5, photo_desk: { extra_photos: [{ image_url: 'https://h/A47/Graphic/r/video-stills/still-24400.jpg?token=t' }] } },
    ] }
    expect(slidesShowingStill(metadata, { name: 'still-2440.jpg', sourceUrl: 'https://youtu.be/X?t=2440' })).toEqual([4])
    expect(slidesShowingStill(metadata, { name: 'still-4204.jpg', sourceUrl: 'https://youtu.be/X?t=4204' })).toEqual([3])
    expect(slidesShowingStill(null, { name: 'still-1.jpg', sourceUrl: 'x' })).toEqual([])
  })
})

describe('ENG-1936 step 6 — slidesWithoutPicturePlace', () => {
  it('names the slides whose layout holds no picture', () => {
    expect(slidesWithoutPicturePlace({ slides: [{ position: 1, content_asset: { reason_code: 'web_search_relevant_image' } }, { position: 5, content_asset: { reason_code: 'layout_has_no_picture' } }] })).toEqual([5])
    expect(slidesWithoutPicturePlace(null)).toEqual([])
  })
})
