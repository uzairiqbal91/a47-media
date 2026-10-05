import { describe, it, expect, vi } from 'vitest'

import { parseSuggestions, suggestWatchAccounts } from '../watch-list-suggestions'

describe('ENG-1025 — AI watch-list suggestions', () => {
  it('keeps only well-formed, new handles on the two platforms we read', () => {
    const raw = JSON.stringify({
      accounts: [
        { platform: 'instagram', handle: '@TechCabal', name: 'TechCabal', why: 'African tech news' },
        { platform: 'instagram', handle: 'techcabal', name: 'dup' },
        { platform: 'tiktok', handle: 'bad handle!', name: 'x' },
        { platform: 'youtube', handle: 'somechannel', name: 'x' },
        { platform: 'instagram', handle: 'khaleejtimes', name: 'already watched' },
      ],
    })
    const out = parseSuggestions(raw, [{ platform: 'instagram', handle: '@khaleejtimes' }])
    expect(out.map((s) => `${s.platform}:${s.handle}`)).toEqual(['instagram:@techcabal'])
  })

  it('⚠ asks for accounts ON THE BEAT, and sends the beat it was given', async () => {
    const call = vi.fn(async () => '{"accounts": []}')
    await suggestWatchAccounts(
      { beat: 'Infrastructure gaps, digital economy · Readers: emerging-market operators', audience: 'Operators', region: 'GLOBAL', existing: [], want: 15 },
      { call: call as never },
    )
    const [system, user] = call.mock.calls[0] as unknown as [string, string]
    expect(system).toMatch(/EVERY account must be ON THE BEAT/)
    expect(user).toContain('Infrastructure gaps, digital economy')
  })

  it('asks for nothing when the list is already full', async () => {
    const call = vi.fn()
    expect(await suggestWatchAccounts({ beat: 'x', audience: 'y', region: 'UAE', existing: [], want: 0 }, { call: call as never })).toEqual([])
    expect(call).not.toHaveBeenCalled()
  })
})
