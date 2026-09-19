import { describe, expect, it } from 'vitest'
import { resolveHasConnectedDestination } from './ContentFeed'

describe('resolveHasConnectedDestination (ENG-496)', () => {
  it('is true when WordPress is connected', () => {
    expect(
      resolveHasConnectedDestination({
        wordpressOk: true,
        wordpressConnection: { siteUrl: 'https://example.com' },
        socialOk: true,
        socialConnections: [],
      }),
    ).toBe(true)
  })

  it('is true when any social is connected', () => {
    expect(
      resolveHasConnectedDestination({
        wordpressOk: true,
        wordpressConnection: null,
        socialOk: true,
        socialConnections: [
          { connected: false },
          { connected: true },
        ],
      }),
    ).toBe(true)
  })

  it('is false only when both reads succeed and nothing is connected', () => {
    expect(
      resolveHasConnectedDestination({
        wordpressOk: true,
        wordpressConnection: null,
        socialOk: true,
        socialConnections: [{ connected: false }],
      }),
    ).toBe(false)
  })

  it('stays unknown when a connector read fails', () => {
    expect(
      resolveHasConnectedDestination({
        wordpressOk: false,
        wordpressConnection: null,
        socialOk: true,
        socialConnections: [],
      }),
    ).toBeNull()
    expect(
      resolveHasConnectedDestination({
        wordpressOk: true,
        wordpressConnection: null,
        socialOk: false,
        socialConnections: [],
      }),
    ).toBeNull()
  })

  it('is still true if WordPress is connected and social failed to load', () => {
    expect(
      resolveHasConnectedDestination({
        wordpressOk: true,
        wordpressConnection: { siteUrl: 'https://example.com' },
        socialOk: false,
        socialConnections: [],
      }),
    ).toBe(true)
  })
})
