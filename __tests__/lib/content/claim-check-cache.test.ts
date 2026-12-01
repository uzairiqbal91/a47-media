/**
 * ENG-2490 — one publish request judges a piece once, whatever the number of platforms.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const judge = vi.hoisted(() => vi.fn())
vi.mock('@/lib/content/claim-check', async (io) => ({
  ...(await io<typeof import('@/lib/content/claim-check')>()),
  checkClaims: judge,
}))

import { checkClaimsOnce, createClaimCheckCache } from '@/lib/content/claim-check-cache'

const args = { body: 'The council voted 7-2.', sources: [{ url: 'https://example.org', excerpt: 'voted 7-2' }], contentClass: 'factual' as const, outputId: 'co-1', brandClaims: [] }

beforeEach(() => {
  judge.mockReset()
  judge.mockResolvedValue({ ok: true })
})

describe('checkClaimsOnce', () => {
  it('judges the same piece once per request, for any number of platforms', async () => {
    const cache = createClaimCheckCache()
    const verdicts = await Promise.all([1, 2, 3].map(() => checkClaimsOnce(cache, { ...args, sources: structuredClone(args.sources) })))
    expect(judge).toHaveBeenCalledTimes(1)
    expect(verdicts).toEqual([{ ok: true }, { ok: true }, { ok: true }])
  })

  it('reuses an adverse verdict too, so one refusal is one verdict', async () => {
    judge.mockResolvedValue({ ok: false, reason: 'wrong outlet', overridable: true })
    const cache = createClaimCheckCache()
    expect(await checkClaimsOnce(cache, args)).toMatchObject({ ok: false })
    expect(await checkClaimsOnce(cache, args)).toMatchObject({ ok: false })
    expect(judge).toHaveBeenCalledTimes(1)
  })

  it('judges again when anything the judge reads differs: body, sources, class or brand claims', async () => {
    const cache = createClaimCheckCache()
    await checkClaimsOnce(cache, args)
    await checkClaimsOnce(cache, { ...args, body: 'The council voted 8-1.' })
    await checkClaimsOnce(cache, { ...args, sources: [] })
    await checkClaimsOnce(cache, { ...args, contentClass: 'own_copy' as never })
    await checkClaimsOnce(cache, { ...args, brandClaims: ['Since 1890'] })
    expect(judge).toHaveBeenCalledTimes(5)
  })

  it('never shares verdicts between requests, and without a cache every call is judged', async () => {
    await checkClaimsOnce(createClaimCheckCache(), args)
    await checkClaimsOnce(createClaimCheckCache(), args)
    await checkClaimsOnce(undefined, args)
    await checkClaimsOnce(undefined, args)
    expect(judge).toHaveBeenCalledTimes(4)
  })

  it('a call that throws is not kept: the next caller asks again', async () => {
    judge.mockRejectedValueOnce(new Error('judge timed out'))
    const cache = createClaimCheckCache()
    await expect(checkClaimsOnce(cache, args)).rejects.toThrow('judge timed out')
    expect(await checkClaimsOnce(cache, args)).toEqual({ ok: true })
    expect(judge).toHaveBeenCalledTimes(2)
  })
})
