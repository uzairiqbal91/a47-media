/**
 * ENG-1639 — `loadMediaLibraryPage` with `?item=<id>` reads that one creation of the signed-in person
 * from every source, owner-scoped, ignoring filters and the cursor.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockGetUser = vi.fn()
const calls: Array<{ table: string; method: string; args: unknown[] }> = []
const rows: Record<string, Record<string, unknown>[]> = {}

// Applies eq / neq / is(null) on plain columns, so a row only comes back where its query would return it.
function table(tableName: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = []
  const record = (method: string, filter?: (...args: any[]) => (row: Record<string, unknown>) => boolean) => (...args: unknown[]) => {
    calls.push({ table: tableName, method, args })
    if (filter && typeof args[0] === 'string' && !String(args[0]).includes('.') && !String(args[0]).includes('->')) filters.push(filter(...args))
    return query
  }
  const query: Record<string, unknown> = {
    select: record('select'),
    eq: record('eq', (column: string, value: unknown) => row => !(column in row) || row[column] === value),
    neq: record('neq', (column: string, value: unknown) => row => row[column] !== value),
    is: record('is', (column: string, value: unknown) => row => value !== null || row[column] == null),
    not: record('not'), or: record('or'), order: record('order'),
    limit: async (count: number) => {
      calls.push({ table: tableName, method: 'limit', args: [count] })
      return { data: (rows[tableName] ?? []).filter(row => filters.every(keep => keep(row))).slice(0, count), error: null }
    },
    in: async () => ({ data: [], error: null }),
  }
  return query
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: mockGetUser }, from: table, storage: { from: () => ({ getPublicUrl: () => ({ data: { publicUrl: 'https://example.com/a.wav' } }) }) } }),
  createServiceClient: async () => ({ from: table, storage: { from: () => ({ createSignedUrls: async () => ({ data: [] }) }) } }),
}))
vi.mock('@/lib/storage/studio-signed-playback', () => ({
  withStudioImagePlayback: async (_s: unknown, _u: unknown, data: unknown[]) => data,
  withStudioVideoPlayback: async (_s: unknown, _u: unknown, data: unknown[]) => data,
}))
vi.mock('@/lib/ai/byteplus-library', () => ({ withPortraitReferencePreviews: async (_s: unknown, data: unknown[]) => data }))
vi.mock('@/lib/ai/audio-scene-feature', () => ({ getAudioSceneFeature: () => ({ soundScene: true }) }))

import { loadMediaLibraryPage } from '../load-page'

const ID = '44444444-4444-4444-8444-444444444444'
const SOURCE_TABLES = ['ai_image_generations', 'ai_video_generations', 'ai_avatar_generations', 'music_generations', 'audio_scene_generations', 'ai_voice_generations', 'story_scenes', 'ugc_reels']

describe('loadMediaLibraryPage ?item= (ENG-1639)', () => {
  beforeEach(() => {
    calls.length = 0
    for (const key of Object.keys(rows)) delete rows[key]
    mockGetUser.mockResolvedValue({ data: { user: { id: 'publisher-1' } } })
  })

  it('scopes every source to the id and the signed-in owner, whatever the filters say', async () => {
    rows.ai_video_generations = [{ id: ID, publisher_id: 'publisher-1', prompt: 'Old video', model: 'seedance-2-0', options: {}, status: 'completed', video_url: 'https://example.com/old.mp4', credits_refunded: false, created_at: '2026-10-10T10:00:00Z' }]
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: ID, type: 'image', favorite: 'true', query: 'nothing matches', cursor: 'garbage' }))
    expect(result).toMatchObject({ ok: true, nextCursor: null })
    if (!result.ok) return
    expect(result.items.map(item => item.id)).toEqual([ID])
    for (const name of SOURCE_TABLES) {
      const eqs = calls.filter(call => call.table === name && call.method === 'eq').map(call => call.args)
      expect(eqs, name).toContainEqual(['id', ID])
      expect(eqs, name).toContainEqual(['publisher_id', 'publisher-1'])
    }
  })

  it('returns no items and not_found when the person has no such creation', async () => {
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: ID }))
    expect(result).toEqual({ ok: true, items: [], nextCursor: null, missing: 'not_found' })
  })

  it('says not_found for another person\'s item: the status check is owner-scoped too', async () => {
    rows.ai_image_generations = [{ id: ID, publisher_id: 'someone-else', status: 'completed', prompt: 'x', created_at: '2026-10-10T10:00:00Z', deleted_at: null }]
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: ID }))
    expect(result).toMatchObject({ ok: true, items: [], missing: 'not_found' })
  })

  it('says not_ready for a sound scene still being made', async () => {
    rows.audio_scene_generations = [{ id: ID, publisher_id: 'publisher-1', status: 'generating', prompt: 'rain', created_at: '2026-10-10T10:00:00Z', credits_refunded: false }]
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: ID }))
    expect(result).toMatchObject({ ok: true, items: [], missing: 'not_ready' })
  })

  it('says failed for a video job that failed', async () => {
    rows.ai_video_generations = [{ id: ID, publisher_id: 'publisher-1', status: 'failed', prompt: 'x', created_at: '2026-10-10T10:00:00Z', credits_refunded: true }]
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: ID }))
    expect(result).toMatchObject({ ok: true, items: [], missing: 'failed' })
  })

  it('says not_found for a deleted picture', async () => {
    rows.ai_image_generations = [{ id: ID, publisher_id: 'publisher-1', status: 'completed', prompt: 'x', created_at: '2026-10-10T10:00:00Z', deleted_at: '2026-10-20T10:00:00Z' }]
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: ID }))
    expect(result).toMatchObject({ ok: true, items: [], missing: 'not_found' })
  })

  it('accepts an upper-case id and returns the item', async () => {
    rows.ai_video_generations = [{ id: ID, publisher_id: 'publisher-1', prompt: 'Old video', model: 'seedance-2-0', options: {}, status: 'completed', video_url: 'https://example.com/old.mp4', credits_refunded: false, created_at: '2026-10-10T10:00:00Z' }]
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: ID.toUpperCase() }))
    expect(result.ok && result.items.map(item => item.id)).toEqual([ID])
    expect(calls.filter(call => call.method === 'eq' && call.args[0] === 'id').every(call => call.args[1] === ID)).toBe(true)
  })

  it('refuses an id that is not a uuid before reading anything', async () => {
    const result = await loadMediaLibraryPage(new URLSearchParams({ item: 'abc' }))
    expect(result).toEqual({ ok: false, status: 400, error: 'Invalid item' })
    expect(calls).toHaveLength(0)
  })

  it('leaves an ordinary page unscoped', async () => {
    await loadMediaLibraryPage(new URLSearchParams())
    expect(calls.some(call => call.method === 'eq' && call.args[0] === 'id')).toBe(false)
  })
})
