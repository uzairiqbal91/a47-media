import { createHash } from 'node:crypto'

export interface PublishActionV1 {
  version: 1
  contentOutputId: string
  contentVersion: string
  caption: string
  orderedMediaIds: readonly string[]
  destinations: readonly { platform: string; accountId: string }[]
  maxCredits: number
}

export function canonicalizePublishAction(action: PublishActionV1): PublishActionV1 {
  return {
    version: 1,
    contentOutputId: action.contentOutputId,
    contentVersion: action.contentVersion,
    caption: action.caption,
    orderedMediaIds: Array.from(action.orderedMediaIds),
    destinations: Array.from(action.destinations)
      .map((destination) => ({
        platform: destination.platform,
        accountId: destination.accountId,
      }))
      .sort((a, b) => {
        const platform = a.platform.localeCompare(b.platform)
        return platform !== 0 ? platform : a.accountId.localeCompare(b.accountId)
      }),
    maxCredits: action.maxCredits,
  }
}

export function serializePublishAction(action: PublishActionV1): string {
  return JSON.stringify(canonicalizePublishAction(action))
}

export function hashPublishAction(action: PublishActionV1): string {
  return createHash('sha256')
    .update(serializePublishAction(action))
    .digest('hex')
}
