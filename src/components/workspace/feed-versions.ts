import type { FeedItem } from './ContentFeedItem'

function versionRejectionNote(entry: NonNullable<FeedItem['contentLog']>[number]): string | null {
  const feedback = entry.rejection?.feedback?.trim() ?? ''
  const issue = entry.rejection?.issue?.trim() ?? ''
  if (issue && feedback) return `${issue}: ${feedback}`
  return feedback || issue || null
}

/** One normal feed card per version, newest first. A piece with a single version stays one card. */
export function expandChatVersions(items: FeedItem[]): FeedItem[] {
  return items.flatMap((item) => {
    const versions = [...(item.contentLog ?? [])].sort((a, b) => b.version - a.version)
    if (versions.length < 2) return [item]
    const newest = versions[0].version
    return versions.map((entry) => {
      const slide = entry.imageUrls?.find((url) => url.trim().length > 0) ?? null
      const current = entry.version === newest
      const note = versionRejectionNote(entry) ?? (current ? item.rejectionReason : null)
      const madeAt = entry.generatedAt ?? item.createdAt
      return {
        ...item,
        contentLog: undefined,
        versionChip: entry.version,
        openVariantId: current ? undefined : entry.variantId,
        thumbnailUrl: slide ?? item.thumbnailUrl,
        currentVersion: current,
        rejectionReason: note,
        reviewStatus: note ? 'rejected' : (current ? item.reviewStatus : 'draft'),
        reviewedAt: note ? (current && item.reviewedAt ? item.reviewedAt : madeAt) : null,
        createdAt: madeAt,
      }
    })
  })
}
