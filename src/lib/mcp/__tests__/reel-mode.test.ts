import { describe, expect, it, vi } from 'vitest'

import { REEL_MODE_STAFF_ONLY, reelModeRefusal } from '@/lib/mcp/reel-mode'

describe('reelModeRefusal (ENG-2037)', () => {
  it('lets staff use Reel mode and refuses a customer', async () => {
    expect(await reelModeRefusal('p', 'reel', async () => ({ role: 'staff' }))).toBeNull()
    expect(await reelModeRefusal('p', 'reel', async () => ({ role: 'b2c' }))).toBe(REEL_MODE_STAFF_ONLY)
  })

  it('never looks the caller up for an ad, so ad mode is unchanged for everyone', async () => {
    const lookup = vi.fn(async () => ({ role: 'b2c' as const }))
    expect(await reelModeRefusal('p', undefined, lookup)).toBeNull()
    expect(await reelModeRefusal('p', 'ad', lookup)).toBeNull()
    expect(lookup).not.toHaveBeenCalled()
  })
})
