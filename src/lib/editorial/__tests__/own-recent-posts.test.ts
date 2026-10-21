/**
 * ENG-1504 (D2) — the repeat gate also sees what the brand posted on its own Instagram outside the
 * Workbench: the connected posting account, else the end card's handle; nothing on any failure.
 */
import { describe, expect, it, vi } from 'vitest'

import { readOwnRecentPosts } from '../morning-pack-loader'
import { FakeSupabase, fakeClient } from './fake-supabase'

const SINK = { service: {} as never, workspaceId: 'ws-1', actorUserId: 'u-1' }
const ok = (captions: string[]) => vi.fn(async () => ({ status: 'ok' as const, windowHours: 48, posts: captions.map((caption, i) => ({ caption, url: `https://www.instagram.com/p/${i}/` })) }))

describe('readOwnRecentPosts', () => {
  it('reads the connected account\'s last 48 hours and names each post for the gate', async () => {
    const db = new FakeSupabase({ social_connections: [{ client_workspace_id: 'ws-1', platform: 'instagram', connected: true, platform_username: 'a47news' }] })
    const read = ok(['Heavy rain floods   Al Quoz roads this morning', ''])
    const lines = await readOwnRecentPosts(fakeClient(db), 'ws-1', SINK, read as never)
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ handle: 'a47news', windowHours: 48 }), SINK)
    expect(lines).toEqual(['Posted on our own Instagram (@a47news): Heavy rain floods Al Quoz roads this morning'])
  })

  it('reads only the connected posting account: never a handle typed elsewhere (the end card\'s)', async () => {
    const db = new FakeSupabase({ client_workspaces: [{ id: 'ws-1', brand_kit_id: 'kit-1' }], brand_kits: [{ id: 'kit-1', end_card_handle: '@aurum.media' }] })
    const read = ok(['IPO week ahead'])
    expect(await readOwnRecentPosts(fakeClient(db), 'ws-1', SINK, read as never)).toEqual([])
    expect(read).not.toHaveBeenCalled()
  })

  it('a slow read is given up on: the morning is never held up', async () => {
    const db = new FakeSupabase({ social_connections: [{ client_workspace_id: 'ws-1', platform: 'instagram', connected: true, platform_username: 'a47news' }] })
    const never = vi.fn(() => new Promise(() => undefined))
    expect(await readOwnRecentPosts(fakeClient(db), 'ws-1', SINK, never as never, 20)).toEqual([])
  })

  it('a read that fails or throws adds nothing', async () => {
    const db = new FakeSupabase({ social_connections: [{ client_workspace_id: 'ws-1', platform: 'instagram', connected: true, platform_username: 'a47news' }] })
    expect(await readOwnRecentPosts(fakeClient(db), 'ws-1', SINK, vi.fn(async () => ({ status: 'not_configured', posts: [], windowHours: 48 })) as never)).toEqual([])
    expect(await readOwnRecentPosts(fakeClient(db), 'ws-1', SINK, vi.fn(async () => { throw new Error('apify down') }) as never)).toEqual([])
  })
})
