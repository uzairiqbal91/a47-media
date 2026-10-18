// @vitest-environment node
/**
 * ENG-1382 — a long X video's best moment: its speech transcribed in parts from the smallest copy, the
 * moment picked from it, and only the HLS parts around the moment fetched at the best quality.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  X_MOMENT_MIN_MS,
  bestVariant,
  downloadXMoment,
  longXRefusal,
  parseMasterPlaylist,
  parseMediaPlaylist,
  segmentsCovering,
  transcriptParts,
} from '../x-moment'

const BASE = 'https://video.twimg.com/amplify_video/2110914517546991616/pl/u6z6YH736lQpU4zI.m3u8'
// The Tesla Roadster event's master playlist, as X served it on 18 Oct.
const MASTER = `#EXTM3U
#EXT-X-VERSION:6
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-32000",AUTOSELECT=YES,URI="/amplify_video/2110914517546991616/pl/mp4a/32000/PhiweGfMOZh3syLc.m3u8"
#EXT-X-MEDIA:NAME="Audio",TYPE=AUDIO,GROUP-ID="audio-128000",AUTOSELECT=YES,URI="/amplify_video/2110914517546991616/pl/mp4a/128000/KkLtK3znN7XvGA8G.m3u8"

#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=91794,BANDWIDTH=208939,RESOLUTION=456x270,CODECS="mp4a.40.2,avc1.4D4015",AUDIO="audio-32000"
/amplify_video/2110914517546991616/pl/avc1/456x270/HVUm21ezwHmVHjql.m3u8
#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=2026303,BANDWIDTH=4707984,RESOLUTION=1828x1080,CODECS="mp4a.40.2,avc1.640032",AUDIO="audio-128000"
/amplify_video/2110914517546991616/pl/avc1/1828x1080/2TEdaDw51yI1EkTQ.m3u8
`

/** A VOD media playlist of 3-second parts over `seconds`, its last part shorter. */
function mediaPlaylist(kind: 'vid' | 'aud', seconds: number): string {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:6', '#EXT-X-TARGETDURATION:3', '#EXT-X-PLAYLIST-TYPE:VOD', `#EXT-X-MAP:URI="/amplify_video/1/${kind}/init.mp4"`]
  for (let t = 0; t < seconds; t += 3) {
    const end = Math.min(seconds, t + 3)
    lines.push(`#EXTINF:${(end - t).toFixed(3)},`, `/amplify_video/1/${kind}/${t * 1000}/${end * 1000}/part.m4s`)
  }
  return [...lines, '#EXT-X-ENDLIST'].join('\n')
}

describe('pure helpers', () => {
  it('the master playlist: variants and sound tracks made absolute; the sharpest ≤1080p variant chosen', () => {
    const { variants, audio } = parseMasterPlaylist(MASTER, BASE)
    expect(variants).toHaveLength(2)
    const best = bestVariant(variants)
    expect(best).toEqual({ uri: 'https://video.twimg.com/amplify_video/2110914517546991616/pl/avc1/1828x1080/2TEdaDw51yI1EkTQ.m3u8', width: 1828, height: 1080, bandwidth: 4707984, audioGroup: 'audio-128000' })
    expect(audio['audio-128000']).toBe('https://video.twimg.com/amplify_video/2110914517546991616/pl/mp4a/128000/KkLtK3znN7XvGA8G.m3u8')
    expect(bestVariant([...variants, { uri: 'u', width: 3840, height: 2160, bandwidth: 9e6, audioGroup: null }])?.height).toBe(1080)
  })

  it('a media playlist: its init part and timed parts; only the parts covering a moment are taken', () => {
    const { init, segments } = parseMediaPlaylist(mediaPlaylist('vid', 1277.3), BASE)
    expect(init).toBe('https://video.twimg.com/amplify_video/1/vid/init.mp4')
    expect(segments).toHaveLength(426)
    expect(segments.at(-1)?.end).toBeCloseTo(1277.3, 3)
    const covering = segmentsCovering(segments, 592, 638)
    expect(covering[0].start).toBe(591)
    expect(covering.at(-1)?.end).toBe(639)
    expect(covering).toHaveLength(16)
  })

  it('the 21-minute event is transcribed in three parts of at most 8 minutes', () => {
    expect(transcriptParts(1277.4)).toEqual([{ start: 0, seconds: 480 }, { start: 480, seconds: 480 }, { start: 960, seconds: expect.closeTo(317.4, 3) }])
  })

  it('a refusal names the real length and the limit; the 21-minute event is not refused', () => {
    expect(longXRefusal(1277.4, { clipMaxSeconds: 300, momentsOn: true })).toBeNull()
    expect(longXRefusal(120, { clipMaxSeconds: 300, momentsOn: false })).toBeNull()
    expect(longXRefusal(1277.4, { clipMaxSeconds: 300, momentsOn: false })).toBe('this video is 21 minutes long; only clips up to 5 minutes can be used.')
    expect(longXRefusal(4500, { clipMaxSeconds: 300, momentsOn: true })).toBe('this video is 75 minutes long; only videos up to 60 minutes can be cut to their best moment.')
  })
})

describe('downloadXMoment', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'x-moment-test-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  const video = {
    videoUrl: 'https://video.twimg.com/amplify_video/1/vid/avc1/1828x1080/top.mp4', sharedFromStatusId: null, authorHandle: '@cb_doge', authorFollowers: 1, authorVerified: true,
    text: 'Here’s the full Tesla Roadster unveiling event.', postedAt: null, durationSeconds: 1277.4, width: 1828, height: 1080,
    hlsUrl: BASE, smallestVideoUrl: 'https://video.twimg.com/amplify_video/1/vid/avc1/456x270/small.mp4', smallestBitrate: 256_000,
  }

  function deps() {
    const downloaded: string[] = []
    return {
      downloaded,
      download: vi.fn(async (url: string, o: { destPath: string }) => { downloaded.push(url); await writeFile(o.destPath, 'x'); return { ok: true as const, path: o.destPath, bytes: 1, contentType: 'video/mp4' } }),
      // Each part hears one line at its 120th second.
      transcribe: vi.fn(async (_s: unknown, p: { startSeconds: number }) => ({
        ok: true as const,
        words: (p.startSeconds === 480 ? 'and here it is the new Roadster lifting off the ground for the very first time' : 'thank you all for coming tonight to our event').split(' ').map((text, i) => ({ text, start: 120 + i * 0.5, end: 120.4 + i * 0.5 })),
        costs: [{ provider: 'fal' as const, externalId: `x:${p.startSeconds}`, costUsd: 0.048, recorded: true }],
      })),
      // One line per stretch of speech (a gap over 5 s ends it).
      toLines: (words: ReadonlyArray<{ text: string; start: number; end: number }>) => {
        const lines: Array<{ start: number; end: number; text: string }> = []
        for (const [i, w] of words.entries()) {
          if (i === 0 || w.start - words[i - 1].end > 5) lines.push({ start: w.start, end: w.end, text: w.text })
          else { const l = lines.at(-1)!; l.end = w.end; l.text += ` ${w.text}` }
        }
        return lines
      },
      call: vi.fn(async () => ({ content: JSON.stringify({ start: 595, end: 630, quote: 'and here it is the new Roadster lifting off' }), finishReason: 'stop' })),
      fetchText: vi.fn(async (url: string) => (url === BASE ? MASTER : url.includes('/mp4a/') ? mediaPlaylist('aud', 1277.3) : mediaPlaylist('vid', 1277.3))),
      mux: vi.fn(async (_v: string, _a: string | null, out: string) => { await writeFile(out, 'muxed') }),
      probe: vi.fn(async () => ({ width: 1828, height: 1080, hasAudio: true })),
    }
  }
  const sink = { service: {} as never, workspaceId: 'ws-1', actorUserId: 'user-1' }

  it('transcribes the whole video in parts, picks the moment, and fetches only the parts around it at 1080p with their sound', async () => {
    const d = deps()
    const got = await downloadXMoment(video as never, 'A highlight reel — Tesla Roadster event', { destPath: join(dir, 'source.mp4'), workDir: dir, maxBytes: 200 * 1024 * 1024, sink, waitMs: 300_000, deps: d as never })
    expect(got).toMatchObject({ ok: true, path: join(dir, 'source.mp4'), moment: { startSeconds: 595, endSeconds: 630 }, sectionStartSeconds: 585, durationSeconds: 54 })
    // The speech: the smallest copy, in three parts side by side, each with its own ledger key.
    expect(d.downloaded[0]).toBe(video.smallestVideoUrl)
    expect(d.transcribe.mock.calls.map(([, p]) => (p as { startSeconds: number }).startSeconds).sort((a, b) => a - b)).toEqual([0, 480, 960])
    expect(new Set(d.transcribe.mock.calls.map(([, p]) => (p as unknown as { externalId: string }).externalId)).size).toBe(3)
    // The pick is the highlight ask, with the moment's line read at its place in the whole video (480 + 120 s).
    const [system, user] = d.call.mock.calls[0] as unknown as [string, string]
    expect(system).toMatch(/strongest moment/)
    expect(user).toContain('[600s] and here it is the new Roadster')
    // Only the parts around the moment (587–638 s, a margin either side): 1080p video and its 128k sound.
    const parts = d.downloaded.slice(1)
    expect(parts.filter((u) => u.includes('/vid/'))).toHaveLength(1 + 18)
    expect(parts.filter((u) => u.includes('/aud/'))).toHaveLength(1 + 18)
    expect(parts.every((u) => u.startsWith('https://video.twimg.com/'))).toBe(true)
    expect(d.fetchText).toHaveBeenCalledWith('https://video.twimg.com/amplify_video/2110914517546991616/pl/avc1/1828x1080/2TEdaDw51yI1EkTQ.m3u8')
    expect(d.mux).toHaveBeenCalledWith(expect.stringMatching(/video\.mp4$/), expect.stringMatching(/audio\.mp4$/), join(dir, 'source.mp4'), expect.any(Number))
    // The speech's cost comes back for the reel's cost list.
    if (got.ok) expect(got.costRefs).toHaveLength(3)
  })

  it('no moment holds: no clip, nothing fetched past the speech, the reason said', async () => {
    const d = deps()
    d.call.mockResolvedValueOnce({ content: JSON.stringify({ start: null, end: null, quote: '' }), finishReason: 'stop' })
    const got = await downloadXMoment(video as never, 'highlight', { destPath: join(dir, 'source.mp4'), workDir: dir, maxBytes: 200 * 1024 * 1024, sink, waitMs: 300_000, deps: d as never })
    expect(got).toMatchObject({ ok: false, code: 'unavailable', reason: 'No moment in its speech could be picked for a highlight.' })
    expect(d.downloaded).toEqual([video.smallestVideoUrl])
    expect(d.mux).not.toHaveBeenCalled()
  })

  it('over an hour: refused before anything is downloaded, naming the length', async () => {
    const d = deps()
    const got = await downloadXMoment({ ...video, durationSeconds: 4500 } as never, 'highlight', { destPath: join(dir, 'source.mp4'), workDir: dir, maxBytes: 200 * 1024 * 1024, sink, waitMs: 300_000, deps: d as never })
    expect(got).toMatchObject({ ok: false, reason: 'This video is 75 minutes long; only videos up to 60 minutes can be cut to their best moment.' })
    expect(d.download).not.toHaveBeenCalled()
  })

  it('needs more than an ordinary hunt slot with the watch after it, less than a long one', () => {
    expect(120_000 + X_MOMENT_MIN_MS).toBeGreaterThan(270_000)
    expect(120_000 + X_MOMENT_MIN_MS).toBeLessThan(420_000)
  })
})
