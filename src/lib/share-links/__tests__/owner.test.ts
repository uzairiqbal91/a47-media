import { describe, expect, it } from 'vitest'
import { readShareState, shareRefusalMessage, shareTargetFrom, turnShareLinkOff, turnShareLinkOn } from '../owner'
import { fakeService } from './fake-service'

const ALICE = '11111111-1111-4111-8111-111111111111'
const BOB = '22222222-2222-4222-8222-222222222222'
const VIDEO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VIDEO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const LINK_A = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'

function world() {
  const svc = fakeService({
    ai_video_generations: [
      { id: VIDEO_A, publisher_id: ALICE, status: 'completed', storage_provider: 'supabase', storage_path: `${ALICE}/a.mp4`, video_url: null },
      { id: VIDEO_B, publisher_id: BOB, status: 'completed', storage_provider: 'supabase', storage_path: `${BOB}/b.mp4`, video_url: null },
    ],
    ai_image_generations: [],
    share_links: [{ id: LINK_A, owner_id: ALICE, video_id: VIDEO_A, image_id: null, code: 'AAAAAAAAAAAAAAAAAAAAAA', created_at: '2026-11-28T00:00:00Z', expires_at: null, disabled_at: null }],
  })
  const calls: Array<Record<string, unknown>> = []
  svc.rpc = (fn, args) => {
    calls.push({ fn, ...args })
    return { data: [{ outcome: 'created', link_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', link_code: args.p_code, link_created_at: '2026-11-28T01:00:00Z' }], error: null }
  }
  return { svc, calls }
}

describe('shareTargetFrom', () => {
  it('takes exactly one UUID', () => {
    expect(shareTargetFrom({ videoId: VIDEO_A })).toEqual({ kind: 'video', id: VIDEO_A })
    expect(shareTargetFrom({ imageId: VIDEO_A.toUpperCase() })).toEqual({ kind: 'image', id: VIDEO_A })
    for (const bad of [{}, { videoId: VIDEO_A, imageId: VIDEO_B }, { videoId: 'x' }, { videoId: 1 }, { imageId: `${VIDEO_A},${VIDEO_B}` }]) {
      expect(shareTargetFrom(bad)).toBeNull()
    }
  })
})

describe('the 200-live-links message', () => {
  it('says the limit and how to turn a link off', () => {
    const text = shareRefusalMessage('limit', 'video')
    expect(text).toContain('You have 200 live links, the most at once. Turn one off to share this video')
    expect(text).toContain('choose Share link, and switch off “Anyone with the link”')
    expect(shareRefusalMessage('limit', 'image')).toContain('to share this image')
  })
})

describe('turnShareLinkOn', () => {
  it('turns on the owner\'s own finished video with a fresh code', async () => {
    const { svc, calls } = world()
    const result = await turnShareLinkOn(svc.client, ALICE, { kind: 'video', id: VIDEO_A })
    expect(result.status).toBe('on')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ fn: 'share_link_turn_on', p_owner: ALICE, p_video_id: VIDEO_A, p_image_id: null })
    expect(calls[0].p_code).toMatch(/^[A-Za-z0-9_-]{22}$/)
    if (result.status === 'on') expect(result.link.path).toBe(`/s/${calls[0].p_code}`)
  })

  it('someone else\'s video is not found and nothing is written', async () => {
    const { svc, calls } = world()
    expect(await turnShareLinkOn(svc.client, ALICE, { kind: 'video', id: VIDEO_B })).toEqual({ status: 'not_found' })
    expect(calls).toEqual([])
  })

  it('refuses an unfinished video and an older clip not in our storage', async () => {
    const unfinished = world()
    unfinished.svc.tables.ai_video_generations[0].status = 'processing'
    expect(await turnShareLinkOn(unfinished.svc.client, ALICE, { kind: 'video', id: VIDEO_A })).toMatchObject({ status: 'refused', reason: 'not_ready' })

    const tos = world()
    tos.svc.tables.ai_video_generations[0].storage_provider = 'tos'
    expect(await turnShareLinkOn(tos.svc.client, ALICE, { kind: 'video', id: VIDEO_A })).toMatchObject({ status: 'refused', reason: 'not_in_storage' })
    expect([...unfinished.calls, ...tos.calls]).toEqual([])
  })

  it('at the limit, returns the message', async () => {
    const { svc } = world()
    svc.rpc = () => ({ data: [{ outcome: 'limit', link_id: null, link_code: null, link_created_at: null }], error: null })
    const result = await turnShareLinkOn(svc.client, ALICE, { kind: 'video', id: VIDEO_A })
    expect(result).toEqual({ status: 'refused', reason: 'limit', message: shareRefusalMessage('limit', 'video') })
  })
})

describe('refusals from the database', () => {
  it('a link staff took down cannot be turned on again', async () => {
    const { svc } = world()
    svc.rpc = () => ({ data: [{ outcome: 'blocked', link_id: null, link_code: null, link_created_at: null }], error: null })
    expect(await turnShareLinkOn(svc.client, ALICE, { kind: 'video', id: VIDEO_A })).toMatchObject({ status: 'refused', reason: 'blocked' })
  })
})

describe('turnShareLinkOff and readShareState', () => {
  it('counts live links as the limit does: not expired, not on a deleted picture', async () => {
    const { svc } = world()
    const IMG = '99999999-9999-4999-8999-999999999999'
    svc.tables.ai_image_generations.push({ id: IMG, publisher_id: ALICE, deleted_at: '2026-11-28T00:00:00Z' })
    svc.tables.share_links.push(
      { id: 'l2', owner_id: ALICE, video_id: null, image_id: IMG, code: 'IIIIIIIIIIIIIIIIIIIIII', created_at: 'x', expires_at: null, disabled_at: null },
      { id: 'l3', owner_id: ALICE, video_id: VIDEO_B, image_id: null, code: 'EEEEEEEEEEEEEEEEEEEEEE', created_at: 'x', expires_at: '2000-01-01T00:00:00Z', disabled_at: null },
    )
    expect((await readShareState(svc.client, ALICE, { kind: 'video', id: VIDEO_A })).liveCount).toBe(1)
    expect((await readShareState(svc.client, ALICE, { kind: 'image', id: IMG })).link).toBeNull()
  })

  it('only the owner turns a link off; the row stays, disabled', async () => {
    const { svc } = world()
    expect(await turnShareLinkOff(svc.client, BOB, LINK_A)).toBe('not_found')
    expect(svc.tables.share_links[0].disabled_at).toBeNull()

    expect(await turnShareLinkOff(svc.client, ALICE, LINK_A)).toBe('off')
    expect(svc.tables.share_links).toHaveLength(1)
    expect(svc.tables.share_links[0]).toMatchObject({ disabled_by: ALICE, disabled_reason: 'owner' })
    expect(await turnShareLinkOff(svc.client, ALICE, LINK_A)).toBe('off')
    expect(await turnShareLinkOff(svc.client, ALICE, 'not-a-uuid')).toBe('not_found')
  })

  it('reads the live link of the owner\'s item only', async () => {
    const { svc } = world()
    expect((await readShareState(svc.client, ALICE, { kind: 'video', id: VIDEO_A })).link?.path).toBe('/s/AAAAAAAAAAAAAAAAAAAAAA')
    expect((await readShareState(svc.client, BOB, { kind: 'video', id: VIDEO_A })).link).toBeNull()
    await turnShareLinkOff(svc.client, ALICE, LINK_A)
    expect((await readShareState(svc.client, ALICE, { kind: 'video', id: VIDEO_A })).link).toBeNull()
  })
})
