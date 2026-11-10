/**
 * ENG-1952 — a watch the model errored out of, with nothing usable, is retried once and then
 * refunded; it is never charged as a success.
 *
 * Measured (ENG-1935 case study): 4 of 31 real watches ended `finish_reason: error` after a few
 * lines, and the CHARGE Blender film failed 3 out of 3. Each was returned as a success and charged.
 * The two replies below are those real shapes: CHARGE (no speech, a few titles, no breakdown) is
 * unusable; Tears of Steel (a real transcript, then the error) is a usable partial and keeps
 * today's behaviour.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const videoMock = vi.fn(async (..._a: unknown[]): Promise<unknown> => FULL)
vi.mock('@/lib/ai/openrouter', async (orig) => {
  const actual = await orig<typeof import('@/lib/ai/openrouter')>()
  return {
    ...actual,
    callOpenRouterVideoDetailed: async (...a: unknown[]) => {
      const r = await videoMock(...a)
      return typeof r === 'string' ? { content: r, finishReason: 'stop', model: null, usage: null } : r
    },
  }
})
vi.mock('@/lib/ingest/youtube-metadata', () => ({ fetchYouTubeVideoInfo: async () => null }))
// The YouTube leg's caption fallback (ENG-1118). CHARGE has no speech, so it finds nothing.
const monidMock = vi.fn(async (..._a: unknown[]): Promise<string | null> => null)
vi.mock('@/lib/ingest/social-post-media', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/social-post-media')>()
  return { ...actual, fetchYouTubeTranscriptViaMonid: (...a: unknown[]) => monidMock(...a) }
})
// The quote bank runs beside a research watch of YouTube; it is not what these tests are about.
vi.mock('@/lib/ingest/youtube-quote-bank', () => ({ buildYouTubeQuoteBank: async () => ({ bank: [] }) }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import { executeAgentTool } from '@/lib/agent/agent-tools'
import { createOperatorVideoReader } from '@/lib/agent/operator-video-source'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import {
  analyzeVideoBytes,
  ERROR_RETRY_TAG,
  isUnusableErroredReply,
  WATCH_VIDEO_CREDIT_COST,
  WATCH_VIDEO_TAG,
  WatchVideoError,
  YOUTUBE_WATCH_TIMEOUT_MS,
} from '@/lib/agent/watch-video'
import { MIN_MODEL_ATTEMPT_MS } from '@/lib/agent/watch-deadline'
import { WATCH_VIDEO_NOT_WATCHED_CREDIT_COST } from '@/lib/agent/tool-costs'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'
import type { SupabaseClient } from '@supabase/supabase-js'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const CHARGE_URL = 'https://www.youtube.com/watch?v=UXqq0ZvbOnk'

const FULL = '## TRANSCRIPT\n(no spoken words)\n\n## ON-SCREEN TEXT\nCHARGE\n\n## BREAKDOWN\n**Hook:** a guard in a power plant.'

/** The CHARGE film's real reply (ENG-1935 raw, staging run 1), shortened. */
const CHARGE_ERRORED = {
  content: '## TRANSCRIPT\n(no spoken words)\n\n## ON-SCREEN TEXT\nblender\n2%\nVÖRÐUR\nCHARGE\nWritten and Directed by\nHjalti Hjálmarsson',
  finishReason: 'error',
  model: null,
  usage: null,
}

/** Tears of Steel (ENG-1935 raw, eng-1930 run): a real transcript, then the error. */
const TEARS_ERRORED = {
  content: "## TRANSCRIPT\nWe have main engine start. Four, three, two, one.\n\nYou're a jerk, Thom.\n\nLook, Celia, we have to follow our passions.",
  finishReason: 'error',
  model: null,
  usage: null,
}

let calls: Array<{ fn: string; args: Record<string, unknown> }>
let client: SupabaseClient

function makeClient() {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args })
      return { data: null, error: null }
    },
  } as unknown as SupabaseClient
}

const fns = () => calls.map((c) => c.fn)

beforeEach(() => {
  vi.clearAllMocks()
  videoMock.mockImplementation(async () => FULL)
  monidMock.mockResolvedValue(null)
  calls = []
  client = makeClient()
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner',
  } as never)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('isUnusableErroredReply — pure', () => {
  it('CHARGE: an error with no speech and no breakdown is unusable', () => {
    expect(isUnusableErroredReply({ raw: CHARGE_ERRORED.content, finishReason: 'error' })).toBe(true)
    expect(isUnusableErroredReply({ raw: '', finishReason: 'error' })).toBe(true)
    expect(isUnusableErroredReply({ raw: '## TRANSCRIPT\n', finishReason: 'length' })).toBe(true)
  })

  it('Tears of Steel: an error after a real transcript is usable', () => {
    expect(isUnusableErroredReply({ raw: TEARS_ERRORED.content, finishReason: 'error' })).toBe(false)
  })

  it('an error after a breakdown with content is usable', () => {
    expect(isUnusableErroredReply({ raw: '## TRANSCRIPT\n(no spoken words)\n\n## BREAKDOWN\n**Hook:** x', finishReason: 'error' })).toBe(false)
  })

  it('a finished answer, or a provider that did not say, is never unusable here', () => {
    expect(isUnusableErroredReply({ raw: CHARGE_ERRORED.content, finishReason: 'stop' })).toBe(false)
    expect(isUnusableErroredReply({ raw: CHARGE_ERRORED.content, finishReason: null })).toBe(false)
  })
})

describe('watch_video — retry once, then refund', () => {
  it('errored → retried once on the same model, tagged; a good retry is returned and charged ONCE', async () => {
    videoMock.mockResolvedValueOnce(CHARGE_ERRORED).mockResolvedValueOnce(FULL)
    const res = await executeAgentTool('watch_video', { url: CHARGE_URL }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as { breakdown: string; partial: boolean }
    expect(data.breakdown).toContain('power plant')
    expect(data.partial).toBe(false)
    expect(videoMock).toHaveBeenCalledTimes(2)
    const first = videoMock.mock.calls[0][3] as { model: string; tag: string; timeout: number }
    const second = videoMock.mock.calls[1][3] as { model: string; tag: string; timeout: number }
    expect(second.model).toBe(first.model)
    expect(first.tag).toBe(WATCH_VIDEO_TAG)
    expect(second.tag).toBe(ERROR_RETRY_TAG)
    // The retry shares the first call's limit; it never gets a fresh one.
    expect(second.timeout).toBeLessThanOrEqual(YOUTUBE_WATCH_TIMEOUT_MS)
    expect(fns()).toEqual(['deduct_credits'])
  })

  it('errored twice → a plain failure and exactly ONE refund, under the charge\'s own dedupe key', async () => {
    videoMock.mockResolvedValueOnce(CHARGE_ERRORED).mockResolvedValueOnce(CHARGE_ERRORED)
    const res = await executeAgentTool('watch_video', { url: CHARGE_URL }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/^The video model could not read this video/)
    expect(res.error).toMatch(/refunded/)
    expect(videoMock).toHaveBeenCalledTimes(2)
    expect(fns()).toEqual(['deduct_credits', 'refund_credits'])
    const [deduct, refund] = calls
    expect(refund.args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST)
    expect(refund.args.p_usage_ref).toBe(dedupeUsageRef(deduct.args.p_dedupe_id as string))
  })

  it('a usable partial (real transcript, then the error) is unchanged: one call, charged, flagged partial', async () => {
    videoMock.mockResolvedValueOnce(TEARS_ERRORED)
    const res = await executeAgentTool('watch_video', { url: CHARGE_URL }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as { partial: boolean; note: string }
    expect(data.partial).toBe(true)
    expect(data.note).toMatch(/^INCOMPLETE/)
    expect(videoMock).toHaveBeenCalledTimes(1)
    expect(fns()).toEqual(['deduct_credits'])
  })

  it('with too little of the limit left, no retry is started: the watch fails and is refunded once', async () => {
    const t0 = 1_000_000
    const now = vi.spyOn(Date, 'now').mockReturnValue(t0)
    videoMock.mockImplementationOnce(async () => {
      now.mockReturnValue(t0 + YOUTUBE_WATCH_TIMEOUT_MS - MIN_MODEL_ATTEMPT_MS + 1)
      return CHARGE_ERRORED
    })
    const res = await executeAgentTool('watch_video', { url: CHARGE_URL }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(res.error).toMatch(/^The video model could not read this video/)
    expect(videoMock).toHaveBeenCalledTimes(1)
    expect(fns()).toEqual(['deduct_credits', 'refund_credits'])
  })

  it('errored twice, then YouTube captions: caption-only price, not a full refund', async () => {
    videoMock.mockResolvedValueOnce(CHARGE_ERRORED).mockResolvedValueOnce(CHARGE_ERRORED)
    monidMock.mockResolvedValueOnce('Blender, two percent, CHARGE.')
    const res = await executeAgentTool('watch_video', { url: CHARGE_URL }, WS, USER, client)
    expect(res.success).toBe(true)
    const data = res.data as { partial_reason?: string; note: string }
    expect(data.partial_reason).toBe('not_watched')
    expect(data.note).toMatch(/^NOT WATCHED/)
    expect(fns()).toEqual(['deduct_credits', 'refund_credits'])
    expect(calls[1].args.p_amount).toBe(WATCH_VIDEO_CREDIT_COST - WATCH_VIDEO_NOT_WATCHED_CREDIT_COST)
    expect(calls[1].args.p_amount).toBe(13)
  })

  it('a safety block on the retry is still a failure, refunded once', async () => {
    videoMock
      .mockResolvedValueOnce(CHARGE_ERRORED)
      .mockResolvedValueOnce({ content: null, finishReason: 'content_filter', model: null, usage: null })
    const res = await executeAgentTool('watch_video', { url: CHARGE_URL }, WS, USER, client)
    expect(res.success).toBe(false)
    expect(videoMock).toHaveBeenCalledTimes(2)
    expect(fns()).toEqual(['deduct_credits', 'refund_credits'])
  })
})

describe('the bytes leg (uploads, TikTok, Instagram) follows the same rule', () => {
  it('retries once, then names the failure', async () => {
    videoMock.mockResolvedValueOnce(CHARGE_ERRORED).mockResolvedValueOnce(FULL)
    const ok = await analyzeVideoBytes({ bytes: Buffer.from('fake-mp4') })
    expect(ok.breakdown).toContain('power plant')
    expect((videoMock.mock.calls[1][3] as { tag: string }).tag).toBe(ERROR_RETRY_TAG)

    videoMock.mockResolvedValueOnce(CHARGE_ERRORED).mockResolvedValueOnce(CHARGE_ERRORED)
    const failed = analyzeVideoBytes({ bytes: Buffer.from('fake-mp4') })
    await expect(failed).rejects.toBeInstanceOf(WatchVideoError)
    await expect(failed).rejects.toThrow(/could not read this video/)
  })
})

describe('research path (operator-video-source) — same rule, one charge per video', () => {
  const reader = () => createOperatorVideoReader({
    serviceClient: client,
    workspaceId: WS,
    actorUserId: USER,
    idempotencyKey: 'a47-effect-eng-1952',
  })

  it('a good retry is a source, charged once and not refunded', async () => {
    videoMock.mockResolvedValueOnce(CHARGE_ERRORED).mockResolvedValueOnce(FULL)
    const out = await reader().read(CHARGE_URL)
    expect(out.ok).toBe(true)
    expect(videoMock).toHaveBeenCalledTimes(2)
    expect(fns()).toEqual(['deduct_credits'])
  })

  it('errored twice → not a source, and exactly one refund under the per-video dedupe key', async () => {
    videoMock.mockResolvedValueOnce(CHARGE_ERRORED).mockResolvedValueOnce(CHARGE_ERRORED)
    const out = await reader().read(CHARGE_URL)
    expect(out.ok).toBe(false)
    if (!out.ok) expect(out.reason).toBe('fetch_failed')
    expect(fns()).toEqual(['deduct_credits', 'refund_credits'])
    expect(calls[1].args.p_usage_ref).toBe(dedupeUsageRef(calls[0].args.p_dedupe_id as string))
  })

  it('a usable partial is still a source, charged, with one model call', async () => {
    videoMock.mockResolvedValueOnce(TEARS_ERRORED)
    const out = await reader().read(CHARGE_URL)
    expect(out.ok).toBe(true)
    expect(videoMock).toHaveBeenCalledTimes(1)
    expect(fns()).toEqual(['deduct_credits'])
  })
})
