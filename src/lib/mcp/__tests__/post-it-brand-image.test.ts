/**
 * @vitest-environment node
 *
 * ENG-2202 — post_it finds a brand picture (its piece), previews its one image, saves a caption on it,
 * and posts it through the publisher every piece uses (`publishContentOutputHeadless`, mocked here).
 */
import { describe, expect, it, vi } from 'vitest'
import { fakeDb, type Row } from '@/lib/social/__tests__/brand-image-fake-db'

const mocks = vi.hoisted(() => ({ publish: vi.fn() }))

vi.mock('@/lib/social/publish-headless', async (original) => ({
  ...(await original<typeof import('@/lib/social/publish-headless')>()),
  publishContentOutputHeadless: mocks.publish,
}))
vi.mock('@/lib/storage/studio-signed-playback', async (original) => ({
  ...(await original<typeof import('@/lib/storage/studio-signed-playback')>()),
  studioUrlForVendorFetch: vi.fn(async (url: string) => `${url}?token=signed`),
}))
vi.mock('@/lib/mcp/post-it-policy', async (original) => ({
  ...(await original<typeof import('@/lib/mcp/post-it-policy')>()),
  probeMediaUrl: vi.fn(async () => true),
}))

import { createPostItStore } from '@/lib/mcp/post-it-db'
import { preparePostMedia } from '@/lib/mcp/post-it-media'
import { publishReadyPost } from '@/lib/mcp/post-it-publish'

const BRAND = '11111111-1111-4111-8111-111111111111'
const IMAGE = '22222222-2222-4222-8222-222222222222'
const STAFF = '33333333-3333-4333-8333-333333333333'
const PICTURE_URL = 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/maker/img-1.png'

function tables(over: { piece?: Row; posts?: Row[] } = {}): Record<string, Row[]> {
  return {
    client_workspaces: [{ id: BRAND, name: 'Everflask' }],
    content_outputs: [{
      id: 'piece-1',
      run_id: 'run-1',
      client_workspace_id: BRAND,
      is_current: true,
      review_status: 'draft',
      created_at: '2026-11-23T10:00:00.000Z',
      content: { kind: 'agent_media', modality: 'image', source_table: 'ai_image_generations', source_generation_id: IMAGE, title: 'A bottle', text: 'Cold for 24 hours.' },
      generated_image_urls: [PICTURE_URL],
      hero_image: null,
      ...over.piece,
    }],
    content_output_posts: over.posts ?? [],
    runs: [{ id: 'run-1', publisher_id: 'maker', client_workspace_id: BRAND, status: 'completed', automation_id: null }],
  }
}

describe('post_it and a brand picture', () => {
  it('lists it with its caption and its one picture', async () => {
    const store = createPostItStore(fakeDb(tables()).client)
    const queue = await store.readyPosts(BRAND)
    expect(queue.posts).toEqual([expect.objectContaining({
      id: 'piece-1', kind: 'content_output', brandName: 'Everflask', caption: 'Cold for 24 hours.', mediaUrls: [PICTURE_URL], mediaKind: 'image',
    })])
    expect(await store.loadPost(BRAND, 'piece-1')).toMatchObject({ id: 'piece-1', version: queue.posts[0]!.version })
  })

  it('leaves out a picture already posting or posted to Instagram, and one already approved elsewhere', async () => {
    const posting = createPostItStore(fakeDb(tables({ posts: [{ content_output_id: 'piece-1', platform: 'instagram', status: 'uploading' }] })).client)
    expect((await posting.readyPosts(BRAND)).posts).toEqual([])
    const approved = createPostItStore(fakeDb(tables({ piece: { review_status: 'approved' } })).client)
    expect((await approved.readyPosts(BRAND)).posts).toEqual([])
  })

  it('previews the picture straight away: it is a finished file, never rendered', async () => {
    const db = fakeDb(tables())
    const [post] = (await createPostItStore(db.client).readyPosts(BRAND)).posts
    const prepared = await preparePostMedia(db.client, post!, Date.now())
    expect(prepared).toEqual({ ok: true, displayUrls: [`${PICTURE_URL}?token=signed`], canonicalUrls: [PICTURE_URL], notes: [] })
  })

  it('never signs a picture of somebody else (ENG-2367)', async () => {
    const other = 'https://proj.supabase.co/storage/v1/object/public/ai-generated-images/somebody-else/secret.png'
    const db = fakeDb(tables({ piece: { generated_image_urls: [other] } }))
    const [post] = (await createPostItStore(db.client).readyPosts(BRAND)).posts
    expect(await preparePostMedia(db.client, post!, Date.now())).toMatchObject({ ok: false })
  })

  it('saves a caption from the chat on the piece', async () => {
    const db = fakeDb(tables())
    const store = createPostItStore(db.client)
    const [post] = (await store.readyPosts(BRAND)).posts
    expect(await store.saveCaption!(BRAND, post!, 'Two for one this week.', STAFF)).toBe('saved')
    expect((db.tables.content_outputs![0]!.content as Row).text).toBe('Two for one this week.')
  })

  it('posts it through the piece publisher, after recording the approval', async () => {
    const db = fakeDb(tables())
    mocks.publish.mockImplementation(async () => {
      db.tables.content_output_posts!.push({ content_output_id: 'piece-1', platform: 'instagram', status: 'uploading', url: null, error_message: null, external_id: 'ext-1', created_at: '2026-11-23T10:01:00Z' })
      return { ok: true, status: 'uploading', postRowId: 'p1', externalId: 'ext-1', sourcesOmitted: false }
    })
    const [post] = (await createPostItStore(db.client).readyPosts(BRAND)).posts
    const settled = await publishReadyPost({ service: db.client, post: post!, workspaceId: BRAND, actorUserId: STAFF, accountId: 'acc-1', machineActor: false })
    expect(mocks.publish).toHaveBeenCalledWith(db.client, expect.objectContaining({
      contentOutputId: 'piece-1', workspaceId: BRAND, platform: 'instagram', actorUserId: STAFF, reason: { kind: 'operator' },
      // ENG-2325 — refused when the caption it would post is no longer the previewed one.
      expectedCaption: post!.caption,
    }))
    expect(db.tables.content_outputs![0]).toMatchObject({ review_status: 'approved', reviewed_by: STAFF })
    // Still uploading: the poll settles it, as for any piece.
    expect(settled).toEqual({ kind: 'not_confirmed', sent: true })
  })

  it('leaves an upload with no provider id not confirmed', async () => {
    const db = fakeDb(tables())
    mocks.publish.mockImplementation(async () => {
      db.tables.content_output_posts!.push({
        content_output_id: 'piece-1',
        platform: 'instagram',
        status: 'uploading',
        url: null,
        error_message: null,
        created_at: '2026-11-23T10:01:00Z',
      })
      return { ok: true, status: 'uploading', postRowId: 'p1', externalId: null, sourcesOmitted: false }
    })
    const [post] = (await createPostItStore(db.client).readyPosts(BRAND)).posts
    const settled = await publishReadyPost({ service: db.client, post: post!, workspaceId: BRAND, actorUserId: STAFF, accountId: 'acc-1', machineActor: false })
    expect(settled).toEqual({ kind: 'not_confirmed' })
  })

  it('ENG-2317: another try in flight is not confirmed, even when the row keeps an earlier attempt\'s id', async () => {
    const db = fakeDb(tables({ posts: [{ content_output_id: 'piece-1', platform: 'instagram', status: 'failed', url: null, error_message: null, external_id: 'old-1', created_at: '2026-11-23T10:00:00Z' }] }))
    mocks.publish.mockImplementation(async () => {
      db.tables.content_output_posts![0]!.status = 'uploading'
      return { ok: false, submitted: 'no', refusal: { code: 'already_in_flight', reason: 'busy' } }
    })
    const settled = await publishReadyPost({ service: db.client, post: { id: 'piece-1', kind: 'content_output', caption: 'x', mediaUrls: [PICTURE_URL] } as never, workspaceId: BRAND, actorUserId: STAFF, accountId: 'acc-1', machineActor: false })
    expect(settled).toEqual({ kind: 'not_confirmed' })
  })

  it('recalls a picture after it left the queue, and a reel that already posted', async () => {
    const approved = fakeDb(tables({ piece: { review_status: 'approved' } }))
    const pictures = createPostItStore(approved.client)
    expect(await pictures.loadPost(BRAND, 'piece-1')).toBeNull()
    expect(await pictures.recallPost({ workspaceId: BRAND, targetKind: 'content_output', targetId: 'piece-1' })).toMatchObject({
      brandName: 'Everflask',
      caption: 'Cold for 24 hours.',
      mediaKind: 'image',
    })

    const reelId = '44444444-4444-4444-8444-444444444444'
    const posted = fakeDb({
      client_workspaces: [{ id: BRAND, name: 'Slow Green' }],
      ai_video_generations: [{
        id: reelId,
        client_workspace_id: BRAND,
        status: 'completed',
        video_url: 'https://cdn.example.com/reel.mp4',
        options: {},
      }],
      creator_video_social_posts: [{ generation_id: reelId, platform: 'instagram', status: 'completed' }],
      creator_video_social_drafts: [{ generation_id: reelId, caption: 'One reel.' }],
    })
    const reels = createPostItStore(posted.client)
    expect(await reels.loadPost(BRAND, reelId)).toBeNull()
    expect(await reels.recallPost({ workspaceId: BRAND, targetKind: 'ad_video', targetId: reelId })).toMatchObject({
      brandName: 'Slow Green',
      caption: 'One reel.',
      mediaKind: 'video',
    })
  })
})
