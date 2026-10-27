/**
 * Which social publisher this process talks to.
 *
 * When both `POSTIZ_BASE_URL` and `POSTIZ_API_KEY` are set, Newsroom uses the
 * self-hosted Postiz Public API. Otherwise it keeps Post for Me. The switch is
 * process-wide so connect, publish, poll, and disconnect cannot split vendors.
 *
 * Postiz Cloud (`*.postiz.com`) is refused — Andre directed self-host only.
 */

export type SocialVendor = 'postiz' | 'postforme'

function trimmed(name: string): string {
  return process.env[name]?.trim() ?? ''
}

export function postizBaseUrl(): string {
  return trimmed('POSTIZ_BASE_URL').replace(/\/+$/, '')
}

export function postizApiKey(): string {
  return trimmed('POSTIZ_API_KEY')
}

export function isPostizConfigured(): boolean {
  return Boolean(postizBaseUrl() && postizApiKey())
}

export function isPostformeConfigured(): boolean {
  return Boolean(trimmed('POSTFORME_API_KEY'))
}

/** Active publisher for new connect / create calls. */
export function activeSocialVendor(): SocialVendor {
  return isPostizConfigured() ? 'postiz' : 'postforme'
}

export function assertPostizSelfHosted(baseUrl: string = postizBaseUrl()): void {
  if (!baseUrl) throw new Error('POSTIZ_BASE_URL is not configured')
  let host: string
  try {
    host = new URL(baseUrl).hostname.toLowerCase()
  } catch {
    throw new Error('POSTIZ_BASE_URL must be an absolute URL')
  }
  if (host === 'postiz.com' || host === 'api.postiz.com' || host.endsWith('.postiz.com')) {
    throw new Error('POSTIZ_BASE_URL must be a self-hosted instance, not Postiz Cloud')
  }
}
