/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  adCaptionFromOptions,
  adPostCaption,
  mirroredAdGenerationId,
  saveAdPostCaption,
} from '@/lib/social/ad-post-caption'

const VIDEO = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const BRAND = '33333333-3333-4333-8333-333333333333'
const OTHER_BRAND = '44444444-4444-4444-8444-444444444444'

const ADS = {
  adCaptions: {
    status: 'ready',
    beats: [
      { role: 'hook', text: 'Slow mornings.', startSec: 0, endSec: 3 },
      { role: 'cta', text: 'Shop now.', startSec: 3, endSec: 6 },
    ],
  },
}

type Row = Record<string, unknown>

/** Just enough of the Supabase client for these two tables. */
function fakeService(tables: { videos: Row[]; drafts: Row[]; automations?: Row[] }) {
  const pick = (name: string) => (name === 'ai_video_generations' ? tables.videos : name === 'automations' ? tables.automations ?? [] : tables.drafts)
  const client = {
    from(name: string) {
      const rows = pick(name)
      const filters: Array<(row: Row) => boolean> = []
      let patch: Row | null = null
      const query = {
        select() { return query },
        eq(column: string, value: unknown) { filters.push((row) => row[column] === value); return query },
        like(column: string, pattern: string) { filters.push((row) => String(row[column] ?? '').startsWith(pattern.replace('%', ''))); return query },
        in(column: string, values: unknown[]) { filters.push((row) => values.includes(row[column])); return query },
        update(next: Row) { patch = next; return query },
        upsert(next: Row, options: { ignoreDuplicates?: boolean }) {
          const existing = rows.find((row) => row.generation_id === next.generation_id)
          if (!existing) rows.push({ ...next })
          else if (!options.ignoreDuplicates) Object.assign(existing, next)
          return Promise.resolve({ data: null, error: null })
        },
        maybeSingle() {
          const found = rows.filter((row) => filters.every((fn) => fn(row)))
          return Promise.resolve({ data: found[0] ?? null, error: null })
        },
        then(resolve: (value: { data: Row[]; error: null }) => unknown) {
          const found = rows.filter((row) => filters.every((fn) => fn(row)))
          if (patch) for (const row of found) Object.assign(row, patch)
          return Promise.resolve({ data: found, error: null }).then(resolve)
        },
      }
      return query
    },
  }
  return client as unknown as SupabaseClient
}

describe('ENG-2213 — the caption an ad video posts with', () => {
  it("uses the ad's on-screen lines when nothing is saved", async () => {
    const service = fakeService({ videos: [{ id: VIDEO, publisher_id: OWNER, client_workspace_id: BRAND, options: ADS }], drafts: [] })
    expect(adCaptionFromOptions(ADS)).toBe('Slow mornings. Shop now.')
    expect(await adPostCaption(service, VIDEO)).toBe('Slow mornings. Shop now.')
  })

  it("saves a caption on a new post draft under the video's owner, then reads it back", async () => {
    const drafts: Row[] = []
    const service = fakeService({ videos: [{ id: VIDEO, publisher_id: OWNER, client_workspace_id: BRAND, options: ADS }], drafts })
    expect(await saveAdPostCaption(service, VIDEO, 'One bowl at a time.', BRAND)).toBe(true)
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ generation_id: VIDEO, publisher_id: OWNER, caption: 'One bowl at a time.', platforms: [] })
    expect(await adPostCaption(service, VIDEO)).toBe('One bowl at a time.')
  })

  it('ENG-2344: saving a caption clears the automation card\'s line about it, and no other line', async () => {
    const drafts: Row[] = [{ generation_id: VIDEO, publisher_id: OWNER, caption: '' }]
    const automations: Row[] = [
      { id: 'a', last_result_id: VIDEO, last_run_note: 'Post caption: not saved. It kept breaking the brief.' },
      { id: 'b', last_result_id: VIDEO, last_run_note: 'The video failed.' },
      { id: 'c', last_result_id: 'another-video', last_run_note: 'Post caption: not saved. It kept breaking the brief.' },
    ]
    const service = fakeService({ videos: [{ id: VIDEO, publisher_id: OWNER, client_workspace_id: BRAND, options: ADS }], drafts, automations })
    expect(await saveAdPostCaption(service, VIDEO, 'Grey mesh.', BRAND)).toBe(true)
    expect(automations.map((row) => row.last_run_note)).toEqual([null, 'The video failed.', 'Post caption: not saved. It kept breaking the brief.'])
  })

  it("keeps an existing draft's channels and cover, and changes only the caption", async () => {
    const drafts: Row[] = [{ generation_id: VIDEO, publisher_id: OWNER, caption: 'Old.', platforms: ['tiktok'], cover_seconds: 2 }]
    const service = fakeService({ videos: [{ id: VIDEO, publisher_id: OWNER, client_workspace_id: BRAND, options: ADS }], drafts })
    expect(await saveAdPostCaption(service, VIDEO, 'New.', BRAND)).toBe(true)
    expect(drafts).toEqual([expect.objectContaining({ caption: 'New.', platforms: ['tiktok'], cover_seconds: 2 })])
  })

  it("does nothing for a video that is not there, or is another brand's", async () => {
    const drafts: Row[] = []
    const other = fakeService({ videos: [{ id: VIDEO, publisher_id: OWNER, client_workspace_id: OTHER_BRAND, options: ADS }], drafts })
    expect(await saveAdPostCaption(other, VIDEO, 'New.', BRAND)).toBe(false)
    expect(drafts).toEqual([])
    const service = fakeService({ videos: [], drafts: [] })
    expect(await saveAdPostCaption(service, VIDEO, 'New.', BRAND)).toBe(false)
    expect(await adPostCaption(service, VIDEO)).toBe('')
  })

  it('finds the ad a Mission Control piece mirrors, and nothing else', () => {
    expect(mirroredAdGenerationId({ kind: 'agent_media', source_table: 'ai_video_generations', source_generation_id: VIDEO })).toBe(VIDEO)
    expect(mirroredAdGenerationId({ kind: 'agent_media', source_table: 'ai_image_generations', source_generation_id: VIDEO })).toBeNull()
    expect(mirroredAdGenerationId({ kind: 'clip_reel', text: 'x' })).toBeNull()
    expect(mirroredAdGenerationId('CAROUSEL_FORMAT')).toBeNull()
  })
})
