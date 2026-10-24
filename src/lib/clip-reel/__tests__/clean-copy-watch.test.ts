// @vitest-environment node
/**
 * ENG-1617 (berita ks, 24 Oct) — a clean copy was found but thrown away silently: its one watch
 * failed, and when it worked, a copy that only lost its opening seconds counted as costlier than the
 * original's blurred logos. A copy that only loses its opening now wins (Andre, 24 Oct), the watch
 * gets a second try with room for it, and a copy not used says why on the hunt's record.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { CleanPlan, CopyHuntReport } from '../clean-copy'

const m = vi.hoisted(() => ({
  find: vi.fn(),
  plan: { kind: 'clean' } as unknown,
}))
vi.mock('../clean-copy', async (orig) => ({
  ...(await orig<typeof import('../clean-copy')>()),
  findCleanCopy: m.find,
  planAroundClutter: () => m.plan,
}))

import { copyCleanUpCost, OPENING_TRIM_SECONDS } from '../clean-copy'
import { findAndWatchCleanCopy } from '../clean-copy-watch'

const COPY = { postUrl: 'https://x.com/kenhans03/status/2113079918447976735', account: '@kenhans03', platform: 'x', path: '/tmp/c.mp4', bytes: 8_525_709, caption: 'Kalam Salan', creditAccount: '@kenhans03', creditPostUrl: 'https://x.com/kenhans03/status/2113079918447976735', creditPlatform: 'x' }
const WINDOW = { startSeconds: 3.5, endSeconds: 43.3, reason: 'The MP greets Prabowo in Javanese.', trimChecked: true, adjustments: [] }

function run(over: { originalPlan?: CleanPlan; timeLeft?: number; watch?: ReturnType<typeof vi.fn> } = {}) {
  const report: CopyHuntReport = { checked: [] }
  const watch = over.watch ?? vi.fn(async () => ({ window: WINDOW, analysis: { clutter: [], keepClear: [] }, costRefs: [], attempts: 1 }))
  const result = findAndWatchCleanCopy({
    service: {} as never,
    workspaceId: 'ws',
    actorUserId: 'u',
    original: { postUrl: 'https://www.instagram.com/p/De1YnHmk9Pu/', account: '@sinarharian', platform: 'instagram', postedAt: null, path: '/tmp/o.mp4', durationSeconds: 240, caption: '', storyPoint: '' },
    workDir: '/tmp',
    timeLeft: () => over.timeLeft ?? 300_000,
    costRefs: [],
    report,
    originalPlan: over.originalPlan ?? { kind: 'blur', patches: [], note: 'Blurred another outlet\'s logo on it where it sits.' },
    probe: async () => ({ durationSeconds: 125.5, width: 720, height: 1280, hasAudio: true }) as never,
    watch: watch as never,
  })
  return { result, report, watch }
}

beforeEach(() => {
  m.find.mockReset().mockResolvedValue(COPY)
  m.plan = { kind: 'clean' }
})

describe('copyCleanUpCost', () => {
  it('a later start that only cuts the opening, leaving a full reel, costs no more than a blur', () => {
    expect(copyCleanUpCost({ kind: 'trim', startSeconds: 7.9, note: '' }, WINDOW)).toBe(1)
    expect(copyCleanUpCost({ kind: 'trim', startSeconds: WINDOW.startSeconds + OPENING_TRIM_SECONDS, note: '' }, WINDOW)).toBe(1)
  })

  it('a later start past the opening, or one that leaves too short a reel, keeps its cost', () => {
    expect(copyCleanUpCost({ kind: 'trim', startSeconds: 20, note: '' }, WINDOW)).toBe(2)
    expect(copyCleanUpCost({ kind: 'trim', startSeconds: 8, note: '' }, { startSeconds: 0, endSeconds: 20 })).toBe(2)
  })

  it('every other clean-up costs what it always did', () => {
    expect(copyCleanUpCost({ kind: 'clean' }, WINDOW)).toBe(0)
    expect(copyCleanUpCost({ kind: 'crop', top: 0.1, bottom: 0, note: '' }, WINDOW)).toBe(3)
  })
})

describe('findAndWatchCleanCopy — the berita ks copy (24 Oct)', () => {
  it('a copy whose logo shows only in its first seconds replaces an original with blurred logos', async () => {
    m.plan = { kind: 'trim', startSeconds: 7.9, note: 'Starts after the clutter in the opening seconds.' }
    const { result, report } = run()
    const found = await result
    expect(found?.copy.postUrl).toBe(COPY.postUrl)
    expect(found?.plan).toEqual(m.plan)
    expect(report.not_used).toBeUndefined()
  })

  it('a copy that must lose more than its opening is not used, and the hunt says why', async () => {
    m.plan = { kind: 'trim', startSeconds: 20, note: '' }
    const { result, report } = run()
    expect(await result).toBeNull()
    expect(report.not_used).toEqual({ post_url: COPY.postUrl, reason: "its own clean-up (trim) costs it more than the original's (blur)" })
  })

  it('a failed watch of the copy is told on the hunt, and the watch may try again when there is room', async () => {
    const watch = vi.fn(async () => ({ window: WINDOW, analysis: null, costRefs: [], attempts: 2, error: 'OpenRouter Video API error: 500' }))
    const { result, report } = run({ watch })
    expect(await result).toBeNull()
    expect(report.not_used?.reason).toBe('watching it failed: OpenRouter Video API error: 500')
    const params = (watch.mock.calls[0] as unknown[])[0] as { mayRetry: () => boolean }
    expect(params.mayRetry()).toBe(true)
  })

  it('no second watch when the slot has no room for one', async () => {
    const { result, watch } = run({ timeLeft: 100_000 })
    await result
    const params = (watch.mock.calls[0] as unknown[])[0] as { mayRetry: () => boolean }
    expect(params.mayRetry()).toBe(false)
  })

  it('a copy too long for a reel says so', async () => {
    const report: CopyHuntReport = { checked: [] }
    const found = await findAndWatchCleanCopy({
      service: {} as never, workspaceId: 'ws', actorUserId: 'u',
      original: { postUrl: 'o', account: '@o', platform: 'instagram', postedAt: null, path: '/tmp/o.mp4', durationSeconds: 240, caption: '', storyPoint: '' },
      workDir: '/tmp', timeLeft: () => 300_000, costRefs: [], report,
      originalPlan: { kind: 'blur', patches: [], note: '' },
      probe: async () => ({ durationSeconds: 400, width: 720, height: 1280, hasAudio: true }) as never,
      watch: vi.fn() as never,
    })
    expect(found).toBeNull()
    expect(report.not_used?.reason).toBe('it is 400 s long, outside what a reel is made from')
  })
})

describe('review — a later start never cuts the moment the reel is about', () => {
  it('a copy whose payoff or main action falls before its new start keeps the trim cost', () => {
    const trim = { kind: 'trim' as const, startSeconds: 8.3, note: '' }
    expect(copyCleanUpCost(trim, WINDOW, { payoff_seconds: 6 })).toBe(2)
    expect(copyCleanUpCost(trim, WINDOW, { main_action_seconds: 5 })).toBe(2)
    expect(copyCleanUpCost(trim, WINDOW, { payoff_seconds: 10, main_action_seconds: 9 })).toBe(1)
    expect(copyCleanUpCost(trim, WINDOW, { payoff_seconds: null, main_action_seconds: null })).toBe(1)
  })

  it('such a copy is not used against a blurred original', async () => {
    m.plan = { kind: 'trim', startSeconds: 8.3, note: '' }
    const watch = vi.fn(async () => ({ window: WINDOW, analysis: { clutter: [], keepClear: [], payoff_seconds: 6 }, costRefs: [], attempts: 1 }))
    const { result, report } = run({ watch })
    expect(await result).toBeNull()
    expect(report.not_used?.reason).toContain('costs it more')
  })
})
