/**
 * LinkedIn Posts API limits.
 * ShareCommentary (post text) must not exceed 3000 characters or API returns 400.
 * @see https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
 */

export const LINKEDIN_COMMENTARY_MAX_LENGTH = 3000

export function truncateCommentaryForLinkedIn(text: string): string {
  const t = text.trim()
  if (t.length <= LINKEDIN_COMMENTARY_MAX_LENGTH) return t
  const cut = t.slice(0, LINKEDIN_COMMENTARY_MAX_LENGTH - 1)
  const lastSpace = cut.lastIndexOf(' ')
  if (lastSpace > LINKEDIN_COMMENTARY_MAX_LENGTH * 0.8) {
    return cut.slice(0, lastSpace) + '…'
  }
  return cut + '…'
}
