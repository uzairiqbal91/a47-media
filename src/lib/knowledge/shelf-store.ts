/**
 * ENG-1524 — reading and writing a client's knowledge shelf (`workspace_knowledge_items`). SERVER
 * ONLY: every function takes the service client a route got from `authorizeShelf`, and scopes every
 * query to the workspace it was authorized for — an item id alone never reaches a row.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import type { CostSink } from '@/lib/clip-reel/fetch-instagram-clip'
import { readRecentPostsForAccount, type AccountPost } from '@/lib/ingest/instagram-account-posts'
import {
  KNOWLEDGE_BUCKET,
  SHELF_MAX_ITEMS,
  SHELF_POST_PULL,
  SHELF_TEXT_MAX_CHARS,
  previewOf,
  sectionsCharCount,
  tidyShelfText,
  titleFromText,
  type KnowledgeFileKind,
  type KnowledgeItemKind,
  type KnowledgeItemSummary,
  type KnowledgeSection,
} from './knowledge-shelf'

const TABLE = 'workspace_knowledge_items'

interface KnowledgeRow {
  id: string
  kind: KnowledgeItemKind
  file_kind: KnowledgeFileKind | null
  title: string
  sections: KnowledgeSection[] | null
  char_count: number
  page_count: number | null
  truncated: boolean
  source_url: string | null
  posted_at: string | null
  is_enabled: boolean
  created_at: string
}

export class ShelfError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** True when the row already exists (a pulled post, or a re-sent finalize of the same upload). */
    readonly duplicate = false,
  ) {
    super(message)
  }
}

const SUMMARY_COLUMNS = 'id, kind, file_kind, title, sections, char_count, page_count, truncated, source_url, posted_at, is_enabled, created_at'

function toSummary(row: KnowledgeRow): KnowledgeItemSummary {
  return {
    id: row.id,
    kind: row.kind,
    fileKind: row.file_kind,
    title: row.title,
    preview: previewOf(row.sections ?? []),
    charCount: row.char_count,
    pageCount: row.page_count,
    truncated: row.truncated,
    sourceUrl: row.source_url,
    postedAt: row.posted_at,
    isEnabled: row.is_enabled,
    createdAt: row.created_at,
  }
}

export async function listShelf(client: SupabaseClient, workspaceId: string): Promise<KnowledgeItemSummary[]> {
  const { data, error } = await client
    .from(TABLE)
    .select(SUMMARY_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })
    .limit(SHELF_MAX_ITEMS)
  if (error) throw new ShelfError(`The shelf could not be read: ${error.message}`, 500)
  return ((data ?? []) as KnowledgeRow[]).map(toSummary)
}

/** ENG-1525 — the overview card's count. Null when it could not be read (never shown as "empty"). */
export async function shelfCounts(
  client: SupabaseClient,
  workspaceId: string,
): Promise<{ items: number; switchedOn: number } | null> {
  const { data, error } = await client
    .from(TABLE)
    .select('is_enabled')
    .eq('client_workspace_id', workspaceId)
    .limit(SHELF_MAX_ITEMS)
  if (error) {
    console.error('[knowledge-shelf] count failed', { workspaceId, error: error.message })
    return null
  }
  const rows = (data ?? []) as Array<{ is_enabled: boolean }>
  return { items: rows.length, switchedOn: rows.filter((row) => row.is_enabled).length }
}

/** Room left on the shelf; throws a 409 the operator can act on when it is full. */
export async function assertShelfRoom(client: SupabaseClient, workspaceId: string, adding = 1): Promise<number> {
  const { count, error } = await client
    .from(TABLE)
    .select('id', { count: 'exact', head: true })
    .eq('client_workspace_id', workspaceId)
  if (error) throw new ShelfError(`The shelf could not be read: ${error.message}`, 500)
  const left = SHELF_MAX_ITEMS - (count ?? 0)
  if (left < adding) {
    throw new ShelfError(`The shelf holds ${SHELF_MAX_ITEMS} items and is full. Remove some before adding more.`, 409)
  }
  return left
}

export interface NewShelfItem {
  kind: KnowledgeItemKind
  title: string
  sections: KnowledgeSection[]
  fileKind?: KnowledgeFileKind
  storagePath?: string
  fileSizeBytes?: number
  pageCount?: number | null
  truncated?: boolean
  sourceUrl?: string | null
  postedAt?: string | null
}

function insertRow(workspaceId: string, actorUserId: string, item: NewShelfItem) {
  return {
    client_workspace_id: workspaceId,
    kind: item.kind,
    file_kind: item.fileKind ?? null,
    title: item.title.trim().slice(0, 200),
    sections: item.sections,
    char_count: sectionsCharCount(item.sections),
    page_count: item.pageCount ?? null,
    truncated: item.truncated ?? false,
    storage_path: item.storagePath ?? null,
    file_size_bytes: item.fileSizeBytes ?? null,
    source_url: item.sourceUrl ?? null,
    posted_at: item.postedAt ?? null,
    created_by: actorUserId,
  }
}

export async function addShelfItem(
  client: SupabaseClient,
  workspaceId: string,
  actorUserId: string,
  item: NewShelfItem,
): Promise<KnowledgeItemSummary> {
  const { data, error } = await client
    .from(TABLE)
    .insert(insertRow(workspaceId, actorUserId, item))
    .select(SUMMARY_COLUMNS)
    .single()
  if (error) {
    if (error.code === '23505') {
      throw new ShelfError(item.kind === 'post' ? 'That post is already on the shelf.' : 'That file is already on the shelf.', 409, true)
    }
    throw new ShelfError(`The item could not be saved: ${error.message}`, 500)
  }
  return toSummary(data as KnowledgeRow)
}

/**
 * A pasted note, idea or post, checked and tidied. Throws a 400 sentence on anything we would not
 * store. A pasted post may carry its permalink; an idea may carry the link it came from.
 */
export function pastedItem(input: Record<string, unknown> | null): NewShelfItem {
  const kind = input?.kind
  if (kind !== 'note' && kind !== 'idea' && kind !== 'post') {
    throw new ShelfError('Choose what you are adding: a note, an idea or a post.', 400)
  }
  const text = tidyShelfText(typeof input?.text === 'string' ? input.text : '')
  if (!text) throw new ShelfError('There is nothing to add — paste some text first.', 400)
  const max = SHELF_TEXT_MAX_CHARS[kind]
  if (text.length > max) {
    throw new ShelfError(`That ${kind} is ${text.length.toLocaleString('en-US')} characters — the limit is ${max.toLocaleString('en-US')}. For longer material, upload it as a file.`, 400)
  }
  const rawUrl = typeof input?.url === 'string' ? input.url.trim() : ''
  let sourceUrl: string | null = null
  if (rawUrl) {
    try {
      const url = new URL(rawUrl)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol')
      sourceUrl = url.toString().slice(0, 2048)
    } catch {
      throw new ShelfError('That link is not a web address. Leave it empty or paste the full link.', 400)
    }
  }
  const title = tidyShelfText(typeof input?.title === 'string' ? input.title : '').replace(/\n/g, ' ')
  return {
    kind,
    title: title || titleFromText(text),
    sections: [{ label: kind, text }],
    sourceUrl,
  }
}

/**
 * The item an upload already became, if any. A finalize sent twice (a retry after a timeout, a
 * double-click) must answer with that item — never read the file again, and never delete it.
 */
export async function findShelfFile(
  client: SupabaseClient,
  workspaceId: string,
  storagePath: string,
): Promise<KnowledgeItemSummary | null> {
  const { data, error } = await client
    .from(TABLE)
    .select(SUMMARY_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .eq('storage_path', storagePath)
    .maybeSingle()
  if (error) throw new ShelfError(`The shelf could not be read: ${error.message}`, 500)
  return data ? toSummary(data as KnowledgeRow) : null
}

export async function setShelfItemEnabled(
  client: SupabaseClient,
  workspaceId: string,
  itemId: string,
  isEnabled: boolean,
): Promise<KnowledgeItemSummary> {
  const { data, error } = await client
    .from(TABLE)
    .update({ is_enabled: isEnabled, updated_at: new Date().toISOString() })
    .eq('id', itemId)
    .eq('client_workspace_id', workspaceId)
    .select(SUMMARY_COLUMNS)
    .maybeSingle()
  if (error) throw new ShelfError(`The item could not be changed: ${error.message}`, 500)
  if (!data) throw new ShelfError('That item is not on this shelf.', 404)
  return toSummary(data as KnowledgeRow)
}

/**
 * Delete an item for good: the row first (what the agents read), then its file. A file that will not
 * delete is logged and left in the private bucket — the row is already gone, so nothing reads it.
 */
export async function deleteShelfItem(client: SupabaseClient, workspaceId: string, itemId: string): Promise<void> {
  const { data, error } = await client
    .from(TABLE)
    .delete()
    .eq('id', itemId)
    .eq('client_workspace_id', workspaceId)
    .select('storage_path')
    .maybeSingle()
  if (error) throw new ShelfError(`The item could not be deleted: ${error.message}`, 500)
  if (!data) throw new ShelfError('That item is not on this shelf.', 404)
  const storagePath = (data as { storage_path: string | null }).storage_path
  if (!storagePath) return
  const { error: removeError } = await client.storage.from(KNOWLEDGE_BUCKET).remove([storagePath])
  if (removeError) {
    console.error('[knowledge-shelf] the deleted item\'s file could not be removed', { workspaceId, storagePath, error: removeError.message })
  }
}

export type PostPullResult =
  | { status: 'added'; added: KnowledgeItemSummary[]; alreadyOnShelf: number; handle: string }
  | { status: 'no_instagram' }
  | { status: 'nothing_found'; handle: string }
  | { status: 'unavailable'; handle: string }
  | { status: 'indeterminate'; handle: string }

/** The connected Instagram's handle for this workspace, or null when none is connected. */
export async function connectedInstagramHandle(client: SupabaseClient, workspaceId: string): Promise<string | null> {
  const { data, error } = await client
    .from('social_connections')
    .select('platform_username')
    .eq('client_workspace_id', workspaceId)
    .eq('platform', 'instagram')
    .eq('connected', true)
    .not('platform_username', 'is', null)
    .limit(1)
    .maybeSingle()
  if (error) throw new ShelfError(`The connected Instagram could not be read: ${error.message}`, 500)
  const handle = ((data as { platform_username?: string | null } | null)?.platform_username ?? '').replace(/^@+/, '').trim()
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : null
}

/** A pulled post as a shelf item, or null for one we should not learn the brand's voice from. */
export function postItem(post: AccountPost, handle: string): NewShelfItem | null {
  // A collab or repost another account owns is not the brand's writing.
  if (post.account !== `@${handle.toLowerCase()}`) return null
  const text = tidyShelfText(post.caption)
  if (!text) return null
  const date = post.postedAt && !Number.isNaN(Date.parse(post.postedAt)) ? new Date(post.postedAt) : null
  return {
    kind: 'post',
    title: titleFromText(text, 70),
    sections: [{ label: 'post', text }],
    sourceUrl: /^https?:\/\//.test(post.postUrl) ? post.postUrl : null,
    postedAt: date ? date.toISOString() : null,
  }
}

/**
 * "Pull recent Instagram posts": read the connected account's last posts (one paid Apify read, with
 * its cost recorded against the workspace) and add the ones the shelf does not have yet. An unknown
 * outcome is reported as unknown, never retried here.
 */
export async function pullInstagramPosts(
  client: SupabaseClient,
  workspaceId: string,
  actorUserId: string,
  read: typeof readRecentPostsForAccount = readRecentPostsForAccount,
): Promise<PostPullResult> {
  const handle = await connectedInstagramHandle(client, workspaceId)
  if (!handle) return { status: 'no_instagram' }
  const room = await assertShelfRoom(client, workspaceId)

  const sink: CostSink = { service: client, workspaceId, actorUserId }
  const outcome = await read(
    {
      handle,
      limit: SHELF_POST_PULL.limit,
      maxPosts: SHELF_POST_PULL.limit,
      windowHours: SHELF_POST_PULL.windowHours,
      maxWindowHours: SHELF_POST_PULL.windowHours,
      captionChars: SHELF_POST_PULL.captionChars,
      maxChargeUsd: SHELF_POST_PULL.maxChargeUsd,
    },
    sink,
  )
  if (outcome.status === 'indeterminate') return { status: 'indeterminate', handle }
  if (outcome.status === 'nothing_in_window') return { status: 'nothing_found', handle }
  if (outcome.status !== 'ok') return { status: 'unavailable', handle }

  const items = outcome.posts
    .map((post) => postItem(post, handle))
    .filter((item): item is NewShelfItem => item !== null)
  if (items.length === 0) return { status: 'nothing_found', handle }

  const urls = items.map((item) => item.sourceUrl).filter((url): url is string => Boolean(url))
  const { data: existing, error } = urls.length
    ? await client.from(TABLE).select('source_url').eq('client_workspace_id', workspaceId).eq('kind', 'post').in('source_url', urls)
    : { data: [], error: null }
  if (error) throw new ShelfError(`The shelf could not be read: ${error.message}`, 500)
  const have = new Set(((existing ?? []) as Array<{ source_url: string | null }>).map((row) => row.source_url))
  const notYetOnShelf = items.filter((item) => !item.sourceUrl || !have.has(item.sourceUrl))
  const fresh = notYetOnShelf.slice(0, room)

  const added: KnowledgeItemSummary[] = []
  for (const item of fresh) {
    try {
      added.push(await addShelfItem(client, workspaceId, actorUserId, item))
    } catch (e) {
      // Another pull added the same post a moment ago: it is on the shelf, which is what was asked.
      if (!(e instanceof ShelfError && e.duplicate)) throw e
    }
  }
  return { status: 'added', added, alreadyOnShelf: items.length - notYetOnShelf.length, handle }
}
