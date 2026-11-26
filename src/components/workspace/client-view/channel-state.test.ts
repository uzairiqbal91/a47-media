import { describe, expect, it } from 'vitest'
import { channelReturnMessage, channelState, orderChannels, type SocialConnectionRow } from './channel-state'

const row = (platform: string, over: Partial<SocialConnectionRow> = {}): SocialConnectionRow => ({
  platform,
  connected: true,
  connected_at: '2026-10-01T09:00:00Z',
  platform_username: `${platform}_handle`,
  ...over,
})

describe('channelState', () => {
  it('reads connected, signed out (a remembered handle) and off', () => {
    expect(channelState(row('instagram'))).toBe('connected')
    expect(channelState(row('instagram', { connected: false }))).toBe('needs_reconnect')
    expect(channelState(row('instagram', { connected: false, platform_username: null }))).toBe('off')
    expect(channelState(null)).toBe('off')
  })
})

describe('orderChannels', () => {
  it('lists signed-out channels first, then connected, then the rest to add, in display order', () => {
    const { live, add } = orderChannels([
      row('linkedin'),
      row('instagram'),
      row('facebook', { connected: false }),
      row('youtube', { connected: false, platform_username: null }),
    ])
    expect(live.map((e) => [e.platform.id, e.state])).toEqual([
      ['facebook', 'needs_reconnect'],
      ['instagram', 'connected'],
      ['linkedin', 'connected'],
    ])
    expect(add.map((p) => p.id)).toEqual(['youtube', 'tiktok', 'x'])
  })

  it('ignores platforms clients are not shown (WordPress)', () => {
    const { live, add } = orderChannels([row('wordpress')])
    expect(live).toEqual([])
    expect(add).toHaveLength(6)
  })
})

describe('channelReturnMessage', () => {
  it('says which channel connected', () => {
    expect(channelReturnMessage(new URLSearchParams('instagram=connected'))).toEqual({
      tone: 'success',
      message: 'Instagram is connected.',
    })
  })

  it('turns callback error codes into plain sentences', () => {
    expect(channelReturnMessage(new URLSearchParams('error=connection_cancelled'))?.message).toBe(
      'The sign-in was cancelled. Nothing changed.',
    )
    expect(channelReturnMessage(new URLSearchParams('error=choose_one_destination_linkedin'))?.message).toMatch(
      /^LinkedIn didn.t connect\. Pick one account/,
    )
    expect(channelReturnMessage(new URLSearchParams('error=facebook_choose_one_page'))?.message).toMatch(/Pick one Page/)
    expect(channelReturnMessage(new URLSearchParams('error=callback_failed'))?.tone).toBe('error')
    expect(channelReturnMessage(new URLSearchParams('error=already_on_postforme_linkedin'))?.message).toBe(
      'This LinkedIn account is already linked to another brand, so it wasn’t connected here. Nothing changed on that brand. Connect a different account, or ask A47 for help.',
    )
  })

  it('is null when the URL carries no result', () => {
    expect(channelReturnMessage(new URLSearchParams(''))).toBeNull()
    expect(channelReturnMessage(new URLSearchParams('instagram=pending'))).toBeNull()
  })
})
