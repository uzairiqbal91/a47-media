import { describe, expect, it } from 'vitest'

import {
  canonicalizePublishAction,
  hashPublishAction,
  type PublishActionV1,
} from '../publish-content-output'

const BASE_ACTION: PublishActionV1 = {
  version: 1,
  contentOutputId: 'content-1',
  contentVersion: 'v1',
  caption: 'Launch copy',
  orderedMediaIds: ['media-a', 'media-b'],
  destinations: [
    { platform: 'x', accountId: 'acct-x' },
    { platform: 'linkedin', accountId: 'acct-li' },
  ],
  maxCredits: 0,
}

describe('publish content output action hashing', () => {
  it('sorts destinations but preserves media order in the canonical approval action', () => {
    const canonical = canonicalizePublishAction(BASE_ACTION)
    expect(canonical.destinations).toEqual([
      { platform: 'linkedin', accountId: 'acct-li' },
      { platform: 'x', accountId: 'acct-x' },
    ])
    expect(canonical.orderedMediaIds).toEqual(['media-a', 'media-b'])
  })

  it('produces the same hash for semantically identical destination order', () => {
    const reversed: PublishActionV1 = {
      ...BASE_ACTION,
      destinations: Array.from(BASE_ACTION.destinations).reverse(),
    }
    expect(hashPublishAction(BASE_ACTION)).toBe(hashPublishAction(reversed))
  })

  it('invalidates approval when caption, content version, media order, account, or cost changes', () => {
    const base = hashPublishAction(BASE_ACTION)
    const changed: PublishActionV1[] = [
      { ...BASE_ACTION, caption: 'Different copy' },
      { ...BASE_ACTION, contentVersion: 'v2' },
      { ...BASE_ACTION, orderedMediaIds: ['media-b', 'media-a'] },
      { ...BASE_ACTION, destinations: [{ platform: 'x', accountId: 'other' }] },
      { ...BASE_ACTION, maxCredits: 1 },
    ]

    for (const action of changed) {
      expect(hashPublishAction(action)).not.toBe(base)
    }
  })
})
