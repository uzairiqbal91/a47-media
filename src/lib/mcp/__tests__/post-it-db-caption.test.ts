/**
 * @vitest-environment node
 *
 * ENG-2213 review — where createPostItStore saves a caption from the chat, against a small fake
 * database: the field the publisher and Mission Control read, only within
 * the brand, and never over words that changed after they were read.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createPostItStore } from '@/lib/mcp/post-it-db'
import { VIDEO_CAROUSEL_KIND } from '@/lib/content/agent-media-kinds'
import type { ReadyPost } from '@/lib/mcp/post-it'

const BRAND = '11111111-1111-4111-8111-111111111111'
const OTHER_BRAND = '22222222-2222-4222-8222-222222222222'
const PIECE = '33333333-3333-4333-8333-333333333333'
const VIDEO = '44444444-4444-4444-8444-444444444444'
const OWNER = '55555555-5555-4555-8555-555555555555'
const STAFF = '66666666-6666-4666-8666-666666666666'

type Row = Record<string, unknown>

function valueAt(row: Row, column: string): unknown {
  const [field, key] = column.split('->>')
  const base = row[field!]
  if (key === undefined) return base
  const inner = base && typeof base === 'object' ? (base as Row)[key] : undefined
  return inner === undefined || inner === null ? null : String(inner)
}

function fakeService(tables: Record<string, Row[]>, hooks: { beforeUpdate?: () => void } = {}) {
  const client = {
    // ENG-2325 — `save_carousel_caption`, as the database does it for these shapes.
    rpc(_name: string, args: Row) {
      hooks.beforeUpdate?.()
      const row = (tables.content_outputs ?? []).find((item) => item.id === args.p_output_id && item.client_workspace_id === args.p_workspace_id)
      if (!row) return Promise.resolve({ data: { outcome: 'not_found' }, error: null })
      const copy = row.carousel_copy as Row
      if (row.review_status === 'published') return Promise.resolve({ data: { outcome: 'locked' }, error: null })
      if ((copy.caption ?? '') !== args.p_expected) return Promise.resolve({ data: { outcome: 'stale', caption: copy.caption }, error: null })
      row.carousel_copy = { ...copy, caption: args.p_caption }
      return Promise.resolve({ data: { outcome: 'saved', caption: args.p_caption, review_status: row.review_status ?? null }, error: null })
    },
    from(name: string) {
      const rows = (tables[name] ??= [])
      const filters: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      const matches = () => rows.filter((row) => filters.every((fn) => fn(row)))
      const query = {
        select() { return query },
        eq(column: string, value: unknown) { filters.push((row) => valueAt(row, column) === value); return query },
        is(column: string, value: unknown) { filters.push((row) => valueAt(row, column) === value); return query },
        in(column: string, values: unknown[]) { filters.push((row) => values.includes(valueAt(row, column))); return query },
        update(next: Row) { patch = next; hooks.beforeUpdate?.(); return query },
        upsert(next: Row) {
          if (!rows.some((row) => row.generation_id === next.generation_id)) rows.push({ ...next })
          return Promise.resolve({ data: null, error: null })
        },
        maybeSingle() { const found = matches()[0]; return Promise.resolve({ data: found ? structuredClone(found) : null, error: null }) },
        then(resolve: (value: { data: Row[]; error: null }) => unknown) {
          const found = matches()
          if (patch) for (const row of found) Object.assign(row, patch)
          return Promise.resolve({ data: found, error: null }).then(resolve)
        },
      }
      return query
    },
  }
  return client as unknown as SupabaseClient
}

function post(partial: Partial<ReadyPost> = {}): ReadyPost {
  return {
    id: PIECE,
    kind: 'content_output',
    brandName: 'Slow Green',
    caption: '',
    mediaUrls: ['https://cdn.example.com/a.mp4'],
    mediaKind: 'video',
    aiScore: null,
    createdAt: '2026-11-20T00:00:00.000Z',
    version: 'v',
    ...partial,
  }
}

describe('createPostItStore.saveCaption', () => {
  it("saves a made video's caption on content.text and leaves its carousel copy alone", async () => {
    const carouselCopy = { caption: 'The source carousel caption.', slides: [{ headline: 'One' }] }
    const outputs: Row[] = [{
      id: PIECE,
      client_workspace_id: BRAND,
      content: { kind: VIDEO_CAROUSEL_KIND, text: 'Old words.\n\n🎥 @creator', caption: 'Old words.\n\n🎥 @creator' },
      carousel_copy: carouselCopy,
    }]
    const store = createPostItStore(fakeService({ content_outputs: outputs }))
    expect(await store.saveCaption!(BRAND, post(), 'New words.\n\n🎥 @creator', STAFF)).toBe('saved')
    expect(outputs[0]!.content).toMatchObject({ text: 'New words.\n\n🎥 @creator', caption: 'New words.\n\n🎥 @creator' })
    expect(outputs[0]!.carousel_copy).toBe(carouselCopy)
  })

  it("saves a carousel's caption, and only its caption (ENG-2325)", async () => {
    const outputs: Row[] = [{ id: PIECE, client_workspace_id: BRAND, content: 'CAROUSEL_FORMAT', carousel_copy: { caption: 'Read.', slides: [{ headline: 'One' }] } }]
    const store = createPostItStore(fakeService({ content_outputs: outputs }))
    expect(await store.saveCaption!(BRAND, post({ mediaKind: 'image', caption: 'Read.' }), 'From chat.', STAFF)).toBe('saved')
    expect(outputs[0]).toMatchObject({ content: 'CAROUSEL_FORMAT', carousel_copy: { caption: 'From chat.', slides: [{ headline: 'One' }] } })
    // Only within the brand.
    expect(await store.saveCaption!(OTHER_BRAND, post({ caption: 'From chat.' }), 'Elsewhere.', STAFF)).toBe('unsupported')
    expect((outputs[0]!.carousel_copy as Row).caption).toBe('From chat.')
  })

  it("does not write over a carousel caption that changed after it was read, nor on a posted one (ENG-2325)", async () => {
    const outputs: Row[] = [{ id: PIECE, client_workspace_id: BRAND, content: 'CAROUSEL_FORMAT', carousel_copy: { caption: 'Edited in Mission Control.' } }]
    const store = createPostItStore(fakeService({ content_outputs: outputs }))
    expect(await store.saveCaption!(BRAND, post({ mediaKind: 'image', caption: 'Read.' }), 'From chat.', STAFF)).toBe('changed')
    outputs[0]!.review_status = 'published'
    expect(await store.saveCaption!(BRAND, post({ mediaKind: 'image', caption: 'Edited in Mission Control.' }), 'From chat.', STAFF)).toBe('unsupported')
    expect(outputs[0]!.carousel_copy).toEqual({ caption: 'Edited in Mission Control.' })
  })

  it('still refuses a shape with nowhere to keep a caption', async () => {
    const outputs: Row[] = [{ id: PIECE, client_workspace_id: BRAND, content: { body: 'An article.' }, carousel_copy: null }]
    expect(await createPostItStore(fakeService({ content_outputs: outputs })).saveCaption!(BRAND, post(), 'New.', STAFF)).toBe('unsupported')
  })

  it("does not write over words that changed after they were read", async () => {
    const outputs: Row[] = [{ id: PIECE, client_workspace_id: BRAND, content: { kind: VIDEO_CAROUSEL_KIND, text: 'Read.' } }]
    const service = fakeService({ content_outputs: outputs }, {
      beforeUpdate: () => { (outputs[0]!.content as Row).text = 'Edited in Mission Control.' },
    })
    expect(await createPostItStore(service).saveCaption!(BRAND, post(), 'From chat.', STAFF)).toBe('unsupported')
    expect((outputs[0]!.content as Row).text).toBe('Edited in Mission Control.')
  })

  it("saves a mirrored ad's caption on that ad's post draft, only inside the brand", async () => {
    const mirror = { kind: 'agent_media', source_table: 'ai_video_generations', source_generation_id: VIDEO }
    const drafts: Row[] = []
    const tables = {
      content_outputs: [{ id: PIECE, client_workspace_id: BRAND, content: mirror }],
      ai_video_generations: [{ id: VIDEO, publisher_id: OWNER, client_workspace_id: BRAND, options: {} }],
      creator_video_social_drafts: drafts,
    }
    const store = createPostItStore(fakeService(tables))
    expect(await store.saveCaption!(BRAND, post(), 'Matcha, slowly.', STAFF)).toBe('saved')
    expect(drafts).toEqual([expect.objectContaining({ generation_id: VIDEO, publisher_id: OWNER, caption: 'Matcha, slowly.' })])
    expect(tables.content_outputs[0]!.content).toBe(mirror)

    expect(await store.saveCaption!(OTHER_BRAND, post(), 'Elsewhere.', STAFF)).toBe('unsupported')
    expect(drafts[0]!.caption).toBe('Matcha, slowly.')
  })

  it("saves an ad video's caption on its post draft, only inside the brand", async () => {
    const drafts: Row[] = []
    const store = createPostItStore(fakeService({
      ai_video_generations: [{ id: VIDEO, publisher_id: OWNER, client_workspace_id: BRAND, options: {} }],
      creator_video_social_drafts: drafts,
    }))
    expect(await store.saveCaption!(OTHER_BRAND, post({ id: VIDEO, kind: 'ad_video' }), 'No.', STAFF)).toBe('unsupported')
    expect(drafts).toEqual([])
    expect(await store.saveCaption!(BRAND, post({ id: VIDEO, kind: 'ad_video' }), 'Yes.', STAFF)).toBe('saved')
    expect(drafts[0]!.caption).toBe('Yes.')
  })
})
