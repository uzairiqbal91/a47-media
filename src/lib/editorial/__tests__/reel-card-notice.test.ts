/** ENG-1032 — the "card ready" notice waits for the day's videos, and is sent once. */
import { describe, expect, it, vi } from 'vitest'

const notifyMock = vi.fn(async () => undefined)
vi.mock('../notify', () => ({ notifyRoutine: (...a: unknown[]) => notifyMock(...(a as [])) }))
const reelsMock = vi.fn()
vi.mock('@/lib/clip-reel/reel-store', () => ({ listReelsForPlan: (...a: unknown[]) => reelsMock(...(a as [])) }))

import { notifyWhenVideosSettle } from '../reel-card-notice'

function service() {
  let notified = false
  return {
    from(table: string) {
      const chain: Record<string, unknown> = {
        update: () => chain, eq: () => chain, is: () => chain, select: () => chain,
        maybeSingle: async () => {
          if (table === 'daily_plans') {
            if (notified) return { data: null, error: null }
            notified = true
            return { data: { id: 'p1', routine_id: 'r1', client_workspace_id: 'ws' }, error: null }
          }
          return { data: { owner_user_id: 'owner' }, error: null }
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ count: 3, error: null }),
      }
      return chain
    },
  } as never
}

describe('notifyWhenVideosSettle', () => {
  it('waits while any video is still being made', async () => {
    reelsMock.mockResolvedValue([{ status: 'ready' }, { status: 'making' }])
    expect(await notifyWhenVideosSettle(service(), 'p1')).toBe('waiting')
    expect(notifyMock).not.toHaveBeenCalled()
  })

  it('sends ONE notice when the last video settles, saying how many are ready to watch', async () => {
    notifyMock.mockClear()
    reelsMock.mockResolvedValue([{ status: 'ready' }, { status: 'failed' }])
    const svc = service()
    expect(await notifyWhenVideosSettle(svc, 'p1')).toBe('sent')
    expect(await notifyWhenVideosSettle(svc, 'p1')).toBe('already_sent')
    expect(notifyMock).toHaveBeenCalledTimes(1)
    expect((notifyMock.mock.calls[0] as unknown[])[1]).toMatchObject({
      type: 'morning_card_ready',
      message: expect.stringMatching(/1 video is ready to watch.*1 could not be made/),
    })
  })
})
