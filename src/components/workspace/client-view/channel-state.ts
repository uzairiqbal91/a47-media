/**
 * ENG-1073 — the Connected Channels page's model: which state each channel is in, in what order the
 * page lists them, and what the client is told when the sign-in round trip lands back here.
 *
 * Pure, so the page and its tests read one answer. The platforms are the six workspace-scoped
 * Post for Me connections (`VALID_SOCIAL_PLATFORMS`); WordPress is not shown to clients.
 */

import { alreadyOnPostformeMessageFromError } from '@/lib/social/connection-scope'

/** A row of `GET /api/w/[workspaceId]/connectors/social`. */
export interface SocialConnectionRow {
  platform: string
  connected: boolean
  connected_at: string | null
  platform_username: string | null
}

export type ChannelState = 'connected' | 'needs_reconnect' | 'off'

export type ChannelPlatformId = 'facebook' | 'instagram' | 'youtube' | 'tiktok' | 'x' | 'linkedin'

export interface ChannelPlatform {
  id: ChannelPlatformId
  name: string
}

/** Display order, the same as the team's Connectors tab. */
export const CHANNEL_PLATFORMS: readonly ChannelPlatform[] = [
  { id: 'facebook', name: 'Facebook' },
  { id: 'instagram', name: 'Instagram' },
  { id: 'youtube', name: 'YouTube' },
  { id: 'tiktok', name: 'TikTok' },
  { id: 'x', name: 'X (Twitter)' },
  { id: 'linkedin', name: 'LinkedIn' },
]

export const NEEDS_RECONNECT_COPY = "Signed out. Posts can't go out until you reconnect."

/**
 * `connected` is the live flag. A row that is not connected but still remembers a handle was signed
 * out (the provider dropped it, or it was disconnected): it needs a reconnect, not a fresh connect.
 */
export function channelState(row: SocialConnectionRow | null | undefined): ChannelState {
  if (!row) return 'off'
  if (row.connected) return 'connected'
  return row.platform_username ? 'needs_reconnect' : 'off'
}

export interface ChannelEntry {
  platform: ChannelPlatform
  state: ChannelState
  row: SocialConnectionRow | null
}

/**
 * Layout B ("connected first"): the channels that need a reconnect, then the connected ones, each in
 * display order; then the channels to add.
 */
export function orderChannels(rows: SocialConnectionRow[]): { live: ChannelEntry[]; add: ChannelPlatform[] } {
  const byPlatform = new Map(rows.map((row) => [row.platform, row]))
  const entries = CHANNEL_PLATFORMS.map((platform) => {
    const row = byPlatform.get(platform.id) ?? null
    return { platform, state: channelState(row), row }
  })
  return {
    live: [
      ...entries.filter((e) => e.state === 'needs_reconnect'),
      ...entries.filter((e) => e.state === 'connected'),
    ],
    add: entries.filter((e) => e.state === 'off').map((e) => e.platform),
  }
}

export function platformName(id: string): string {
  return CHANNEL_PLATFORMS.find((p) => p.id === id)?.name ?? id
}

/**
 * Shown in the connect dialog BEFORE the sign-in screen, for the providers whose consent screen
 * offers several destinations (one row per platform can be stored; the callback refuses several).
 * Plain copy for clients; the team's longer notes live in `connection-scope.ts`.
 */
export const CHANNEL_CONNECT_NOTES: Partial<Record<ChannelPlatformId, string>> = {
  instagram: 'Pick one Instagram business account and the Facebook Page linked to it. Don’t use Select All.',
  facebook: 'Pick one Facebook Page. Don’t use Select All. Personal profiles can’t be connected.',
  linkedin: 'Pick one LinkedIn page, or your own profile. If LinkedIn brings back several, we’ll ask which one to use. Pages another brand already uses are skipped.',
}

export interface ChannelReturnMessage {
  tone: 'success' | 'error'
  message: string
}

const SINGLE_DESTINATION_PREFIX = 'choose_one_destination_'

/**
 * What the OAuth callback appended (`?instagram=connected` or `?error=<code>`), as one sentence.
 * Null when the URL carries neither.
 */
export function channelReturnMessage(params: URLSearchParams): ChannelReturnMessage | null {
  const error = params.get('error')
  if (error) {
    if (error === 'facebook_choose_one_page') {
      return { tone: 'error', message: 'Facebook didn’t connect. Pick one Page on the sign-in screen, not Select All, then try again.' }
    }
    if (error.startsWith(SINGLE_DESTINATION_PREFIX)) {
      const name = platformName(error.slice(SINGLE_DESTINATION_PREFIX.length))
      return { tone: 'error', message: `${name} didn’t connect. Pick one account on the sign-in screen, not Select All, then try again.` }
    }
    if (error === 'connection_cancelled' || error === 'access_denied') {
      return { tone: 'error', message: 'The sign-in was cancelled. Nothing changed.' }
    }
    if (error === 'try_again') {
      return { tone: 'error', message: 'We couldn’t check your access just now. Try again in a moment.' }
    }
    if (error === 'not_authenticated') {
      return { tone: 'error', message: 'You were signed out of A47. Sign in, then connect the channel again.' }
    }
    const alreadyConnected = alreadyOnPostformeMessageFromError(error, params)
    if (alreadyConnected) return { tone: 'error', message: alreadyConnected }
    return { tone: 'error', message: 'That channel didn’t connect. Try again, or ask A47 for help.' }
  }
  const connected = CHANNEL_PLATFORMS.find((p) => params.get(p.id) === 'connected')
  if (connected) return { tone: 'success', message: `${connected.name} is connected.` }
  return null
}
