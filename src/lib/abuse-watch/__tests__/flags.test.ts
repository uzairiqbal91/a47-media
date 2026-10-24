import { describe, expect, it } from 'vitest'
import {
  abuseFlags,
  abuseWatchWindowDays,
  rateBuckets,
  sortForReview,
  type AbuseWatchAccount,
} from '@/lib/abuse-watch/flags'
import { canOpenAbuseWatch } from '@/lib/abuse-watch/reviewers'
import { abuseWatchMediaObject } from '@/lib/abuse-watch/load'

const NOW = Date.parse('2026-10-16T12:00:00Z')

function account(overrides: Partial<AbuseWatchAccount> = {}): AbuseWatchAccount {
  return {
    publisher_id: 'p-1',
    email: 'someone@gmail.com',
    display_name: null,
    account_created_at: '2026-09-01T00:00:00Z',
    sign_in_provider: 'google',
    email_confirmed: true,
    domain_allowlisted: true,
    free_plan_eligible: true,
    banned: false,
    plan: 'free',
    videos: 1,
    images: 0,
    failed: 0,
    blocked: 0,
    first_generation_ever_at: '2026-09-03T00:00:00Z',
    last_generation_at: '2026-10-16T10:00:00Z',
    max_per_hour: 1,
    tag_status: null,
    tag_note: null,
    tagged_at: null,
    tagged_by_name: null,
    ...overrides,
  }
}

/** The ENG-1362 farm shape: a fresh burner domain, a video minutes after signup, bursts, blocked prompts. */
const farm = account({
  publisher_id: 'farm-1',
  email: 'x81@mail-burner.xyz',
  account_created_at: '2026-10-15T09:00:00Z',
  sign_in_provider: 'email',
  domain_allowlisted: false,
  free_plan_eligible: false,
  first_generation_ever_at: '2026-10-15T09:04:00Z',
  last_generation_at: '2026-10-15T09:50:00Z',
  videos: 9,
  max_per_hour: 9,
  blocked: 3,
})

describe('abuseFlags (ENG-1412)', () => {
  it('flags every farm signal on a farm-shaped account', () => {
    expect(abuseFlags(farm, NOW)).toEqual(['new_unknown_domain', 'fast_first_generation', 'bursty', 'blocked_prompts'])
  })

  it('leaves an ordinary older Google account unflagged', () => {
    expect(abuseFlags(account(), NOW)).toEqual([])
  })

  it('does not call a new account on a known domain or Google sign-in "unknown domain"', () => {
    const fresh = { account_created_at: '2026-10-15T00:00:00Z', first_generation_ever_at: '2026-10-15T03:00:00Z' }
    expect(abuseFlags(account({ ...fresh, sign_in_provider: 'email', domain_allowlisted: true }), NOW)).toEqual([])
    expect(abuseFlags(account({ ...fresh, sign_in_provider: 'google', domain_allowlisted: false }), NOW)).toEqual([])
  })

  it('stops calling an unknown domain "new" after 7 days', () => {
    const old = account({ sign_in_provider: 'email', domain_allowlisted: false, account_created_at: '2026-10-09T11:00:00Z' })
    expect(abuseFlags(old, NOW)).not.toContain('new_unknown_domain')
  })

  it('uses the thresholds at their edges: 10 minutes to first generation, 6 in an hour', () => {
    const edge = account({ account_created_at: '2026-09-01T00:00:00Z', first_generation_ever_at: '2026-09-01T00:10:00Z', max_per_hour: 6 })
    expect(abuseFlags(edge, NOW)).toEqual(['fast_first_generation', 'bursty'])
    const under = account({ first_generation_ever_at: '2026-09-01T00:10:01Z', account_created_at: '2026-09-01T00:00:00Z', max_per_hour: 5 })
    expect(abuseFlags(under, NOW)).toEqual([])
  })
})

describe('sortForReview', () => {
  it('puts the farm accounts on top of a replayed 14–16 Oct window, suspected tags first', () => {
    const quiet = account({ publisher_id: 'quiet', last_generation_at: '2026-10-16T11:59:00Z' })
    const tagged = account({ publisher_id: 'tagged', tag_status: 'suspected' })
    const farm2 = { ...farm, publisher_id: 'farm-2', blocked: 0 }
    const order = sortForReview([quiet, farm2, tagged, farm], NOW).map((a) => a.publisher_id)
    expect(order).toEqual(['tagged', 'farm-1', 'farm-2', 'quiet'])
  })

  it('does not treat a cleared tag as a reason to rank higher', () => {
    const cleared = account({ publisher_id: 'cleared', tag_status: 'cleared' })
    expect(sortForReview([cleared, farm], NOW)[0].publisher_id).toBe('farm-1')
  })
})

describe('abuseWatchWindowDays', () => {
  it('accepts 1, 7 and 30 and falls back to 24h for anything else', () => {
    expect(abuseWatchWindowDays('7')).toBe(7)
    expect(abuseWatchWindowDays(['30', '1'])).toBe(30)
    expect(abuseWatchWindowDays('365')).toBe(1)
    expect(abuseWatchWindowDays(undefined)).toBe(1)
  })
})

describe('rateBuckets', () => {
  const hourly = [
    { start: '2026-10-15T09:00:00.000Z', generations: 4, from_new_accounts: 3 },
    { start: '2026-10-15T10:00:00.000Z', generations: 2, from_new_accounts: 0 },
    { start: '2026-10-16T01:00:00.000Z', generations: 1, from_new_accounts: 1 },
  ]

  it('keeps hours for the 24h window', () => {
    expect(rateBuckets(hourly, 1)).toBe(hourly)
  })

  it('sums whole UTC days for longer windows', () => {
    expect(rateBuckets(hourly, 7)).toEqual([
      { start: '2026-10-15T00:00:00.000Z', generations: 6, from_new_accounts: 3 },
      { start: '2026-10-16T00:00:00.000Z', generations: 1, from_new_accounts: 1 },
    ])
  })
})

describe('canOpenAbuseWatch', () => {
  const confirmed = '2026-01-01T00:00:00Z'

  it('admits only the six named, confirmed accounts', () => {
    for (const email of ['ken@a47.ae', 'haris@a47.ae', 'andre@a47.ae', 'andreteow01@gmail.com', 'shiwei@a47.ae', 'uzair@a47.ae']) {
      expect(canOpenAbuseWatch({ email, email_confirmed_at: confirmed })).toBe(true)
    }
    expect(canOpenAbuseWatch({ email: ' Ken@A47.ae ', email_confirmed_at: confirmed })).toBe(true)
  })

  it('refuses other staff, customers, unconfirmed copies and signed-out visitors', () => {
    expect(canOpenAbuseWatch({ email: 'a.zorays@a47.ae', email_confirmed_at: confirmed })).toBe(false)
    expect(canOpenAbuseWatch({ email: 'someone@gmail.com', email_confirmed_at: confirmed })).toBe(false)
    expect(canOpenAbuseWatch({ email: 'ken@a47.ae', email_confirmed_at: null })).toBe(false)
    expect(canOpenAbuseWatch(null)).toBe(false)
  })
})

describe('abuseWatchMediaObject', () => {
  const base = 'https://tizwxetsanhgrwuzldim.supabase.co/storage/v1/object/public'

  it('signs videos from our ai_videos bucket only', () => {
    expect(abuseWatchMediaObject('video', { video_url: `${base}/ai_videos/u1/v1.mp4` })).toEqual({ bucket: 'ai_videos', path: 'u1/v1.mp4' })
    expect(abuseWatchMediaObject('video', { video_url: 'https://fal.media/files/v1.mp4' })).toBeNull()
    expect(abuseWatchMediaObject('video', { video_url: null })).toBeNull()
  })

  it('prefers the image storage path, then the public image URL', () => {
    expect(abuseWatchMediaObject('image', { storage_path: 'u1/i1.png', image_url: `${base}/ai-generated-images/u1/old.png` }))
      .toEqual({ bucket: 'ai-generated-images', path: 'u1/i1.png' })
    expect(abuseWatchMediaObject('image', { image_url: `${base}/ai-generated-images/u1/i1.png` }))
      .toEqual({ bucket: 'ai-generated-images', path: 'u1/i1.png' })
    expect(abuseWatchMediaObject('image', { image_url: 'https://example.com/i1.png' })).toBeNull()
  })
})
