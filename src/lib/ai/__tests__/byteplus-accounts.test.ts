import { afterEach, describe, expect, it } from 'vitest'
import {
  accountConcurrencyLimit,
  accountForSeedanceJob,
  accountStopUntil,
  keyForAccount,
  pickFillFirstAccount,
  portraitAccountCandidates,
  portraitCredentialsForAccount,
} from '@/lib/ai/byteplus-accounts'

const beforeStopEnds = new Date('2026-10-22T12:00:00.000Z')
// Midnight 23 Oct 2026 in Malaysia (UTC+8) is 16:00 UTC on 22 Oct.
const lastMinuteAt20 = new Date('2026-10-22T15:59:59.999Z')
const stopEnded = new Date('2026-10-22T16:00:00.000Z')

afterEach(() => {
  delete process.env.BYTEPLUS_ACCOUNT_AKS
  delete process.env.BYTEPLUS_ACCOUNT_SKS
  delete process.env.BYTEPLUS_AK
  delete process.env.BYTEPLUS_SK
})

describe('account stops', () => {
  it('stops position 0 at 20 and position 1 at 10 before 23 Oct 2026', () => {
    expect(accountConcurrencyLimit(0, beforeStopEnds)).toBe(20)
    expect(accountConcurrencyLimit(1, beforeStopEnds)).toBe(10)
  })

  it('fills position 0 first, even when position 1 is emptier or tied', () => {
    for (const running of [0, 5, 19]) {
      const counts = new Map([[0, running], [1, 0]])
      expect(accountForSeedanceJob({ counts, hasPortrait: false, now: beforeStopEnds })).toBe(0)
    }
  })

  it('overflows to position 1 only when position 0 is full, and queues when both are full', () => {
    const counts = new Map([[0, 20], [1, 0]])
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: beforeStopEnds })).toBe(1)

    counts.set(1, 10)
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: beforeStopEnds })).toBeNull()

    counts.set(0, 19)
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: beforeStopEnds })).toBe(0)
  })

  it('fills position 0 to its stop before spilling a batch onto position 1', () => {
    const counts = new Map([[0, 18], [1, 0]])
    const picks: (number | null)[] = []
    for (let i = 0; i < 4; i += 1) {
      const pick = pickFillFirstAccount(counts, { now: beforeStopEnds })
      picks.push(pick)
      if (pick !== null) counts.set(pick, (counts.get(pick) ?? 0) + 1)
    }
    expect(picks).toEqual([0, 0, 1, 1])
  })

  it('tells the capacity page that Account 1 changes on 23 Oct and Account 2 has no end date', () => {
    expect(accountStopUntil(0)).toBe('2026-10-23')
    expect(accountStopUntil(1)).toBeNull()
    expect(accountStopUntil(2)).toBeNull()
  })

  it('drops position 0 from 20 to 10 at midnight 23 Oct 2026, Malaysia time', () => {
    expect(accountConcurrencyLimit(0, lastMinuteAt20)).toBe(20)
    expect(accountConcurrencyLimit(0, stopEnded)).toBe(10)
    expect(accountConcurrencyLimit(1, stopEnded)).toBe(10)

    const counts = new Map([[0, 9], [1, 0]])
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: stopEnded })).toBe(0)
    counts.set(0, 10)
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: stopEnded })).toBe(1)
  })

  it('creates a new portrait on position 1 when position 0 is full', () => {
    const counts = new Map([[0, 20], [1, 0]])
    expect(accountForSeedanceJob({
      counts,
      hasPortrait: true,
      portraitCandidates: [0, 1],
      now: beforeStopEnds,
    })).toBe(1)
    counts.set(0, 3)
    expect(accountForSeedanceJob({
      counts,
      hasPortrait: true,
      portraitCandidates: [0, 1],
      now: beforeStopEnds,
    })).toBe(0)
  })

  it('keeps a pinned 1080p on its account even when position 0 has room', () => {
    const counts = new Map([[0, 0], [1, 3]])
    expect(accountForSeedanceJob({
      counts,
      hasPortrait: false,
      pinnedAccount: 1,
      now: beforeStopEnds,
    })).toBe(1)
    expect(pickFillFirstAccount(counts, { only: [1], now: beforeStopEnds })).toBe(1)
  })

  it('keeps a portrait that already exists on position 1 there, even when position 0 has room', () => {
    const counts = new Map([[0, 0], [1, 4]])
    expect(accountForSeedanceJob({
      counts,
      hasPortrait: true,
      existingPortraitAccount: 1,
      portraitCandidates: [0, 1],
      now: beforeStopEnds,
    })).toBe(1)
  })

  it('keeps a portrait that already exists on position 0 off position 1', () => {
    const keys = ['video-key-0', 'video-key-1']
    const counts = new Map([[0, 19], [1, 0]])
    const account = accountForSeedanceJob({
      counts,
      hasPortrait: true,
      existingPortraitAccount: 0,
      now: beforeStopEnds,
    })
    expect(account).toBe(0)
    expect(keyForAccount(keys, account)).toBe('video-key-0')
    expect(keyForAccount(keys, 1)).toBe('video-key-1')
  })
})

describe('portrait credentials', () => {
  it('keeps face videos on position 0 when the portrait lists are missing', () => {
    process.env.BYTEPLUS_AK = 'original-ak'
    process.env.BYTEPLUS_SK = 'original-sk'
    expect(portraitAccountCandidates(2)).toEqual([0])
    expect(portraitCredentialsForAccount(0)).toEqual({ accessKey: 'original-ak', secretKey: 'original-sk' })
    expect(portraitCredentialsForAccount(1)).toBeNull()
  })

  it('uses the second access key and secret for position 1', () => {
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    expect(portraitAccountCandidates(2)).toEqual([0, 1])
    expect(portraitCredentialsForAccount(1)).toEqual({ accessKey: 'ak-1', secretKey: 'sk-1' })
    expect(portraitCredentialsForAccount(0)).toEqual({ accessKey: 'ak-0', secretKey: 'sk-0' })
  })
})
