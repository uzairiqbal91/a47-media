/** ENG-2488 — the editor rewrite's per-person cap: keyed per user, both windows, plain-English 429s. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hits: Array<{ key: string; windows: unknown }> = []
let answer: unknown = { allowed: true }
vi.mock('@/lib/api/db-rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/db-rate-limit')>()
  return {
    ...actual,
    checkDbRateLimit: async (key: string, windows: unknown) => {
      hits.push({ key, windows })
      return answer
    },
  }
})

import { enforceRewriteRateLimit, REWRITE_PER_DAY, REWRITE_PER_MINUTE } from '../enhance-rate-limit'

beforeEach(() => {
  hits.length = 0
  answer = { allowed: true }
})

describe('enforceRewriteRateLimit (ENG-2488)', () => {
  it('allows within the cap, keyed per user, with a minute and a day window', async () => {
    expect(await enforceRewriteRateLimit('user-1')).toBeNull()
    expect(hits).toEqual([{
      key: 'ai-rewrite:user-1',
      windows: [{ windowSeconds: 60, max: REWRITE_PER_MINUTE }, { windowSeconds: 86_400, max: REWRITE_PER_DAY }],
    }])
  })

  it('a full minute window answers 429 with the wait in seconds and a Retry-After header', async () => {
    answer = { allowed: false, retryAfterSec: 12, window: { windowSeconds: 60, max: REWRITE_PER_MINUTE } }
    const res = await enforceRewriteRateLimit('user-1')
    expect(res?.status).toBe(429)
    expect(res?.headers.get('Retry-After')).toBe('12')
    expect((await res!.json()).error).toBe("You're rewriting very quickly. Please wait 12 seconds and try again.")
  })

  it('a full day window says when the person can rewrite again', async () => {
    answer = { allowed: false, retryAfterSec: 7_200, window: { windowSeconds: 86_400, max: REWRITE_PER_DAY } }
    const res = await enforceRewriteRateLimit('user-1')
    expect((await res!.json()).error).toBe(`You've reached the limit of ${REWRITE_PER_DAY} AI rewrites in 24 hours. You can rewrite again in about 2 hour(s).`)
  })
})
