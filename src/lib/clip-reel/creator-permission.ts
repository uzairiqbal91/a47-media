/**
 * ENG-1624 (ENG-1620 piece 2; Andre, 24 Oct: "a one-click helper in Mission Control") — asking the
 * creator of a reposted clip for permission. The platforms do not let an app comment or message for us
 * (Instagram's API cannot comment on posts it did not make), so the team sends it: the card offers a
 * ready-written message and the quickest way to reach the creator. PURE.
 */

export type CreatorPlatform = 'instagram' | 'tiktok' | 'x' | 'youtube'

/** The platforms' own hosts (and their subdomains: www., m., vm.): a scraped link anywhere else is never offered. */
const PLATFORM_HOSTS: Record<CreatorPlatform, readonly string[]> = {
  instagram: ['instagram.com'],
  tiktok: ['tiktok.com'],
  x: ['x.com', 'twitter.com'],
  youtube: ['youtube.com', 'youtu.be'],
}

/** How the creator is named: `@handle` for a handle; a YouTube channel's display name ("Digital Trends") as it is. */
export function creatorName(handle: string): string {
  const h = handle.trim().replace(/^@+/, '')
  return /^[A-Za-z0-9._-]+$/.test(h) ? `@${h}` : h
}

/** The post's link when it is an https link on its own platform; else null (review: scraped links are unchecked). */
export function creatorPostUrl(platform: string, postUrl: string): string | null {
  const hosts = PLATFORM_HOSTS[platform as CreatorPlatform]
  if (!hosts) return null
  try {
    const u = new URL(postUrl)
    const host = u.hostname.toLowerCase()
    return u.protocol === 'https:' && hosts.some((h) => host === h || host.endsWith(`.${h}`)) ? u.toString() : null
  } catch {
    return null
  }
}

/**
 * The message a person sends the creator: what we would do (credit them, add a line of our own
 * context), the Collab offer, and a clear yes asked for. No brand name is assumed: it says "our page".
 */
export function permissionMessage(input: { handle: string; platform: string; postUrl: string }): string {
  const link = creatorPostUrl(input.platform, input.postUrl)
  return [
    `Hi ${creatorName(input.handle)}! We love this video of yours${link ? `: ${link}` : '.'}`,
    "Could we share it on our page? We'd credit you by name and add a short line of context of our own.",
    'We can also post it as a Collab so it shows on your profile too.',
    'A simple "yes" here is all we need. Thank you!',
  ].join('\n\n')
}

/**
 * Where the message is sent from: Instagram opens a direct message to the creator; TikTok, X and
 * YouTube open the post itself, to reply under it (none of them has a link that opens a DM by handle).
 * Null when there is no safe link to offer.
 */
export function permissionLink(platform: string, handle: string, postUrl: string): { url: string; label: string } | null {
  const h = handle.trim().replace(/^@+/, '')
  const name = creatorName(handle)
  if (platform === 'instagram' && /^[A-Za-z0-9._]{1,30}$/.test(h)) return { url: `https://ig.me/m/${h}`, label: `Message ${name} on Instagram` }
  const url = creatorPostUrl(platform, postUrl)
  if (!url) return null
  const site = platform === 'tiktok' ? 'TikTok' : platform === 'x' ? 'X' : platform === 'youtube' ? 'YouTube' : 'Instagram'
  return { url, label: `Reply to ${name} on ${site}` }
}
