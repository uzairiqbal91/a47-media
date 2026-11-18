/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import { brandAdPosterBlock } from '@/lib/social/brand-ad-poster'

const base = {
  via: 'owner' as const,
  isPersonal: false,
  origin: 'chat' as string | null,
  creatorIsStaff: false,
  staffLookupFailed: false,
  allowStaffCreated: false,
}

describe('brand ad poster', () => {
  it('keeps the customer refusals in the old order', () => {
    expect(brandAdPosterBlock({ ...base, via: 'member' })).toEqual({
      status: 403,
      error: 'Only the brand owner can post its ads.',
    })
    expect(brandAdPosterBlock({ ...base, isPersonal: true })).toEqual({
      status: 403,
      error: 'Only the brand owner can post its ads.',
    })
    expect(brandAdPosterBlock({ ...base, origin: 'mission_control' })).toEqual({
      status: 403,
      error: 'Only the brand owner can post its ads.',
    })
    expect(brandAdPosterBlock({ ...base, origin: 'mission_control', staffLookupFailed: true })).toEqual({
      status: 403,
      error: 'Only the brand owner can post its ads.',
    })
    expect(brandAdPosterBlock({ ...base, staffLookupFailed: true })).toEqual({
      status: 503,
      error: 'Could not check this brand. Try again.',
    })
    expect(brandAdPosterBlock({ ...base, creatorIsStaff: true })).toEqual({
      status: 403,
      error: 'Ads for this workspace are posted from Mission Control.',
    })
    expect(brandAdPosterBlock(base)).toBeNull()
  })

  it('lets staff MCP post a staff-made workspace and still refuses a personal one', () => {
    expect(brandAdPosterBlock({
      ...base,
      origin: 'mission_control',
      creatorIsStaff: true,
      allowStaffCreated: true,
    })).toBeNull()
    expect(brandAdPosterBlock({
      ...base,
      origin: 'chat',
      creatorIsStaff: true,
      allowStaffCreated: true,
    })).toBeNull()
    expect(brandAdPosterBlock({
      ...base,
      isPersonal: true,
      allowStaffCreated: true,
    })).toEqual({ status: 403, error: 'Only the brand owner can post its ads.' })
    expect(brandAdPosterBlock({
      ...base,
      origin: 'mission_control',
      creatorIsStaff: false,
      allowStaffCreated: true,
    })).toEqual({ status: 403, error: 'Only the brand owner can post its ads.' })
    expect(brandAdPosterBlock({
      ...base,
      staffLookupFailed: true,
      allowStaffCreated: true,
    })).toEqual({ status: 503, error: 'Could not check this brand. Try again.' })
  })
})