// @vitest-environment node
/**
 * ENG-1282 (Q5) — a long YouTube video's moment: found in its timed transcript, checked against it,
 * and only that part downloaded (measured 13 Oct: an exact 36 s cut of a 1h43m keynote for 2.3¢).
 */
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => ({ outcome: 'created' })) }))

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { SECTION_RUN_MAX_WAIT_MS, chargeMinimumFrom, startWithChargeFloor, YOUTUBE_SECTION_MAX_CHARGE_USD, CHARGE_FLOOR_RETRY_MAX_USD, checkYouTubeCuttable, downloadSeconds, downloadYouTubeMoment, downloadYouTubeSection, spokenLanguage, spokenTrack, titleLanguage, trackLanguage, linesToRead, momentPrompt, noMomentReason, wordStem, needsShrink, readMoment, readYouTubeTranscript, sectionRequests, sectionStartSeconds, sectionTimeframe, safeShrinkArgs, shrinkArgs, SOUND_ONLY_REASON, SOUND_ONLY_THEN_NOTHING_REASON, transcriptLines, fallbackTranscriptLines, transcriptServiceFailed, TRANSCRIPT_SERVICE_DOWN_REASON } from '../youtube-moment'

// The transcript actor's real shape (WWDC 2024, 13 Oct).
const rows = [{ transcript: [
  { duration: 6.273, end: 6.306, start: 0.033, text: '♪ ♪' },
  { duration: 1.268, end: 7.607, start: 6.339, text: 'Craig Federighi: Big day, everyone.' },
  { duration: 4, end: 1804, start: 1800, text: 'Today we are introducing Apple Intelligence,' },
  { duration: 5, end: 1809, start: 1804, text: 'the personal intelligence system that puts powerful generative models' },
  { duration: 6, end: 1815, start: 1809, text: 'right at the core of your iPhone, iPad and Mac.' },
  { duration: 10, end: 1825, start: 1815, text: 'It draws on your personal context to give you intelligence that is most helpful.' },
  { duration: 8, end: 1833, start: 1825, text: '[Applause]' },
] }]

describe('the transcript', () => {
  it('keeps timed lines and drops music and applause', () => {
    const lines = transcriptLines(rows)
    expect(lines.map((l) => l.text)).not.toContain('♪ ♪')
    expect(lines.map((l) => l.text)).not.toContain('[Applause]')
    expect(lines[1]).toEqual({ start: 1800, end: 1804, text: 'Today we are introducing Apple Intelligence,' })
  })
})

describe('the moment', () => {
  const lines = transcriptLines(rows)
  it('a window of a usable length whose quote is really said in it', () => {
    expect(readMoment({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence, the personal intelligence system' }, lines))
      .toEqual({ startSeconds: 1799, endSeconds: 1826, quote: 'Today we are introducing Apple Intelligence, the personal intelligence system' })
  })
  it('never a made-up quote, a quote from elsewhere, a too-short or too-long window, or one past the end', () => {
    expect(readMoment({ start: 1799, end: 1826, quote: 'Apple is launching a car today' }, lines)).toBeNull()
    expect(readMoment({ start: 0, end: 25, quote: 'Today we are introducing Apple Intelligence' }, lines)).toBeNull()
    expect(readMoment({ start: 1800, end: 1805, quote: 'Today we are introducing Apple Intelligence' }, lines)).toBeNull()
    expect(readMoment({ start: 1700, end: 1800, quote: 'Today we are introducing Apple Intelligence' }, lines)).toBeNull()
    expect(readMoment({ start: 5000, end: 5030, quote: 'Today we are introducing Apple Intelligence' }, lines)).toBeNull()
    expect(readMoment({ start: null, end: null, quote: '' }, lines)).toBeNull()
  })
  it('asks the downloader for the moment with 3 s either side', () => {
    expect(sectionTimeframe({ startSeconds: 1799, endSeconds: 1826 })).toBe('00:29:51-00:30:34')
  })
})

describe('downloading only the moment', () => {
  // The fake download writes the file it was asked for, as the real one does.
  const dir = mkdtempSync(join(tmpdir(), 'yt-moment-'))
  const dest = () => join(dir, `${Math.random().toString(36).slice(2)}.mp4`)
  const writes = (bytes = 1000) => vi.fn(async (_url: string, o: { destPath: string }) => { writeFileSync(o.destPath, 'x'); return { ok: true as const, bytes, path: o.destPath } })
  const run = (id: string) => ({ status: 'SUCCEEDED', datasetId: id, costUsd: 0.02, runId: `run-${id}`, indeterminate: false })
  it('transcript → pick → the section as "best", asked again when a run brings no file; its copy shrunk to 1080p', async () => {
    // The first two runs succeed with no downloadUrl (staging, 15 Oct: a run can end with no file).
    let sectionRuns = 0
    const runActor = vi.fn(async (actor: string) => (actor.includes('transcript') ? run('t') : ++sectionRuns < 3 ? run('empty') : run('s2')))
    const readDataset = vi.fn(async (id: string) => (id === 't' ? rows : id === 'empty' ? [{}] : [{ downloadUrl: 'https://api.apify.com/v2/key-value-stores/k/records/clip.mp4' }]))
    const call = vi.fn(async () => ({ content: JSON.stringify({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence' }), finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    const download = writes()
    const shrink = vi.fn(async () => ({ ok: true as const, bytes: 800 }))
    const out = dest()
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: out, maxBytes: 1e8, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: download as never, shrink, probe: async () => ({ width: 1920, height: 1080 }) } })
    expect(got).toMatchObject({ ok: true, bytes: 800, durationSeconds: 43, moment: { startSeconds: 1799, endSeconds: 1826 } })
    expect(shrink).toHaveBeenCalledWith(out, expect.any(Number))
    expect(existsSync(out)).toBe(true)
    const sections = runActor.mock.calls.filter(([actor]) => actor === 'utils/youtube-video-downloader')
    // "best" came back empty twice, then a copy: never a set quality (all came back empty on 15 Oct).
    expect(sections.map(([, input]) => (input as { videoQuality: string }).videoQuality)).toEqual(['best', 'best', 'best'])
    expect(sections[0][1]).toMatchObject({ timeframe: '00:29:51-00:30:34', proxyConfiguration: { apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'US' } })
    expect((sections[0] as unknown[])[2]).toMatchObject({ build: '0.0.14' })
    // Staging, 15 Oct — the video's own caption language, never English only (a KiniTV talk has only Malay).
    const transcript = runActor.mock.calls.find(([actor]) => actor === 'starvibe/youtube-video-transcript')
    expect(transcript?.[1]).toEqual({ youtube_url: 'https://www.youtube.com/watch?v=RXeOiIDNNek' })
  })

  it('staging, 15 Oct — a 360p fallback copy is tried again and the better copy kept; a good first copy is not', async () => {
    const runActor = vi.fn(async (actor: string) => (actor.includes('transcript') ? run('t') : run(`s${runActor.mock.calls.length}`)))
    const readDataset = vi.fn(async (id: string) => (id === 't' ? rows : [{ downloadUrl: `https://api.apify.com/v2/key-value-stores/k/records/${id}.mp4` }]))
    const call = vi.fn(async () => ({ content: JSON.stringify({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence' }), finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    const sizes = [{ width: 640, height: 360 }, { width: 1280, height: 720 }]
    const probe = vi.fn(async () => sizes.shift() ?? null)
    const out = dest()
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: out, maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes() as never, shrink: async () => ({ ok: true, bytes: 5 }), probe } })
    expect(got).toMatchObject({ ok: true, runId: 'run-s3' })
    expect(runActor.mock.calls.filter(([actor]) => actor === 'utils/youtube-video-downloader')).toHaveLength(2)
    expect(existsSync(out)).toBe(true)
    // A 720p first copy is kept at once.
    runActor.mockClear()
    const once = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: dest(), maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes() as never, shrink: async () => ({ ok: true, bytes: 5 }), probe: async () => ({ width: 1280, height: 720 }) } })
    expect(once).toMatchObject({ ok: true })
    expect(runActor.mock.calls.filter(([actor]) => actor === 'utils/youtube-video-downloader')).toHaveLength(1)
  })

  it('staging, 15 Oct — a cut-off copy (unreadable) or one with no sound is tried again, never kept', async () => {
    const runActor = vi.fn(async (actor: string) => (actor.includes('transcript') ? run('t') : run(`s${runActor.mock.calls.length}`)))
    const readDataset = vi.fn(async (id: string) => (id === 't' ? rows : [{ downloadUrl: `https://api.apify.com/v2/key-value-stores/k/records/${id}.mp4` }]))
    const call = vi.fn(async () => ({ content: JSON.stringify({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence' }), finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    const probes = [null, { width: 1280, height: 720, hasAudio: false }, { width: 1280, height: 720, hasAudio: true }]
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: dest(), maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes() as never, shrink: async () => ({ ok: true, bytes: 5 }), probe: async () => probes.shift() ?? null } })
    expect(got).toMatchObject({ ok: true, runId: 'run-s4' })
    // All broken: no clip, and the reason says so.
    const broken = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: dest(), maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes() as never, shrink: async () => ({ ok: true, bytes: 5 }), probe: async () => null } })
    expect(broken).toMatchObject({ ok: false, reason: expect.stringMatching(/came back broken/) })
  })

  it('ENG-1340 — a copy with sound and no picture is asked for another way (MKV, then WebM), made an MP4; never called "broken"', async () => {
    const runActor = vi.fn(async (actor: string, _input?: unknown) => (actor.includes('transcript') ? run('t') : run(`s${runActor.mock.calls.length}`)))
    const readDataset = vi.fn(async (id: string) => (id === 't' ? rows : [{ downloadUrl: `https://api.apify.com/v2/key-value-stores/k/records/${id}` }]))
    const call = vi.fn(async () => ({ content: JSON.stringify({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence' }), finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    // Staging, 16 Oct (AsiaOne): 52 s of audio, no video stream.
    const soundOnly = { width: null, height: null, hasAudio: true }
    const probes: Array<{ width: number | null; height: number | null; hasAudio: boolean }> = [soundOnly, { width: 1920, height: 1080, hasAudio: true }]
    const shrink = vi.fn(async () => ({ ok: true as const, bytes: 5 }))
    const out = dest()
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: out, maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes() as never, shrink, probe: async () => probes.shift() ?? null, decodesPicture: async () => true } })
    expect(got).toMatchObject({ ok: true })
    const asked = runActor.mock.calls.filter(([actor]) => actor === 'utils/youtube-video-downloader').map(([, input]) => [(input as { videoQuality: string }).videoQuality, (input as { outputFormat: string }).outputFormat])
    expect(asked).toEqual([['best', 'mp4'], ['best', 'mkv']])
    // The MKV copy is always converted to an MP4, and was accepted whatever type it was served as.
    expect(shrink).toHaveBeenCalledWith(out, expect.any(Number), { force: true })
    expect(existsSync(out)).toBe(true)

    // Sound only every way: said as it is, three requests (mp4, mkv, webm), never "broken".
    runActor.mockClear()
    const none = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: dest(), maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes() as never, shrink, probe: async () => soundOnly } })
    expect(none).toMatchObject({ ok: false, reason: `Its moment could not be downloaded: ${SOUND_ONLY_REASON}.` })
    expect(none.ok ? '' : none.reason).not.toMatch(/broken/)
    expect(runActor.mock.calls.filter(([actor]) => actor === 'utils/youtube-video-downloader').map(([, input]) => [(input as { videoQuality: string }).videoQuality, (input as { outputFormat: string }).outputFormat]))
      .toEqual([['best', 'mp4'], ['best', 'mkv'], ['best', 'webm']])

    // Sound only, then the other ways bring no file: the operator still hears it was sound only.
    let n = 0
    const emptyAfter = vi.fn(async (actor: string, _input?: unknown) => (actor.includes('transcript') ? run('t') : ++n === 1 ? run('s1') : run('empty')))
    const readEmpty = vi.fn(async (id: string) => (id === 't' ? rows : id === 'empty' ? [{}] : [{ downloadUrl: 'https://api.apify.com/v2/key-value-stores/k/records/s1' }]))
    const after = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: dest(), maxBytes: 1e8, waitMs: 300_000, deps: { runActor: emptyAfter as never, readDataset: readEmpty as never, call: call as never, download: writes() as never, shrink, probe: async () => soundOnly } })
    expect(after).toMatchObject({ ok: false, reason: `Its moment could not be downloaded: ${SOUND_ONLY_THEN_NOTHING_REASON}.` })

    // Staging, 16 Oct — an MKV whose header says 1920x1080 VP9 but whose video never decodes is sound only too.
    runActor.mockClear()
    const fake = [soundOnly, { width: 1920, height: 1080, hasAudio: true }, { width: 1920, height: 1080, hasAudio: true }]
    const empty = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: dest(), maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes() as never, shrink, probe: async () => fake.shift() ?? null, decodesPicture: async () => false } })
    expect(empty).toMatchObject({ ok: false, reason: `Its moment could not be downloaded: ${SOUND_ONLY_REASON}.` })
  })

  it('ENG-1340 — the requests: "best" MP4 until a copy comes back sound-only, then MKV, then WebM, counted from that copy (PURE)', () => {
    expect(sectionRequests(null)).toEqual({ videoQuality: 'best', outputFormat: 'mp4' })
    expect(sectionRequests(1)).toEqual({ videoQuality: 'best', outputFormat: 'mkv' })
    expect(sectionRequests(2)).toEqual({ videoQuality: 'best', outputFormat: 'webm' })
  })

  it('ENG-1340 — the second conversion makes plain 8-bit 4:2:0 frames at a constant rate with rebuilt timestamps (PURE)', () => {
    const args = safeShrinkArgs('/in.mkv', '/out.mp4')
    expect(args.slice(args.indexOf('-fflags'), args.indexOf('-fflags') + 2)).toEqual(['-fflags', '+genpts'])
    expect(args[args.indexOf('-vf') + 1]).toMatch(/format=yuv420p$/)
    expect(args).toEqual(expect.arrayContaining(['-fps_mode', 'cfr', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-c:a', 'aac']))
    expect(args.at(-1)).toBe('/out.mp4')
  })

  it('a copy that cannot be shrunk is no clip, said plainly', async () => {
    const runActor = vi.fn(async (actor: string) => (actor.includes('transcript') ? run('t') : run('s')))
    const readDataset = vi.fn(async (id: string) => (id === 't' ? rows : [{ downloadUrl: 'https://api.apify.com/v2/key-value-stores/k/records/clip.mp4' }]))
    const call = vi.fn(async () => ({ content: JSON.stringify({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence' }), finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: dest(), maxBytes: 1e8, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: writes(1) as never, shrink: async () => ({ ok: false, reason: 'converting its 4K copy took too long' }), probe: async () => ({ width: 3840, height: 2160 }) } })
    expect(got).toMatchObject({ ok: false, reason: 'Its moment could not be used: converting its 4K copy took too long.', runId: 'run-s' })
  })

  it('only a copy bigger than 1080p, or AV1, is shrunk; never upscaled; HDR left to the later steps (PURE)', () => {
    expect(needsShrink({ videoCodec: 'av1', width: 3840, height: 2160 })).toBe(true)
    expect(needsShrink({ videoCodec: 'av1', width: 1920, height: 1080 })).toBe(true)
    expect(needsShrink({ videoCodec: 'vp9', width: 2560, height: 1440 })).toBe(true)
    expect(needsShrink({ videoCodec: 'h264', width: 1080, height: 1920 })).toBe(false)
    expect(needsShrink({ videoCodec: 'vp9', width: 1920, height: 1080 })).toBe(false)
    expect(needsShrink({ videoCodec: 'h264', width: null, height: null })).toBe(false)
    const args = shrinkArgs('in.mp4', 'out.mp4')
    expect(args.join(' ')).toMatch(/min\(1920,iw\).*force_divisible_by=2:flags=fast_bilinear -c:v libx264 -preset ultrafast/)
    expect(args).not.toContain('-pix_fmt')
    expect(args.at(-1)).toBe('out.mp4')
  })

  it('a transcript that never tells the story downloads nothing', async () => {
    const runActor = vi.fn(async () => run('t'))
    const call = vi.fn(async () => ({ content: '{"start": null, "end": null, "quote": ""}', finishReason: 'stop', costUsd: 0.001, requestId: 'gen-2' }))
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'A story it never tells', { destPath: '/tmp/x.mp4', maxBytes: 1e8, deps: { runActor: runActor as never, readDataset: (async () => rows) as never, call: call as never } })
    expect(got).toMatchObject({ ok: false, reason: 'Its transcript never tells this story.' })
    expect(runActor).toHaveBeenCalledTimes(1)
  })
})

describe('ENG-1878 — a named moment said in other words is still read', () => {
  // Prod, 4 Nov: "The podcast moment about founders claiming they have no competition" on a 67-min Aurum
  // podcast; the speaker said "80% companies will say, I have no competitors" at 22:42, and the reel failed.
  const STORY = 'The podcast moment about founders claiming they have no competition'
  const filler = (i: number) => (i % 3 === 0
    ? `They have to think about what the founders said here, line ${i}, and they have their reasons too.`
    : `So the podcast goes on with the moment we talk about the prospectus and the market, line ${i}.`)
  const lines = Array.from({ length: 2015 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: i === 681 ? 'I\'ve heard that so many times. 80% companies will say, "I have no competitors."' : filler(i) }))

  it('stems words, so "competition" finds "competitors" and "claiming" finds "claim"', () => {
    expect(wordStem('competition')).toBe(wordStem('competitors'))
    expect(wordStem('founders')).toBe(wordStem('founder'))
    expect(wordStem('claims')).toBe('claim')
    expect(wordStem('80')).toBe('80')
  })

  it('reads the part where it is said, though no exact word of the ask is in it', () => {
    const read = linesToRead(lines, STORY)
    expect(read.length).toBeLessThan(lines.length)
    expect(read.some((l) => l.start === 1362)).toBe(true)
    expect(momentPrompt(read, STORY).user).toMatch(/\[1362s\] I've heard that so many times/)
  })

  it('a moment not found says how much of a long video was read, and how to name one', () => {
    expect(noMomentReason(lines, STORY)).toMatch(/^Its transcript never tells this story in the parts read: about \d+ of its 67 minutes/)
    expect(noMomentReason(lines, STORY)).toContain('"22:40 to 23:10"')
    expect(noMomentReason(lines.slice(0, 50), STORY)).toBe('Its transcript never tells this story.')
  })
})

describe('review of #1654', () => {
  it('times are in seconds, and a long transcript keeps the parts that best tell the story, wherever they are', () => {
    // Staging, 13 Oct: "Apple" and "iPhone" are said all through a keynote; the moment, at 66 min, was cut off.
    const lines = Array.from({ length: 4000 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: i === 3000 ? 'Today we are introducing Apple Intelligence for everyone here.' : `Apple iPhone sentence number ${i} about nothing in particular at all.` }))
    const read = linesToRead(lines, 'Apple Intelligence launch')
    expect(read.some((l) => l.start === 6000)).toBe(true)
    expect(read.every((l) => Math.abs(l.start - 6000) <= 120)).toBe(true)
    expect(momentPrompt(read, 'Apple Intelligence launch').user).toMatch(/\[6000s\] Today we are introducing/)
  })
  it('a quote of under three words, or only punctuation, is never a moment', () => {
    const lines = transcriptLines(rows)
    expect(readMoment({ start: 1799, end: 1826, quote: '...' }, lines)).toBeNull()
    expect(readMoment({ start: 1799, end: 1826, quote: 'Today we' }, lines)).toBeNull()
  })
  it('a section run that ends in an unknown state is escalated, never retried', async () => {
    const runActor = vi.fn(async (actor: string) => (actor.includes('transcript') ? { status: 'SUCCEEDED', datasetId: 't', costUsd: 0.005, runId: 'run-t', indeterminate: false } : { status: 'UNKNOWN', datasetId: null, costUsd: null, runId: 'run-s', indeterminate: true }))
    const call = vi.fn(async () => ({ content: JSON.stringify({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence' }), finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    // Any table call resolves with no error (the cost rows are written; their shape is pinned elsewhere).
    const chain: Record<string, unknown> = new Proxy({}, { get: (_t, k) => (k === 'then' ? (r: (v: unknown) => unknown) => r({ data: null, error: null }) : () => chain) })
    const sink = { service: { from: () => chain } as never, workspaceId: 'ws', actorUserId: 'u' }
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple Intelligence', { destPath: '/tmp/x.mp4', maxBytes: 1e8, sink: sink as never, deps: { runActor: runActor as never, readDataset: (async () => rows) as never, call: call as never } })
    expect(got).toMatchObject({ ok: false, reason: 'The YouTube section ended in an unknown state.' })
    expect(runActor.mock.calls.filter(([a]) => a === 'utils/youtube-video-downloader')).toHaveLength(1)
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'youtube_download_indeterminate', dedupeKey: 'run-s' }))
  })
  it('nothing paid starts without the time to finish', async () => {
    const runActor = vi.fn()
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple Intelligence', { destPath: '/tmp/x.mp4', maxBytes: 1e8, waitMs: 60_000, deps: { runActor: runActor as never } })
    expect(got).toMatchObject({ ok: false, reason: 'There was no time left to find its moment.' })
    expect(runActor).not.toHaveBeenCalled()
  })
})

describe('ENG-1326 — the transcript and any part of the video, on their own', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yt-section-'))
  const run = (id: string) => ({ status: 'SUCCEEDED', datasetId: id, costUsd: 0.02, runId: `run-${id}`, indeterminate: false })
  it('reads the timed transcript; none, or too few lines, is said plainly', async () => {
    const runActor = vi.fn(async () => run('t'))
    const got = await readYouTubeTranscript('https://youtu.be/RXeOiIDNNek', { waitMs: 60_000, deps: { runActor: runActor as never, readDataset: (async () => rows) as never } })
    expect(got.ok && got.lines.length).toBe(5)
    const none = await readYouTubeTranscript('https://youtu.be/RXeOiIDNNek', { waitMs: 60_000, deps: { runActor: runActor as never, readDataset: (async () => [{ transcript: [] }]) as never } })
    expect(none).toMatchObject({ ok: false, failed: { code: 'unavailable', reason: 'It has no transcript to find the moment in.' } })
    expect(await readYouTubeTranscript('https://www.youtube.com/@channel', { waitMs: 60_000 })).toMatchObject({ ok: false, failed: { code: 'unavailable' } })
  })
  // ENG-1967 (prod, 7 Nov) — the first actor answered SUCCEEDED with status "error" /
  // "all_proxies_exhausted" and an empty transcript; a second actor read the same video.
  const proxiesDown = [{ status: 'error', error_category: 'all_proxies_exhausted', message: 'Service is temporarily unavailable. Please try again later.', title: 'Kenn Ricci: Private Jets, Managing Wealth & Finding Purpose', transcript: [] }]
  const fallbackRows = [{ data: [{ start: '2.640', dur: '2.920', text: 'I just interrupted you before we started' }, { start: '5.560', dur: '2.040', text: 'recording. I wanted you brought up your' }, { start: '7.600', dur: '3.000', text: 'idea of the family meeting' }] }]
  it('a transcript service outage falls back to the second actor (ENG-1967)', async () => {
    const runActor = vi.fn(async (actor: string) => run(actor.startsWith('pintostudio') ? 'f' : 't'))
    const readDataset = vi.fn(async (id: string) => (id === 'f' ? fallbackRows : proxiesDown))
    const got = await readYouTubeTranscript('https://www.youtube.com/watch?v=D76BdIPTfGw', { waitMs: 60_000, deps: { runActor: runActor as never, readDataset: readDataset as never } })
    expect(got.ok && got.lines).toHaveLength(3)
    const first = got.ok ? got.lines[0] : null
    expect(first?.start).toBeCloseTo(2.64)
    expect(first?.end).toBeCloseTo(5.56)
    expect(first?.text).toBe('I just interrupted you before we started')
    expect(runActor.mock.calls.map(([a]) => a)).toEqual(['starvibe/youtube-video-transcript', 'pintostudio/youtube-transcript-scraper'])
    expect((runActor.mock.calls[1] as unknown[])[1]).toEqual({ videoUrl: 'https://www.youtube.com/watch?v=D76BdIPTfGw', targetLanguage: 'en' })
    // ENG-1930 — the second actor names no track language, so its lines give the watch no caption hint.
    expect(got.ok && got.language).toBeFalsy()
    expect(got.ok && got.spoken).toBeFalsy()
  })
  it('both actors failing in an outage says the service is down, not that the video has no transcript (ENG-1967)', async () => {
    const runActor = vi.fn(async (actor: string) => run(actor.startsWith('pintostudio') ? 'f' : 't'))
    const readDataset = vi.fn(async (id: string) => (id === 'f' ? [{ data: [] }] : proxiesDown))
    const got = await readYouTubeTranscript('https://www.youtube.com/watch?v=D76BdIPTfGw', { waitMs: 60_000, deps: { runActor: runActor as never, readDataset: readDataset as never } })
    expect(got).toMatchObject({ ok: false, failed: { code: 'vendor_error', reason: TRANSCRIPT_SERVICE_DOWN_REASON } })
  })
  it('the fallback rows parse, and only a real service failure counts as an outage (ENG-1967)', () => {
    expect(fallbackTranscriptLines(fallbackRows)).toHaveLength(3)
    expect(fallbackTranscriptLines([{ data: [{ start: 'x', dur: '1', text: 'a' }] }])).toEqual([])
    expect(transcriptServiceFailed(proxiesDown)).toBe(true)
    expect(transcriptServiceFailed([{ status: 'error', error_category: 'transcript_disabled' }])).toBe(false)
    expect(transcriptServiceFailed([{ transcript: [] }])).toBe(false)
  })
  it('downloads the window asked for with its margin; the file starts at the margin, never before 0', async () => {
    expect(sectionStartSeconds({ startSeconds: 3600 })).toBe(3592)
    expect(sectionStartSeconds({ startSeconds: 3 })).toBe(0)
    const runActor = vi.fn(async () => run('s'))
    const readDataset = vi.fn(async () => [{ downloadUrl: 'https://api.apify.com/v2/key-value-stores/k/records/s.mp4' }])
    const download = vi.fn(async (_url: string, o: { destPath: string }) => { writeFileSync(o.destPath, 'x'); return { ok: true as const, bytes: 10, path: o.destPath } })
    const got = await downloadYouTubeSection('https://www.youtube.com/watch?v=RXeOiIDNNek', { startSeconds: 3600, endSeconds: 3625 }, {
      destPath: join(dir, 'a.mp4'), maxBytes: 1e8, deadline: Date.now() + 300_000,
      deps: { runActor: runActor as never, readDataset: readDataset as never, download: download as never, shrink: async () => ({ ok: true, bytes: 9 }), probe: async () => ({ width: 1920, height: 1080 }) },
    })
    expect(got).toMatchObject({ ok: true, bytes: 9, durationSeconds: 41 })
    expect((runActor.mock.calls[0] as unknown[])[1]).toMatchObject({ timeframe: '00:59:52-01:00:33', videoQuality: 'best' })
  })
  it('nothing is started that cannot finish by the deadline', async () => {
    const runActor = vi.fn(async () => run('s'))
    const got = await downloadYouTubeSection('https://www.youtube.com/watch?v=RXeOiIDNNek', { startSeconds: 60, endSeconds: 90 }, { destPath: join(dir, 'b.mp4'), maxBytes: 1e8, deadline: Date.now() + 30_000, deps: { runActor: runActor as never } })
    expect(got).toMatchObject({ ok: false, reason: 'Its moment could not be downloaded: there was no time left to download it.' })
    expect(runActor).not.toHaveBeenCalled()
  })
})

describe('staging, 16 Oct — the transcript in the language the video is spoken in', () => {
  it('reads the title\'s language', () => {
    expect(titleLanguage('Andrej Karpathy: Software Is Changing (Again)')).toBe('en')
    expect(titleLanguage('Building a Company in Stealth | Travis Kalanick with a16z')).toBe('en')
    expect(titleLanguage('EP177 | Tun Daim: Perjalanan Hidup & Legasi, Penyelesai Masalah Tun M, Hubungan Anwar, Kes Mahkamah | Keluar Sekejap')).toBe('ms')
    expect(titleLanguage('مقابلة خاصة')).toBe('ar')
    expect(titleLanguage('Elon')).toBeNull()
  })
  it('asks again for the title\'s language only when another was read and that one is there', () => {
    const dubbed = { title: 'Andrej Karpathy: Software Is Changing (Again)', language: 'ar', available_languages: ['Arabic (auto-generated)', 'English (auto-generated)', 'French (France) (auto-generated)'] }
    expect(spokenTrack(dubbed)).toBe('en')
    expect(spokenTrack({ ...dubbed, language: 'en' })).toBeNull()
    expect(spokenTrack({ ...dubbed, available_languages: ['Arabic (auto-generated)'] })).toBeNull()
    expect(spokenTrack({ title: 'EP177 | Tun Daim: Perjalanan Hidup & Legasi, Hubungan Anwar', language: 'en', available_languages: ['English', 'Malay', 'English (auto-generated)'] })).toBe('ms')
  })
  it('ENG-1930: Steve Jobs at Stanford (9 tracks, Arabic read first, one English auto track) is English', () => {
    const jobs = {
      title: "Steve Jobs' 2005 Stanford Commencement Address",
      language: 'ar',
      available_languages: ['Arabic', 'English - English', 'Italian', 'Japanese', 'Khmer', 'Portuguese (Brazil)', 'Spanish - Spanish', 'Spanish (Spain)', 'English (auto-generated)'],
    }
    expect(titleLanguage(jobs.title)).toBeNull()
    expect(spokenLanguage(jobs)).toBe('en')
    expect(spokenTrack(jobs)).toBe('en')
    expect(spokenTrack({ ...jobs, language: 'en' })).toBeNull()
  })
  it('ENG-1930: the spoken language — title, then the ONE auto track; never an English guess', () => {
    // Only a foreign track and nothing saying what is spoken: unknown.
    expect(spokenLanguage({ title: 'Elon', language: 'ar', available_languages: ['Arabic'] })).toBeNull()
    // Arabic and English, and nothing saying which is spoken: not the English translation.
    expect(spokenLanguage({ title: 'Elon', language: 'ar', available_languages: ['Arabic', 'English'] })).toBeNull()
    expect(spokenLanguage({ title: 'Les images', language: 'fr', available_languages: ['English', 'French'] })).toBeNull()
    // One auto track names the audio, even with no English at all.
    expect(spokenLanguage({ title: 'Elon', language: 'en', available_languages: ['English', 'Malay (auto-generated)'] })).toBe('ms')
    // Several auto tracks are machine dubs: they say nothing.
    expect(spokenLanguage({ title: 'Elon', language: 'ar', available_languages: ['Arabic (auto-generated)', 'French (France) (auto-generated)'] })).toBeNull()
    // "Malayalam" is not Malay.
    expect(spokenLanguage({ title: 'Elon', language: 'ml', available_languages: ['Malayalam (auto-generated)'] })).toBeNull()
    expect(trackLanguage({ language: 'en-US' })).toBe('en')
  })
  it('ENG-1930: the read says which track it holds and what is spoken', async () => {
    const runActor = vi.fn(async (_a: string, input: { language?: string }) => ({ status: 'SUCCEEDED', datasetId: input.language ?? 'ar', costUsd: 0.005, runId: 'r', indeterminate: false }))
    const lines = (word: string) => Array.from({ length: 5 }, (_, i) => ({ start: i, end: i + 1, text: `${word} ${i}` }))
    const tracks = ['Arabic', 'English - English', 'English (auto-generated)']
    const readDataset = vi.fn(async (id: string) => [{ title: "Steve Jobs' 2005 Stanford Commencement Address", language: id, available_languages: tracks, transcript: lines(id === 'en' ? 'hello' : 'مرحبا') }])
    const got = await readYouTubeTranscript('https://youtu.be/UF8uR6Z6KLc', { waitMs: 60_000, deps: { runActor: runActor as never, readDataset: readDataset as never } })
    expect(got).toMatchObject({ ok: true, language: 'en', spoken: 'en' })
    expect(got.ok && got.lines[0].text).toBe('hello 0')
    // The manual English track is the one asked for by language; the actor serves it ahead of the auto one.
    expect((runActor.mock.calls[1] as unknown[])[1]).toEqual({ youtube_url: 'https://www.youtube.com/watch?v=UF8uR6Z6KLc', language: 'en' })
  })
  it('a dubbed video is read again in its own language', async () => {
    const runActor = vi.fn(async (_a: string, input: { language?: string }) => ({ status: 'SUCCEEDED', datasetId: input.language ? 'en' : 'ar', costUsd: 0.005, runId: 'r', indeterminate: false }))
    const lines = (word: string) => Array.from({ length: 5 }, (_, i) => ({ start: i, end: i + 1, text: `${word} ${i}` }))
    const readDataset = vi.fn(async (id: string) => [{ title: 'Andrej Karpathy: Software Is Changing (Again)', language: id, available_languages: ['Arabic (auto-generated)', 'English (auto-generated)'], transcript: lines(id === 'en' ? 'hello' : 'مرحبا') }])
    const got = await readYouTubeTranscript('https://youtu.be/LCEmiRjPEtQ', { waitMs: 120_000, deps: { runActor: runActor as never, readDataset: readDataset as never } })
    expect(got.ok && got.lines[0].text).toBe('hello 0')
    expect((runActor.mock.calls[1] as unknown[])[1]).toEqual({ youtube_url: 'https://www.youtube.com/watch?v=LCEmiRjPEtQ', language: 'en' })
  })
})

// The section downloader's real logs (staging, 16 Oct).
const kalanickLog = ['2026-10-15T18:12:16.769Z [apify] INFO  Trying client=None +proxy', '2026-10-15T18:12:36.950Z [apify] INFO  Extraction succeeded: Building a Company in Stealth', '2026-10-15T18:12:36.951Z [apify] INFO  Downloading video (best, mp4)...', '2026-10-15T18:13:42.945Z ACTOR: The Actor run was aborted by the user.'].join('\n')
const karpathyLog = ['2026-10-15T18:53:33.164Z [apify] INFO  Trying client=None +proxy', '2026-10-15T18:54:15.708Z [apify] INFO  Extraction succeeded: Andrej Karpathy: Software Is Changing (Again)', '2026-10-15T18:54:15.709Z [apify] INFO  Downloading video (best, mp4)...', '2026-10-15T18:54:18.727Z ACTOR: The Actor run was aborted by the user.'].join('\n')

describe('ENG-1330 — how long a stopped check spent downloading', () => {
  it('reads it from the log; never started downloading is null', () => {
    expect(downloadSeconds(kalanickLog)).toBeCloseTo(66, 0)
    expect(downloadSeconds(karpathyLog)).toBeCloseTo(3, 0)
    expect(downloadSeconds('2026-10-15T18:53:33.164Z [apify] INFO  Trying client=None +proxy\n2026-10-15T18:54:18.727Z ACTOR: The Actor run was aborted by the user.')).toBeNull()
    expect(downloadSeconds(null)).toBeNull()
  })
})

describe('ENG-1330 — can this YouTube video be cut into parts?', () => {
  const run = { status: 'SUCCEEDED', datasetId: 'p', costUsd: 0.02, runId: 'check', indeterminate: false }
  it('3 seconds that arrive: yes; that do not arrive in time: no (its cost still returned); anything else tells nothing', async () => {
    const ok = vi.fn(async () => run)
    expect(await checkYouTubeCuttable('https://www.youtube.com/watch?v=LCEmiRjPEtQ', { waitMs: 50_000, deps: { runActor: ok as never } })).toEqual({ cuttable: true, runId: 'check', costUsd: 0.02 })
    expect((ok.mock.calls[0] as unknown[])[1]).toMatchObject({ timeframe: '00:01:00-00:01:03', videoQuality: 'best' })
    const slow = async () => ({ ...run, status: 'ABORTED', indeterminate: false, costUsd: 0.31 })
    expect(await checkYouTubeCuttable('https://www.youtube.com/watch?v=z6gH_v0buUc', { waitMs: 75_000, deps: { runActor: slow as never, readLog: async () => kalanickLog } })).toEqual({ cuttable: false, runId: 'check', costUsd: 0.31 })
    // Staging, 16 Oct — slow to FIND (42 s), its 3 s had just begun: not refused, the cut goes ahead.
    expect(await checkYouTubeCuttable('https://www.youtube.com/watch?v=LCEmiRjPEtQ', { waitMs: 75_000, deps: { runActor: slow as never, readLog: async () => karpathyLog } })).toMatchObject({ cuttable: null })
    expect(await checkYouTubeCuttable('https://www.youtube.com/watch?v=LCEmiRjPEtQ', { waitMs: 75_000, deps: { runActor: slow as never, readLog: async () => null } })).toMatchObject({ cuttable: null })
    // Andre, 16 Oct: only clear cases — the same keynote's 3 s took 40 s an hour later (<1¢): not refused.
    const karpathySlowLog = ['2026-10-15T19:17:15.837Z [apify] INFO  Extraction succeeded: Andrej Karpathy', '2026-10-15T19:17:15.838Z [apify] INFO  Downloading video (best, mp4)...', '2026-10-15T19:17:56.179Z ACTOR: The Actor run was aborted by the user.'].join('\n')
    expect(await checkYouTubeCuttable('https://www.youtube.com/watch?v=LCEmiRjPEtQ', { waitMs: 120_000, deps: { runActor: slow as never, readLog: async () => karpathySlowLog } })).toMatchObject({ cuttable: null })
    const failed = async () => ({ ...run, status: 'FAILED' })
    expect(await checkYouTubeCuttable('https://www.youtube.com/watch?v=z6gH_v0buUc', { waitMs: 50_000, deps: { runActor: failed as never } })).toMatchObject({ cuttable: null })
    expect(await checkYouTubeCuttable('https://www.youtube.com/@channel', { waitMs: 50_000 })).toEqual({ cuttable: null })
  })
})

describe('ENG-1836 — the section actor\'s minimum charge never takes reels down', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yt-floor-'))
  const refused = (min: string) => new Error(`Apify run failed to start: Maximum cost per run is less than the allowed minimum of $${min}.`)
  const ok = { status: 'SUCCEEDED', datasetId: 's', costUsd: 0.065, runId: 'run-s', indeterminate: false }

  it('the cap meets the minimum the actor set on 5 Nov ($5.00, ENG-1922)', () => {
    expect(YOUTUBE_SECTION_MAX_CHARGE_USD).toBeGreaterThanOrEqual(5)
    expect(chargeMinimumFrom(refused('5.00'))).toBe(5)
    expect(chargeMinimumFrom(refused('0.34'))).toBe(0.34)
    expect(chargeMinimumFrom(new Error('timed out'))).toBeNull()
  })

  it('a refusal for a minimum above the cap retries ONCE at that minimum', async () => {
    const start = vi.fn().mockRejectedValueOnce(refused('0.72')).mockResolvedValueOnce('ran')
    await expect(startWithChargeFloor(start, 0.5)).resolves.toBe('ran')
    expect(start.mock.calls.map((c) => c[0])).toEqual([0.5, 0.72])
  })

  it('above the auto-retry ceiling, or any other error, throws as before', async () => {
    const tooDear = vi.fn().mockRejectedValue(refused(String(CHARGE_FLOOR_RETRY_MAX_USD + 0.5)))
    await expect(startWithChargeFloor(tooDear, 0.5)).rejects.toThrow(/allowed minimum/)
    expect(tooDear).toHaveBeenCalledTimes(1)
    const other = vi.fn().mockRejectedValue(new Error('proxy down'))
    await expect(startWithChargeFloor(other, 0.5)).rejects.toThrow('proxy down')
    expect(other).toHaveBeenCalledTimes(1)
  })

  it('a real section download asks with the $5 cap, and one ask is enough', async () => {
    const runActor = vi.fn().mockResolvedValueOnce(ok)
    const readDataset = vi.fn(async () => [{ downloadUrl: 'https://api.apify.com/v2/key-value-stores/k/records/s.mp4' }])
    const download = vi.fn(async (_url: string, o: { destPath: string }) => { writeFileSync(o.destPath, 'x'); return { ok: true as const, bytes: 10, path: o.destPath } })
    const got = await downloadYouTubeSection('https://www.youtube.com/watch?v=EqhHiUJE8d0', { startSeconds: 2722, endSeconds: 2742 }, {
      destPath: join(dir, 'f.mp4'), maxBytes: 1e8, deadline: Date.now() + 300_000,
      deps: { runActor: runActor as never, readDataset: readDataset as never, download: download as never, shrink: async () => ({ ok: true, bytes: 9 }), probe: async () => ({ width: 1920, height: 1080 }) },
    })
    expect(got.ok).toBe(true)
    expect(runActor.mock.calls.map((c) => (c[2] as { maxChargeUsd: number }).maxChargeUsd)).toEqual([5])
  })

  it('a minimum above $5 is not paid without a new decision: the start is refused, never retried higher', async () => {
    const tooDear = vi.fn().mockRejectedValue(refused('7.50'))
    await expect(startWithChargeFloor(tooDear, YOUTUBE_SECTION_MAX_CHARGE_USD)).rejects.toThrow(/allowed minimum/)
    expect(tooDear).toHaveBeenCalledTimes(1)
  })
})

describe('ENG-1836 — a slow section is waited for, inside the deadline', () => {
  const dir = mkdtempSync(join(tmpdir(), 'yt-wait-'))
  it('waits up to 150 s when the deadline allows, never past the room it keeps for the download and shrink', async () => {
    expect(SECTION_RUN_MAX_WAIT_MS).toBe(150_000)
    const runActor = vi.fn(async () => ({ status: 'FAILED', datasetId: null, costUsd: 0, runId: 'r', indeterminate: false }))
    await downloadYouTubeSection('https://www.youtube.com/watch?v=EqhHiUJE8d0', { startSeconds: 2722, endSeconds: 2742 }, { destPath: join(dir, 'w.mp4'), maxBytes: 1e8, deadline: Date.now() + 400_000, deps: { runActor: runActor as never } })
    expect((runActor.mock.calls[0] as unknown[])[2]).toMatchObject({ waitMs: 150_000, timeoutSecs: 160 })
    runActor.mockClear()
    await downloadYouTubeSection('https://www.youtube.com/watch?v=EqhHiUJE8d0', { startSeconds: 2722, endSeconds: 2742 }, { destPath: join(dir, 'w2.mp4'), maxBytes: 1e8, deadline: Date.now() + 200_000, deps: { runActor: runActor as never } })
    const waited = ((runActor.mock.calls[0] as unknown[])[2] as { waitMs: number }).waitMs
    expect(waited).toBeLessThanOrEqual(200_000 - 70_000)
    expect(waited).toBeGreaterThan(120_000)
  })
})

describe('ENG-1834 — a window the operator named is the cut', () => {
  it('reads "45:21 to 45:41", "45:21–45:41", "1:02:03-1:02:30"; refuses a window too short or too long', async () => {
    const { explicitWindow, momentInWindow, cutMarker, cutWindowIn } = await import('../youtube-moment')
    expect(explicitWindow('the part from 45:21 to 45:41')).toEqual({ startSeconds: 2721, endSeconds: 2741 })
    expect(explicitWindow('1:02:03-1:02:30')).toEqual({ startSeconds: 3723, endSeconds: 3750 })
    expect(explicitWindow('from 10:00 to 11:30')).toBeNull() // 90 s: over the 60 s cap
    expect(explicitWindow('the best moment')).toBeNull()
    expect(cutMarker({ startSeconds: 2721, endSeconds: 2741 })).toBe('[cut 45:21–45:41]')
    expect(cutMarker({ startSeconds: 3723, endSeconds: 3750 })).toBe('[cut 1:02:03–1:02:30]')
    expect(cutWindowIn('Gary Ting on the ATM [cut 45:21–45:41]')).toEqual({ startSeconds: 2721, endSeconds: 2741 })
    // A story's own clock range is never a cut (review of #2230).
    expect(cutWindowIn('Bursa halted trading from 9:30 to 9:45')).toBeNull()
    const lines = [{ start: 2715, end: 2722, text: 'so founders' }, { start: 2722, end: 2730, text: 'cannot treat the company like his atm machine' }, { start: 2760, end: 2765, text: 'later' }]
    expect(momentInWindow(lines, { startSeconds: 2721, endSeconds: 2741 })).toEqual({ startSeconds: 2721, endSeconds: 2741, quote: 'so founders cannot treat the company like his atm machine' })
    expect(momentInWindow(lines, { startSeconds: 2790, endSeconds: 2810 })).toBeNull() // past the end
  })

  it('downloadYouTubeMoment: a cut marker skips the model pick; a clock range in a story does not', async () => {
    const runActor = vi.fn(async () => ({ status: 'SUCCEEDED', datasetId: 't', costUsd: 0.005, runId: 'r', indeterminate: false }))
    const readDataset = vi.fn(async () => [{ transcript: [
      { start: 2700, end: 2710, duration: 10, text: 'one' }, { start: 2720, end: 2730, duration: 10, text: 'founders cannot treat the company like his atm machine' }, { start: 2740, end: 2750, duration: 10, text: 'two' }, { start: 2760, end: 2770, duration: 10, text: 'three' },
    ] }])
    const call = vi.fn(async () => ({ content: '{}', finishReason: 'stop', model: 'm', usage: null }))
    await downloadYouTubeMoment('https://www.youtube.com/watch?v=EqhHiUJE8d0', 'Gary Ting on the ATM [cut 45:21–45:41]', { destPath: '/tmp/x.mp4', maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never } })
    expect(call).not.toHaveBeenCalled()
    await downloadYouTubeMoment('https://www.youtube.com/watch?v=EqhHiUJE8d0', 'trading halted from 45:21 to 45:41', { destPath: '/tmp/y.mp4', maxBytes: 1e8, waitMs: 300_000, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never } })
    expect(call).toHaveBeenCalled()
  })
})

describe('ENG-1820 — a still\'s section is short', () => {
  it('sectionTimeframe takes a margin (8 s by default, 1 s for a still)', async () => {
    const { sectionTimeframe } = await import('../youtube-moment')
    expect(sectionTimeframe({ startSeconds: 2722, endSeconds: 2724 })).toBe('00:45:14-00:45:32')
    expect(sectionTimeframe({ startSeconds: 2722, endSeconds: 2724 }, 1)).toBe('00:45:21-00:45:25')
    expect(sectionTimeframe({ startSeconds: 0, endSeconds: 2 }, 1)).toBe('00:00:00-00:00:03')
  })
})

describe('ENG-1909 — a section run stopped at our wait that settled aborted is time-bound, not unknown', () => {
  it('ABORTED or TIMED-OUT after the abort: "took too long" (retried later), never escalated; a run still unknown is escalated', async () => {
    const { runYouTubeSection, sectionRanOutOfTime, SECTION_TOOK_TOO_LONG } = await import('../youtube-moment')
    expect(sectionRanOutOfTime({ status: 'ABORTED', indeterminate: true })).toBe(true)
    expect(sectionRanOutOfTime({ status: 'TIMED-OUT', indeterminate: true })).toBe(true)
    expect(sectionRanOutOfTime({ status: 'UNKNOWN', indeterminate: true })).toBe(false)
    expect(sectionRanOutOfTime({ status: 'RUNNING', indeterminate: true })).toBe(false)
    expect(sectionRanOutOfTime({ status: 'ABORTED', indeterminate: false })).toBe(false)
    vi.mocked(reportOpsAlert).mockClear()
    const window = { startSeconds: 117, endSeconds: 121 }
    const aborted = vi.fn(async () => ({ status: 'ABORTED', datasetId: null, costUsd: 0.01, runId: 'run-slow', indeterminate: true }))
    const slow = await runYouTubeSection('https://www.youtube.com/watch?v=D76BdIPTfGw', window, { deadline: Date.now() + 300_000, deps: { runActor: aborted as never } })
    expect(slow).toMatchObject({ ok: false, reason: SECTION_TOOK_TOO_LONG, runId: 'run-slow' })
    expect(aborted).toHaveBeenCalledTimes(1)
    expect(reportOpsAlert).not.toHaveBeenCalled()
    const unknown = vi.fn(async () => ({ status: 'UNKNOWN', datasetId: null, costUsd: null, runId: 'run-lost', indeterminate: true }))
    const lost = await runYouTubeSection('https://www.youtube.com/watch?v=D76BdIPTfGw', window, { deadline: Date.now() + 300_000, sink: { service: {}, workspaceId: 'w' } as never, deps: { runActor: unknown as never } })
    expect(lost).toMatchObject({ ok: false, reason: expect.stringMatching(/unknown state/) })
    expect(reportOpsAlert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'youtube_download_indeterminate', dedupeKey: 'run-lost' }))
  })
})
