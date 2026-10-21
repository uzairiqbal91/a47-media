/**
 * ENG-1503 — the clips the day's hunt watched, for the card's picker: Instagram and TikTok only, the
 * ones that fit first (best first), stills signed for an hour, nothing still being watched.
 */
import { describe, expect, it, vi } from 'vitest'

import { loadTodayClips } from '../today-view'

const BASE = 'https://proj.supabase.co/storage/v1/object/public'

function fake(rows: Array<Record<string, unknown>>) {
  const calls: Array<[string, unknown]> = []
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn((column: string, value: unknown) => { calls.push([column, value]); return query }),
    in: vi.fn((column: string, values: unknown) => { calls.push([column, values]); return query }),
    then: (resolve: (value: { data: unknown; error: null }) => void) => resolve({ data: rows, error: null }),
  }
  const createSignedUrls = vi.fn(async (paths: string[]) => ({ data: paths.map((path) => ({ path, signedUrl: `https://signed/${path}`, error: null })), error: null }))
  const client = { from: vi.fn(() => query), storage: { from: vi.fn(() => ({ createSignedUrls })) } }
  return { client: client as never, calls }
}

describe('ENG-1503 — the day\'s watched clips', () => {
  it('asks only for this plan\'s watched Instagram and TikTok clips, fitting ones first, stills signed', async () => {
    const { client, calls } = fake([
      { id: 'a', status: 'unfit', platform: 'instagram', post_url: 'https://www.instagram.com/p/a/', account: '@a', duration_seconds: 40, source_seconds: null, thumbnail_url: null, fit: { fits: false, score: 3, reason: 'Off-brand.' }, reason: null },
      { id: 'b', status: 'not_chosen', platform: 'tiktok', post_url: 'https://www.tiktok.com/@b/video/1', account: '@b', duration_seconds: 50, source_seconds: 46, thumbnail_url: `${BASE}/ai_videos/u/vet-thumb-b.jpg`, fit: { fits: true, score: 6, reason: 'Fine.' }, reason: null },
      { id: 'c', status: 'chosen', platform: 'instagram', post_url: 'https://www.instagram.com/p/c/', account: '@c', duration_seconds: 9, source_seconds: 8.6, thumbnail_url: `${BASE}/ai_videos/u/vet-thumb-c.jpg`, fit: { fits: true, score: 8, reason: 'Strong.' }, reason: null },
    ])
    const clips = await loadTodayClips(client, 'plan-1')
    expect(calls).toEqual([
      ['plan_id', 'plan-1'],
      ['status', ['fit', 'unfit', 'chosen', 'not_chosen']],
      ['platform', ['instagram', 'tiktok']],
    ])
    expect(clips.map((clip) => clip.candidateId)).toEqual(['c', 'b', 'a'])
    expect(clips[0]).toEqual({ candidateId: 'c', account: '@c', platform: 'instagram', postUrl: 'https://www.instagram.com/p/c/', seconds: 8.6, thumbnailUrl: 'https://signed/u/vet-thumb-c.jpg', fits: true, reason: 'Strong.' })
    expect(clips[2]).toMatchObject({ fits: false, thumbnailUrl: null, reason: 'Off-brand.', seconds: 40 })
  })
})
