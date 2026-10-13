// @vitest-environment node
/**
 * ENG-1282 (Q5) — a long YouTube video's moment: found in its timed transcript, checked against it,
 * and only that part downloaded (measured 13 Oct: an exact 36 s cut of a 1h43m keynote for 2.3¢).
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => ({ outcome: 'created' })) }))

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { downloadYouTubeMoment, linesToRead, momentPrompt, readMoment, sectionTimeframe, transcriptLines } from '../youtube-moment'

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
    expect(sectionTimeframe({ startSeconds: 1799, endSeconds: 1826, quote: 'q' })).toBe('00:29:56-00:30:29')
  })
})

describe('downloading only the moment', () => {
  const run = (id: string) => ({ status: 'SUCCEEDED', datasetId: id, costUsd: 0.02, runId: `run-${id}`, indeterminate: false })
  it('transcript → pick → the section at 1080, then 720 when 1080 is not there (never "best": a 4K section costs ~$1)', async () => {
    const runActor = vi.fn(async (actor: string, input: Record<string, unknown>) => (actor.includes('transcript') ? run('t') : input.videoQuality === '1080' ? { ...run('s1'), status: 'FAILED' } : run('s2')))
    const readDataset = vi.fn(async (id: string) => (id === 't' ? rows : [{ downloadUrl: 'https://api.apify.com/v2/key-value-stores/k/records/clip.mp4' }]))
    const call = vi.fn(async () => ({ content: JSON.stringify({ start: 1799, end: 1826, quote: 'Today we are introducing Apple Intelligence' }), finishReason: 'stop', costUsd: 0.001, requestId: 'gen-1' }))
    const download = vi.fn(async () => ({ ok: true as const, bytes: 1000, path: '/tmp/x.mp4' }))
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'Apple launches Apple Intelligence', { destPath: '/tmp/x.mp4', maxBytes: 1e8, deps: { runActor: runActor as never, readDataset: readDataset as never, call: call as never, download: download as never } })
    expect(got).toMatchObject({ ok: true, durationSeconds: 33, moment: { startSeconds: 1799, endSeconds: 1826 } })
    const sections = runActor.mock.calls.filter(([actor]) => actor === 'utils/youtube-video-downloader')
    expect(sections.map(([, input]) => (input as { videoQuality: string }).videoQuality)).toEqual(['1080', '720'])
    expect(sections[0][1]).toMatchObject({ timeframe: '00:29:56-00:30:29', proxyConfiguration: { apifyProxyGroups: ['RESIDENTIAL'], apifyProxyCountry: 'US' } })
    expect((sections[0] as unknown[])[2]).toMatchObject({ build: '0.0.14' })
  })

  it('a transcript that never tells the story downloads nothing', async () => {
    const runActor = vi.fn(async () => run('t'))
    const call = vi.fn(async () => ({ content: '{"start": null, "end": null, "quote": ""}', finishReason: 'stop', costUsd: 0.001, requestId: 'gen-2' }))
    const got = await downloadYouTubeMoment('https://www.youtube.com/watch?v=RXeOiIDNNek', 'A story it never tells', { destPath: '/tmp/x.mp4', maxBytes: 1e8, deps: { runActor: runActor as never, readDataset: (async () => rows) as never, call: call as never } })
    expect(got).toMatchObject({ ok: false, reason: 'Its transcript never tells this story.' })
    expect(runActor).toHaveBeenCalledTimes(1)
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
