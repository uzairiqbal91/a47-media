import type { SupabaseClient } from '@supabase/supabase-js'
import type { SocialAccount } from '@/lib/social/postforme-client'
import { SOCIAL_CONNECTION_CONFLICT } from '@/lib/social/connection-scope'

/**
 * What one account a Post for Me connect brought back means for the brand (or person) connecting.
 *
 * - `usable`: under this connect's own external id, not disconnected, the platform asked for.
 * - `taken`: live on that platform, but under ANOTHER owner's external id (another brand or person).
 *   LinkedIn in Page mode hands back every Page the person admins, so this is normal (ENG-2436).
 *   It is skipped, never touched and never disconnected.
 * - `other`: unreadable, disconnected, a different account than asked for, or another platform.
 */
export type ConnectAccountVerdict = 'usable' | 'taken' | 'other'

export function connectAccountVerdict(
  account: SocialAccount | null,
  requestedId: string,
  expectedPlatform: string,
  externalId: string,
): ConnectAccountVerdict {
  if (!account || account.id !== requestedId) return 'other'
  if (account.status === 'disconnected') return 'other'
  if (mapPfmPlatform(account.platform) !== expectedPlatform) return 'other'
  return account.external_id === externalId ? 'usable' : 'taken'
}

/** The account's public name (a Page or profile name), or null. Never an id. */
export function connectAccountName(account: SocialAccount | null): string | null {
  const name = account?.username ?? account?.platform_username ?? null
  const trimmed = typeof name === 'string' ? name.trim().slice(0, 80) : ''
  return trimmed || null
}

/** Map Post for Me platform names to our internal platform IDs. */
export function mapPfmPlatform(pfmPlatform: string): string | null {
  const map: Record<string, string> = {
    youtube: 'youtube',
    tiktok: 'tiktok',
    facebook: 'facebook',
    instagram: 'instagram',
    linkedin: 'linkedin',
    twitter: 'x',
    x: 'x',
  }
  return map[pfmPlatform.toLowerCase()] ?? null
}

/**
 * Write the one connection row for (publisher, workspace, platform). Service role only (ENG-2382):
 * callers must have re-checked the account with `connectAccountVerdict` and the actor first.
 */
export async function saveSocialConnection(
  service: SupabaseClient,
  input: { publisherId: string; workspaceId: string | null; platform: string; account: SocialAccount },
): Promise<void> {
  const { account } = input
  const { error } = await service
    .from('social_connections')
    .upsert(
      {
        // Workspace connections use the workspace owner as their stable DB key.
        // This prevents a second staff operator from creating a duplicate binding.
        publisher_id: input.publisherId,
        client_workspace_id: input.workspaceId,
        platform: input.platform,
        connected: true,
        platform_user_id: account.user_id ?? account.platform_user_id ?? null,
        platform_username: account.username ?? account.platform_username ?? null,
        postforme_account_id: account.id,
        connected_at: new Date().toISOString(),
      },
      { onConflict: SOCIAL_CONNECTION_CONFLICT },
    )
  if (error) throw error
}
