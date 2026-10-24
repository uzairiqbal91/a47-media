import { GALLERY_PAGE_MAX, MEDIA_META_KEY } from '@/lib/mcp/gallery/constants'
import { thumbsForLibraryItems } from '@/lib/mcp/gallery/page'
import { canonicalizeLibraryTimestamp, decodeCursor, encodeCursor } from '@/lib/media-library/query'
import { normalizeImage } from '@/lib/media-library/normalize'
import { createServiceClient } from '@/lib/supabase/server'
import { withStudioImagePlayback } from '@/lib/storage/studio-signed-playback'

export const REFERENCE_OUT_OF_RANGE = 'That number is not in the list.'
export const REFERENCE_ONE_PICTURE = 'Pass one picture: a number from the list, or one dropped photo.'
export const REFERENCE_UNAVAILABLE = 'Could not read pictures. Try again.'
export const REFERENCE_BAD_CURSOR = 'That page is not valid. Ask again.'
export const REFERENCE_RATE = 'Too many picture lists. Try again in a moment.'

const REFERENCE_FINGERPRINT = JSON.stringify({ type: 'image', completed: true, sort: 'newest' })
const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi

export type ReferenceRow = {
  id: string
  title: string
  createdAt: string
  storagePath: string | null
  imageUrl: string | null
}

type CursorPosition = { createdAt: string; id: string }

type ListQuery = {
  eq: (column: string, value: string) => ListQuery
  is: (column: string, value: null) => ListQuery
  order: (column: string, options: { ascending: boolean }) => ListQuery
  or: (filter: string) => ListQuery
  limit: (count: number) => Promise<{ data: unknown; error: { message?: string } | null }>
}

export function referenceTitle(prompt: unknown): string {
  const raw = typeof prompt === 'string' ? prompt.trim().replace(/\s+/g, ' ') : ''
  const text = raw.replace(UUID_TEXT, ' ').replace(/\s+/g, ' ').trim()
  const name = text || 'Picture'
  return name.length > 78 ? `${name.slice(0, 77)}…` : name
}

export function referenceListText(titles: string[], kind: 'video' | 'image', hasMore: boolean): string {
  const lines = titles.length === 0
    ? ['No pictures yet. Drop one in the card.']
    : titles.map((title, index) => `${index + 1}. ${title}`)
  const choice = kind === 'image'
    ? 'Pass referenceChoice as that number on start_image.'
    : 'Pass referenceChoice as that number on estimate_video_cost, then on start_video with confirmedUsageCents.'
  const more = hasMore ? ' The card can show more.' : ''
  return `${lines.join('\n')}\n${choice} The number is the position in this list. Use it on this turn. Do not show an id. If the card is open, wait for Generate.${more}`
}

export function readReferenceCursor(value: string | undefined): CursorPosition | null | 'bad' {
  if (!value) return null
  const decoded = decodeCursor(value, REFERENCE_FINGERPRINT)
  if (!decoded) return 'bad'
  const position = decoded.positions.image
  if (!position) return 'bad'
  return position
}

export function writeReferenceCursor(createdAt: string, id: string): string {
  return encodeCursor({
    v: 1,
    fingerprint: REFERENCE_FINGERPRINT,
    positions: { image: { createdAt, id } },
  })
}

function beforeCursor(row: ReferenceRow, cursor: CursorPosition | null): boolean {
  if (!cursor) return true
  if (row.createdAt < cursor.createdAt) return true
  return row.createdAt === cursor.createdAt && row.id < cursor.id
}

export function referenceRowsFrom(publisherId: string, raw: unknown): ReferenceRow[] {
  if (!Array.isArray(raw)) return []
  const rows: ReferenceRow[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const row = entry as Record<string, unknown>
    if (row.publisher_id !== publisherId) continue
    if (row.deleted_at) continue
    if (row.status !== 'completed') continue
    if (typeof row.id !== 'string') continue
    const storagePath = typeof row.storage_path === 'string' ? row.storage_path : null
    const imageUrl = typeof row.image_url === 'string' ? row.image_url : null
    if (!storagePath && !imageUrl) continue
    const createdRaw = typeof row.created_at === 'string' ? row.created_at : ''
    const createdAt = canonicalizeLibraryTimestamp(createdRaw) ?? createdRaw
    if (!createdAt) continue
    rows.push({
      id: row.id,
      title: referenceTitle(row.prompt),
      createdAt,
      storagePath,
      imageUrl,
    })
  }
  rows.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1
    return a.id < b.id ? 1 : -1
  })
  return rows
}

export async function listReferenceImages(
  publisherId: string,
  input?: { cursor?: string; limit?: number },
): Promise<{ ok: true; rows: ReferenceRow[]; nextCursor: string | null } | { ok: false; message: string }> {
  const cursor = readReferenceCursor(input?.cursor)
  if (cursor === 'bad') return { ok: false, message: REFERENCE_BAD_CURSOR }
  const limit = Math.min(GALLERY_PAGE_MAX, Math.max(1, Math.floor(input?.limit ?? GALLERY_PAGE_MAX)))
  const supabase = await createServiceClient()
  let query = supabase
    .from('ai_image_generations')
    .select('id,publisher_id,prompt,created_at,status,image_url,storage_path,deleted_at')
    .eq('publisher_id', publisherId)
    .eq('status', 'completed')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false }) as unknown as ListQuery
  if (cursor) {
    query = query.or(`created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`)
  }
  const { data, error } = await query.limit(limit + 1)
  if (error) return { ok: false, message: REFERENCE_UNAVAILABLE }
  const rows = referenceRowsFrom(publisherId, data).filter((row) => beforeCursor(row, cursor))
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  const nextCursor = rows.length > limit && last ? writeReferenceCursor(last.createdAt, last.id) : null
  return { ok: true, rows: page, nextCursor }
}

export async function referenceImageAt(
  publisherId: string,
  choice: number,
): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  if (!Number.isInteger(choice) || choice < 1 || choice > GALLERY_PAGE_MAX) {
    return { ok: false, message: REFERENCE_OUT_OF_RANGE }
  }
  const page = await listReferenceImages(publisherId, { limit: GALLERY_PAGE_MAX })
  if (!page.ok) return page
  const row = page.rows[choice - 1]
  if (!row) return { ok: false, message: REFERENCE_OUT_OF_RANGE }
  return { ok: true, id: row.id }
}

export async function referenceCardPage(
  publisherId: string,
  cursor?: string,
): Promise<
  | {
    ok: true
    text: string
    titles: string[]
    nextCursor: string | null
    media: { items: { id: string; thumbnail?: { mimeType: 'image/webp'; data: string } }[] }
  }
  | { ok: false; message: string }
> {
  const page = await listReferenceImages(publisherId, { cursor, limit: GALLERY_PAGE_MAX })
  if (!page.ok) return page
  const titles = page.rows.map((row) => row.title)
  let items: { id: string; thumbnail?: { mimeType: 'image/webp'; data: string } }[] = page.rows.map((row) => ({ id: row.id }))
  try {
    const supabase = await createServiceClient()
    const signed = await withStudioImagePlayback(
      supabase,
      { id: publisherId },
      page.rows.map((row) => ({
        id: row.id,
        publisher_id: publisherId,
        prompt: row.title,
        created_at: row.createdAt,
        status: 'completed',
        image_url: row.imageUrl,
        storage_path: row.storagePath,
        deleted_at: null,
      })),
    )
    const thumbs = await thumbsForLibraryItems(signed.map((row) => normalizeImage(row, null)))
    items = page.rows.map((row) => {
      const thumb = thumbs.find((item) => item.id === row.id)?.thumbnail
      return thumb ? { id: row.id, thumbnail: thumb } : { id: row.id }
    })
  } catch (error) {
    console.error('[api/mcp] reference thumbnails failed', error instanceof Error ? error.name : 'unknown')
  }
  return {
    ok: true,
    text: titles.length === 0 ? 'No pictures yet.' : titles.map((title, index) => `${index + 1}. ${title}`).join('\n'),
    titles,
    nextCursor: page.nextCursor,
    media: { items },
  }
}

export function referenceCardResult(page: {
  text: string
  titles: string[]
  nextCursor: string | null
  media: { items: { id: string; thumbnail?: { mimeType: 'image/webp'; data: string } }[] }
}) {
  return {
    content: [{ type: 'text' as const, text: page.text }],
    structuredContent: { titles: page.titles, nextCursor: page.nextCursor },
    _meta: { [MEDIA_META_KEY]: page.media },
  }
}
