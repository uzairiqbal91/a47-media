import { createServiceClient } from '@/lib/supabase/server'
import {
  decryptWordPressCredentials,
  encryptWordPressCredentials,
  fromByteaHex,
  toByteaHex,
} from './wordpress-credentials'

/**
 * Server-only store for per-workspace WordPress connections
 * (`public.wordpress_connections`). The table is RLS deny-all, so every access
 * here uses the service-role client; callers MUST authorize the workspace via
 * resolveWorkspaceActor() BEFORE invoking these helpers.
 *
 * The application password is AES-256-GCM encrypted at rest and never returned
 * to the browser. Use {@link getWordPressCredentials} (server-side only) when a
 * publish needs to decrypt it.
 */

/** Non-secret publish defaults stored alongside the connection. */
export interface WordPressConnectionConfig {
  postStatus?: 'draft' | 'publish'
  category?: string
  postType?: string
  authorId?: number | null
  /**
   * Insert the featured image inline at the top of the post body. Enable for
   * themes that don't render the featured image on single posts. Default off —
   * the image is set as the post's featured_media (thumbnail) instead.
   */
  inlineFeaturedImage?: boolean
}

/** Browser-safe view of a connection — never includes the encrypted secret. */
export interface WordPressConnectionPublic {
  id: string
  workspaceId: string
  siteUrl: string
  username: string
  status: 'connected' | 'error' | 'disabled'
  config: WordPressConnectionConfig
  lastVerifiedAt: string | null
  lastError: string | null
  createdAt: string
  updatedAt: string
}

interface WordPressConnectionRow {
  id: string
  workspace_id: string
  publisher_id: string
  site_url: string
  username: string
  encrypted_credentials: string
  status: 'connected' | 'error' | 'disabled'
  config: WordPressConnectionConfig | null
  last_verified_at: string | null
  last_error: string | null
  created_at: string
  updated_at: string
}

const TABLE = 'wordpress_connections'
const PUBLIC_COLUMNS =
  'id, workspace_id, site_url, username, status, config, last_verified_at, last_error, created_at, updated_at'

function toPublic(row: Omit<WordPressConnectionRow, 'publisher_id' | 'encrypted_credentials'>): WordPressConnectionPublic {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    siteUrl: row.site_url,
    username: row.username,
    status: row.status,
    config: row.config ?? {},
    lastVerifiedAt: row.last_verified_at,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** Browser-safe connection for a workspace, or null when none is configured. */
export async function getWordPressConnection(workspaceId: string): Promise<WordPressConnectionPublic | null> {
  const client = await createServiceClient()
  const { data, error } = await client
    .from(TABLE)
    .select(PUBLIC_COLUMNS)
    .eq('workspace_id', workspaceId)
    .maybeSingle()

  if (error) {
    if ((error as { code?: string }).code === 'PGRST116') return null
    throw new Error(`Failed to load WordPress connection: ${error.message}`)
  }
  return data ? toPublic(data as WordPressConnectionRow) : null
}

/**
 * Decrypted credentials for a workspace's connection — SERVER-ONLY, for publishing.
 * Returns null when no connection exists.
 */
export async function getWordPressCredentials(
  workspaceId: string,
): Promise<{ siteId: string; username: string; appPassword: string; config: WordPressConnectionConfig } | null> {
  const client = await createServiceClient()
  const { data, error } = await client
    .from(TABLE)
    .select('site_url, username, encrypted_credentials, config')
    .eq('workspace_id', workspaceId)
    .maybeSingle()

  if (error) {
    if ((error as { code?: string }).code === 'PGRST116') return null
    throw new Error(`Failed to load WordPress credentials: ${error.message}`)
  }
  if (!data) return null

  const buffer = fromByteaHex((data as WordPressConnectionRow).encrypted_credentials)
  if (!buffer) throw new Error('WordPress connection is missing stored credentials.')
  const decrypted = decryptWordPressCredentials<{ appPassword: string }>(buffer)

  return {
    siteId: (data as WordPressConnectionRow).site_url,
    username: (data as WordPressConnectionRow).username,
    appPassword: decrypted.appPassword,
    config: ((data as WordPressConnectionRow).config ?? {}) as WordPressConnectionConfig,
  }
}

/**
 * Create or update (per-workspace, upsert on workspace_id) the WordPress
 * connection. Encrypts the application password before writing.
 */
export async function saveWordPressConnection(params: {
  workspaceId: string
  publisherId: string
  siteUrl: string
  username: string
  appPassword: string
  config?: WordPressConnectionConfig
  status?: 'connected' | 'error' | 'disabled'
  lastVerifiedAt?: string | null
  lastError?: string | null
}): Promise<WordPressConnectionPublic> {
  const client = await createServiceClient()
  const encrypted = encryptWordPressCredentials({ appPassword: params.appPassword })

  const { data, error } = await client
    .from(TABLE)
    .upsert(
      {
        workspace_id: params.workspaceId,
        publisher_id: params.publisherId,
        site_url: params.siteUrl,
        username: params.username,
        encrypted_credentials: toByteaHex(encrypted),
        status: params.status ?? 'connected',
        config: params.config ?? {},
        last_verified_at: params.lastVerifiedAt ?? new Date().toISOString(),
        last_error: params.lastError ?? null,
      },
      { onConflict: 'workspace_id' },
    )
    .select(PUBLIC_COLUMNS)
    .single()

  if (error) throw new Error(`Failed to save WordPress connection: ${error.message}`)
  return toPublic(data as WordPressConnectionRow)
}

/**
 * Update only the non-secret config / status of an existing connection (e.g.
 * changing the default post status or category without re-entering the password).
 */
export async function updateWordPressConnectionConfig(params: {
  workspaceId: string
  config?: WordPressConnectionConfig
  status?: 'connected' | 'error' | 'disabled'
  lastError?: string | null
}): Promise<WordPressConnectionPublic | null> {
  const client = await createServiceClient()
  const patch: Record<string, unknown> = {}
  if (params.config !== undefined) patch.config = params.config
  if (params.status !== undefined) patch.status = params.status
  if (params.lastError !== undefined) patch.last_error = params.lastError
  if (Object.keys(patch).length === 0) return getWordPressConnection(params.workspaceId)

  const { data, error } = await client
    .from(TABLE)
    .update(patch)
    .eq('workspace_id', params.workspaceId)
    .select(PUBLIC_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`Failed to update WordPress connection: ${error.message}`)
  return data ? toPublic(data as WordPressConnectionRow) : null
}

/** Remove a workspace's WordPress connection. */
export async function deleteWordPressConnection(workspaceId: string): Promise<void> {
  const client = await createServiceClient()
  const { error } = await client.from(TABLE).delete().eq('workspace_id', workspaceId)
  if (error) throw new Error(`Failed to delete WordPress connection: ${error.message}`)
}
