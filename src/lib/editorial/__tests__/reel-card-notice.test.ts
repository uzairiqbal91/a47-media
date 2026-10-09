/** ENG-1032 — the "card ready" notice waits for the day's videos, is sent once, and is never lost. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const notifyMock = vi.fn(async (..._a: unknown[]): Promise<boolean> => true)
vi.mock('../notify', () => ({ notifyRoutine: (...a: unknown[]) => notifyMock(...a) }))
const reelsMock = vi.fn()
vi.mock('@/lib/clip-reel/reel-store', () => ({
  STORY_GONE_REASON: 'This story was dropped, so its video is not made.',
  listReelsForPlan: (...a: unknown[]) => reelsMock(...a),
}))

const huntMock = vi.fn(async (..._a: unknown[]): Promise<unknown> => null)
vi.mock('@/lib/clip-reel/candidate-store', () => ({ getHunt: (...a: unknown[]) => huntMock(...a) }))

import { notifyWhenVideosSettle } from '../reel-card-notice'

/** One plan row with a real compare-and-set on `card_notified_at`. */
function service(plan: { status?: string; card_notified_at?: string | null } = {}, opts: { routineMissing?: boolean } = {}) {
  const row = { id: 'p1', routine_id: 'r1', client_workspace_id: 'ws', status: plan.status ?? 'proposed', card_notified_at: plan.card_notified_at ?? null }
  const svc = {
    row,
    from(table: string) {
      let patch: Record<string, unknown> | null = null
      const filters: Array<(r: typeof row) => boolean> = []
      const chain: Record<string, unknown> = {
        select: () => chain,
        update: (p: Record<string, unknown>) => { patch = p; return chain },
        eq: (c: string, v: unknown) => { filters.push((r) => (r as Record<string, unknown>)[c] === v || c === 'id' || c === 'plan_id' || c === 'kind'); return chain },
        is: (c: string, v: unknown) => { filters.push((r) => (r as Record<string, unknown>)[c] === v); return chain },
        neq: () => chain,
        maybeSingle: async () => {
          if (table === 'editorial_routines') return { data: opts.routineMissing ? null : { owner_user_id: 'owner' }, error: null }
          if (!patch) return { data: { ...row }, error: null }
          if (!filters.every((f) => f(row))) return { data: null, error: null }
          Object.assign(row, patch)
          return { data: { id: row.id }, error: null }
        },
        then: (resolve: (v: unknown) => unknown) => {
          if (patch && filters.every((f) => f(row))) Object.assign(row, patch)
          return resolve({ count: 3, error: null })
        },
      }
      return chain
    },
  }
  return svc
}

beforeEach(() => {
  notifyMock.mockReset()
  notifyMock.mockResolvedValue(true)
  huntMock.mockReset()
  huntMock.mockResolvedValue(null)
})

describe('notifyWhenVideosSettle', () => {
  it('waits while any video is still being made', async () => {
    reelsMock.mockResolvedValue([{ status: 'ready' }, { status: 'making' }])
    expect(await notifyWhenVideosSettle(service() as never, 'p1')).toBe('waiting')
    expect(notifyMock).not.toHaveBeenCalled()
  })

  it('sends ONE notice when the last video settles, saying how many are ready to watch', async () => {
    reelsMock.mockResolvedValue([{ status: 'ready' }, { status: 'failed' }])
    const svc = service()
    expect(await notifyWhenVideosSettle(svc as never, 'p1')).toBe('sent')
    expect(await notifyWhenVideosSettle(svc as never, 'p1')).toBe('already_sent')
    expect(notifyMock).toHaveBeenCalledTimes(1)
    expect((notifyMock.mock.calls[0] as unknown[])[1]).toMatchObject({
      type: 'morning_card_ready',
      message: expect.stringMatching(/1 video is ready to watch.*1 could not be made/),
    })
  })

  it('a video skipped because its story was dropped is not reported as one that failed', async () => {
    reelsMock.mockResolvedValue([{ status: 'ready' }, { status: 'skipped', error: 'This story was dropped, so its video is not made.' }])
    await notifyWhenVideosSettle(service() as never, 'p1')
    expect((notifyMock.mock.calls[0] as unknown[])[1]).toMatchObject({ message: expect.not.stringMatching(/could not be made/) })
  })

  it('a paused or cancelled day is not announced', async () => {
    reelsMock.mockResolvedValue([{ status: 'ready' }])
    expect(await notifyWhenVideosSettle(service({ status: 'cancelled' }) as never, 'p1')).toBe('not_proposed')
    expect(notifyMock).not.toHaveBeenCalled()
  })

  it('a notice that fails to write is released, so the next sweep sends it', async () => {
    reelsMock.mockResolvedValue([{ status: 'ready' }])
    const svc = service()
    // `notifyRoutine` never throws: it reports a failed insert as false.
    notifyMock.mockResolvedValueOnce(false)
    await expect(notifyWhenVideosSettle(svc as never, 'p1')).rejects.toThrow('could not be written')
    expect(svc.row.card_notified_at).toBeNull()
    expect(await notifyWhenVideosSettle(svc as never, 'p1')).toBe('sent')
  })

  it('a routine that cannot be read leaves the plan unclaimed, never claimed and silent', async () => {
    reelsMock.mockResolvedValue([{ status: 'ready' }])
    const svc = service({}, { routineMissing: true })
    await expect(notifyWhenVideosSettle(svc as never, 'p1')).rejects.toThrow()
    expect(svc.row.card_notified_at).toBeNull()
  })

  it('ENG-1171: waits while the morning\'s videos are still being watched or chosen', async () => {
    reelsMock.mockResolvedValue([])
    huntMock.mockResolvedValue({ stage: 'watching', outcome: null })
    expect(await notifyWhenVideosSettle(service() as never, 'p1')).toBe('waiting')
    huntMock.mockResolvedValue({ stage: 'choosing', outcome: null })
    expect(await notifyWhenVideosSettle(service() as never, 'p1')).toBe('waiting')
    expect(notifyMock).not.toHaveBeenCalled()
  })

  it('ENG-1171: a hunt that chose nothing says no video fit the brand, not that videos failed', async () => {
    reelsMock.mockResolvedValue([])
    huntMock.mockResolvedValue({ stage: 'done', outcome: { chosen: 0, passed: [], note: 'No video fit the brand today, so there is no video on this card.' } })
    expect(await notifyWhenVideosSettle(service() as never, 'p1')).toBe('sent')
    expect((notifyMock.mock.calls[0] as unknown[])[1]).toMatchObject({ message: 'No video fit the brand today, so there is no video on this card.' })
  })
})
