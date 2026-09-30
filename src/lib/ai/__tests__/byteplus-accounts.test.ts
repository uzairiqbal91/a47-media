import { afterEach, describe, expect, it } from 'vitest'
import {
  accountConcurrencyLimit,
  accountForSeedanceJob,
  keyForAccount,
  portraitAccountCandidates,
  portraitCredentialsForAccount,
} from '@/lib/ai/byteplus-accounts'

const beforeStopEnds = new Date('2026-10-22T12:00:00.000Z')
const stopEnded = new Date('2026-10-23T00:00:00.000Z')

afterEach(() => {
  delete process.env.BYTEPLUS_ACCOUNT_AKS
  delete process.env.BYTEPLUS_ACCOUNT_SKS
  delete process.env.BYTEPLUS_AK
  delete process.env.BYTEPLUS_SK
})

describe('account stops', () => {
  it('stops position 0 at 20 and position 1 at 10, and sends the video to the emptier account', () => {
    const counts = new Map([[0, 3], [1, 1]])
    expect(accountConcurrencyLimit(0, beforeStopEnds)).toBe(20)
    expect(accountConcurrencyLimit(1, beforeStopEnds)).toBe(10)
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: beforeStopEnds })).toBe(1)

    counts.set(1, 10)
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: beforeStopEnds })).toBe(0)

    counts.set(0, 20)
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: beforeStopEnds })).toBeNull()
  })

  it('does not keep the original account at 20 after 23 Oct 2026', () => {
    const counts = new Map([[0, 0], [1, 0]])
    expect(accountConcurrencyLimit(0, stopEnded)).toBeNull()
    expect(accountForSeedanceJob({ counts, hasPortrait: false, now: stopEnded })).toBe(1)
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
