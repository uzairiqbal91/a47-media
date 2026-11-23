import { describe, expect, it, vi } from 'vitest'
import { WALL_OFFER_HOURS, wallOfferEndsAt, wallOfferFirstMonthCents, wallOfferTimeLeft } from '@/lib/billing/plans'
import { loadWallOffer } from '@/lib/billing/wall-offer'
import { buildWeeklyLimitEmail } from '@/lib/usage/limit-email'

const NOW = Date.parse('2026-11-22T10:00:00.000Z')

/** A service client stand-in over three rows; `wall_offers` keeps the first upsert. */
function service(rows: { allowance?: unknown; billing?: unknown; offer?: unknown }) {
  let offer = rows.offer ?? null
  const upsert = vi.fn(async (value: { started_at: string }) => { offer ??= { started_at: value.started_at }; return { error: null } })
  const from = (table: string) => {
    const builder = {
      select: () => builder,
      eq: () => builder,
      upsert,
      maybeSingle: async () => ({
        data: table === 'usage_allowances' ? rows.allowance ?? null : table === 'billing_subscriptions' ? rows.billing ?? null : offer,
        error: null,
      }),
    }
    return builder
  }
  return { client: { from } as never, upsert }
}

describe('ENG-2255 wall offer', () => {
  it('is Editor at half price for the first month', () => {
    expect(wallOfferFirstMonthCents()).toBe(2450)
  })

  it('runs 48 hours from when it opened', () => {
    expect(WALL_OFFER_HOURS).toBe(48)
    expect(wallOfferEndsAt('2026-11-22T10:00:00.000Z')?.toISOString()).toBe('2026-11-24T10:00:00.000Z')
    expect(wallOfferEndsAt(null)).toBeNull()
    expect(wallOfferTimeLeft('2026-11-22T10:30:00.000Z', NOW)).toBe('1 hour')
    expect(wallOfferTimeLeft('2026-11-23T10:00:00.000Z', NOW)).toBe('24 hours')
  })

  it('opens once, the first time a free user reaches the wall', async () => {
    const { client, upsert } = service({ allowance: { plan: 'free', limit_reached_at: '2026-11-22T09:00:00Z' } })
    expect(await loadWallOffer(client, 'u1', { open: true, nowMs: NOW })).toEqual({ endsAt: '2026-11-24T10:00:00.000Z' })
    expect(upsert).toHaveBeenCalledTimes(1)
  })

  it('does not open from a read that may not open it, nor before the wall', async () => {
    expect(await loadWallOffer(service({ allowance: { plan: 'free', limit_reached_at: '2026-11-22T09:00:00Z' } }).client, 'u1', { nowMs: NOW })).toBeNull()
    expect(await loadWallOffer(service({ allowance: { plan: 'free', limit_reached_at: null } }).client, 'u1', { open: true, nowMs: NOW })).toBeNull()
  })

  it('never opens a second window for the same person', async () => {
    const { client, upsert } = service({
      allowance: { plan: 'free', limit_reached_at: '2026-11-22T09:00:00Z' },
      offer: { started_at: '2026-11-10T09:00:00Z' },
    })
    expect(await loadWallOffer(client, 'u1', { open: true, nowMs: NOW })).toBeNull()
    expect(upsert).not.toHaveBeenCalled()
  })

  it('is not for paid plans or people who paid before', async () => {
    expect(await loadWallOffer(service({ allowance: { plan: 'editor', limit_reached_at: '2026-11-22T09:00:00Z' } }).client, 'u1', { open: true, nowMs: NOW })).toBeNull()
    expect(await loadWallOffer(service({
      allowance: { plan: 'free', limit_reached_at: '2026-11-22T09:00:00Z' },
      billing: { started_at: '2026-10-01T00:00:00Z', plan_state: 'ended' },
    }).client, 'u1', { open: true, nowMs: NOW })).toBeNull()
  })

  it('adds the offer with the real time left to the weekly-limit email, and only then', () => {
    const withOffer = buildWeeklyLimitEmail({ resetsAt: '2026-11-25T10:00:00Z', extraCents: 0, wallOffer: { endsAt: '2026-11-23T04:00:00Z' } }, NOW).text
    expect(withOffer).toContain('For the next 18 hours, your first month of Editor is half price: $24.50, then $49.00 a month.')
    expect(withOffer).toContain('/dashboard/settings?tab=billing&plan=editor')
    const without = buildWeeklyLimitEmail({ resetsAt: '2026-11-25T10:00:00Z', extraCents: 0 }).text
    expect(without).not.toContain('half price')
    for (const text of [withOffer, without]) expect(text).not.toMatch(/\n\n\n/)
  })
})
