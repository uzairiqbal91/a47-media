// @vitest-environment node
/**
 * ENG-1381 (production, 18 Oct) — the section downloader can end SUCCEEDED having stored a cut-off MP4
 * (no index: "moov atom not found"), or one whose sound stops after one packet. Such a part is asked for
 * again in a later slot (a new download), never failed for good on the first try.
 */
import { describe, expect, it, vi } from 'vitest'

const probe = vi.hoisted(() => vi.fn())
vi.mock('../compose-seventy-thirty', async (importOriginal) => ({ ...(await importOriginal<object>()), probeMedia: probe }))

import { cutTalkSlidesTogether, outOfTime } from '../styled-talk-hunt'
import { CUT_OFF_REASON, partReason, shrinkScript } from '../talk-sandbox'
import type { TalkMoment } from '../youtube-storyboard'

const moment = (at: number): TalkMoment => ({ startSeconds: at, endSeconds: at + 20, quote: `said at ${at}`, headline: `At ${at}`, body: `Said at ${at}.`, shows: `At ${at}` })
const row = { id: 'reel-1', client_workspace_id: 'w', requested_by: 'u' }
const p = () => ({
  service: {} as never, row, ctx: { sink: { service: {}, workspaceId: 'w', actorUserId: 'u' } } as never, costRefs: [],
  timeLeft: () => 400_000, deadline: Date.now() + 400_000, workDir: '/tmp', url: 'https://www.youtube.com/watch?v=LCEmiRjPEtQ', account: '@yc', title: 't',
})
const runSection = vi.fn(async (_u: string, w: { startSeconds: number }) => ({ ok: true as const, fileUrl: `https://api.apify.com/f${w.startSeconds}`, runId: `r${w.startSeconds}`, costUsd: 0.03 }))

describe('ENG-1381 — a cut-off copy from the downloader', () => {
  it('the Sandbox marks a part whose file ffmpeg cannot open as cut off ("b"), not as a failed conversion', () => {
    const script = shrinkScript([{ key: '0', fileUrl: 'https://api.apify.com/a.mp4' }])
    expect(script).toContain(`grep -qE 'moov atom not found|Invalid data found when processing input' /tmp/talk/err0; then echo "b$rc"; else echo "f$rc"; fi > /tmp/talk/rc0`)
    expect(partReason('b183')).toBe(CUT_OFF_REASON)
    // Any other ffmpeg failure is still final.
    expect(partReason('f183')).toBe('its copy could not be converted')
  })

  it('a cut-off part is retryable in a later slot; a copy that will not convert is not', () => {
    expect(outOfTime(`Its moment could not be used: ${CUT_OFF_REASON}.`)).toBe(true)
    expect(outOfTime(`Its moment could not be used: ${CUT_OFF_REASON} (no sound).`)).toBe(true)
    expect(outOfTime('Its moment could not be used: its copy could not be converted.')).toBe(false)
  })

  it('cutTalkSlidesTogether: a cut-off part and a converted copy with no sound both come back retryable, with the run logged', async () => {
    probe.mockResolvedValue({ durationSeconds: 55, width: 1920, height: 1080, hasAudio: false })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const shrink = vi.fn(async () => new Map([
      ['0', { ok: false as const, reason: CUT_OFF_REASON }],
      ['1', { ok: true as const, path: '/tmp/no-such-dir/1.mp4' }],
    ]))
    const got = await cutTalkSlidesTogether(p(), [{ moment: moment(452), index: 0 }, { moment: moment(1374), index: 4 }], { runSection: runSection as never, open: async () => ({ shrink, stop: async () => undefined }) as never })
    expect(got).toEqual([
      { failed: `Its moment could not be used: ${CUT_OFF_REASON}.` },
      { failed: `Its moment could not be used: ${CUT_OFF_REASON} (no sound).` },
    ])
    expect((got as Array<{ failed: string }>).every((r) => outOfTime(r.failed))).toBe(true)
    const logged = warn.mock.calls.filter(([msg]) => String(msg).includes('came back cut off')).map(([, ctx]) => ctx)
    expect(logged).toEqual([{ reelId: 'reel-1', slide: 0, runId: 'r452' }, { reelId: 'reel-1', slide: 4, runId: 'r1374' }])
    warn.mockRestore()
  })
})
