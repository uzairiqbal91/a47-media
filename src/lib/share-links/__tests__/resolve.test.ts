/**
 * ENG-2465: a share code opens its own item and nothing else. "Link A never opens video B."
 */
import { describe, expect, it } from 'vitest'
import { newShareCode } from '../code'
import { resolveShareLink, ShareLinkLookupError, SHARED_IMAGE_TTL_SECONDS, SHARED_VIDEO_TTL_SECONDS } from '../resolve'
import { fakeService } from './fake-service'

const ALICE = '11111111-1111-4111-8111-111111111111'
const BOB = '22222222-2222-4222-8222-222222222222'
const VIDEO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VIDEO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const VIDEO_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const IMAGE_A = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const CODE_A = 'AAAAAAAAAAAAAAAAAAAAAA'
const CODE_B = 'BBBBBBBBBBBBBBBBBBBBBB'
const CODE_C = 'CCCCCCCCCCCCCCCCCCCCCC'
const CODE_IMG = 'IIIIIIIIIIIIIIIIIIIIII'

function video(id: string, owner: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    publisher_id: owner,
    status: 'completed',
    storage_provider: 'supabase',
    storage_path: `${owner}/${id}.mp4`,
    video_url: null,
    duration_sec: 8,
    prompt: `secret prompt of ${id}`,
    model: 'seedance-2-0',
    ...extra,
  }
}

function link(code: string, owner: string, item: { video_id?: string; image_id?: string }, extra: Record<string, unknown> = {}) {
  return {
    code,
    owner_id: owner,
    video_id: item.video_id ?? null,
    image_id: item.image_id ?? null,
    access: 'anyone_with_link',
    allow_download: false,
    title: 'Made with A47',
    expires_at: null,
    disabled_at: null,
    ...extra,
  }
}

function world() {
  return fakeService({
    ai_video_generations: [video(VIDEO_A, ALICE), video(VIDEO_B, BOB), video(VIDEO_C, ALICE)],
    ai_image_generations: [{
      id: IMAGE_A, publisher_id: ALICE, status: 'completed', storage_path: `${ALICE}/${IMAGE_A}.png`, image_url: null, deleted_at: null, prompt: 'secret',
    }],
    share_links: [
      link(CODE_A, ALICE, { video_id: VIDEO_A }),
      link(CODE_B, BOB, { video_id: VIDEO_B }),
      link(CODE_C, ALICE, { video_id: VIDEO_C }),
      link(CODE_IMG, ALICE, { image_id: IMAGE_A }),
    ],
  })
}

describe('resolveShareLink: one link, one file', () => {
  it('link A opens video A and never video B', async () => {
    const svc = world()
    const item = await resolveShareLink(svc.client, CODE_A)
    expect(item?.kind).toBe('video')
    expect(item?.fileUrl).toContain(`${ALICE}/${VIDEO_A}.mp4`)
    expect(item?.fileUrl).not.toContain(VIDEO_B)
    expect(svc.signed).toEqual([{ bucket: 'ai_videos', path: `${ALICE}/${VIDEO_A}.mp4`, ttl: SHARED_VIDEO_TTL_SECONDS }])
  })

  it('every code signs exactly its own item, even for the same owner', async () => {
    const expected: Record<string, string> = {
      [CODE_A]: `${ALICE}/${VIDEO_A}.mp4`,
      [CODE_B]: `${BOB}/${VIDEO_B}.mp4`,
      [CODE_C]: `${ALICE}/${VIDEO_C}.mp4`,
      [CODE_IMG]: `${ALICE}/${IMAGE_A}.png`,
    }
    for (const [code, path] of Object.entries(expected)) {
      const svc = world()
      await resolveShareLink(svc.client, code)
      expect(svc.signed.map((s) => s.path)).toEqual([path])
    }
  })

  it('a link whose row names video B but belongs to another owner opens nothing', async () => {
    const svc = world()
    svc.tables.share_links.push(link('XXXXXXXXXXXXXXXXXXXXXX', ALICE, { video_id: VIDEO_B }))
    expect(await resolveShareLink(svc.client, 'XXXXXXXXXXXXXXXXXXXXXX')).toBeNull()
    expect(svc.signed).toEqual([])
  })

  it('refuses tampered codes, ids and paths without signing anything', async () => {
    const svc = world()
    const tampered = [
      `${CODE_A.slice(0, -1)}B`, CODE_A.toLowerCase(), `${CODE_A}A`, CODE_A.slice(1), VIDEO_A, VIDEO_B,
      `${ALICE}/${VIDEO_B}.mp4`, '../ai_videos/x', '', null, undefined, 42, { code: CODE_A }, [CODE_A],
      newShareCode(),
    ]
    for (const code of tampered) expect(await resolveShareLink(svc.client, code)).toBeNull()
    expect(svc.signed).toEqual([])
  })

  it('a file outside the owner\'s folder is never signed', async () => {
    for (const storage_path of [`${BOB}/${VIDEO_B}.mp4`, `${ALICE}/../${BOB}/${VIDEO_B}.mp4`, `${ALICE}/%2e%2e/${BOB}/x.mp4`]) {
      const svc = world()
      Object.assign(svc.tables.ai_video_generations[0], { storage_path })
      expect(await resolveShareLink(svc.client, CODE_A)).toBeNull()
      expect(svc.signed).toEqual([])
    }
  })

  it('off, reset, staff-disabled and expired links all open nothing', async () => {
    const past = new Date(Date.now() - 1000).toISOString()
    for (const extra of [
      { disabled_at: past, disabled_reason: 'owner' },
      { disabled_at: past, disabled_reason: 'reset' },
      { disabled_at: past, disabled_reason: 'staff' },
      { expires_at: past },
      { access: 'something_else' },
    ]) {
      const svc = world()
      Object.assign(svc.tables.share_links[0], extra)
      expect(await resolveShareLink(svc.client, CODE_A)).toBeNull()
      expect(svc.signed).toEqual([])
    }
  })

  it('a future expiry still opens', async () => {
    const svc = world()
    Object.assign(svc.tables.share_links[0], { expires_at: new Date(Date.now() + 60_000).toISOString() })
    expect(await resolveShareLink(svc.client, CODE_A)).not.toBeNull()
  })

  it('unfinished, stored-elsewhere (TOS) and removed videos open nothing', async () => {
    for (const change of [{ status: 'processing' }, { status: 'failed' }, { storage_provider: 'tos' }, { storage_path: null, video_url: 'https://tos.example/x.mp4' }]) {
      const svc = world()
      Object.assign(svc.tables.ai_video_generations[0], change)
      expect(await resolveShareLink(svc.client, CODE_A)).toBeNull()
    }
    const svc = world()
    svc.tables.ai_video_generations.splice(0, 1)
    expect(await resolveShareLink(svc.client, CODE_A)).toBeNull()
  })

  it('a deleted picture opens nothing; a live one is signed for 5 minutes', async () => {
    const live = world()
    const item = await resolveShareLink(live.client, CODE_IMG)
    expect(item?.kind).toBe('image')
    expect(live.signed).toEqual([{ bucket: 'ai-generated-images', path: `${ALICE}/${IMAGE_A}.png`, ttl: SHARED_IMAGE_TTL_SECONDS }])

    const deleted = world()
    Object.assign(deleted.tables.ai_image_generations[0], { deleted_at: new Date().toISOString() })
    expect(await resolveShareLink(deleted.client, CODE_IMG)).toBeNull()
    expect(deleted.signed).toEqual([])
  })

  it('returns only the allowed fields and never reads the prompt, model or owner', async () => {
    const svc = world()
    const item = await resolveShareLink(svc.client, CODE_A, new Date('2026-11-28T00:00:00Z'))
    expect(Object.keys(item ?? {}).sort()).toEqual(['allowDownload', 'durationSec', 'fileExpiresAt', 'fileUrl', 'kind', 'title'])
    expect(item).toMatchObject({ title: 'Made with A47', allowDownload: false, durationSec: 8, fileExpiresAt: '2026-11-28T00:10:00.000Z' })
    expect(JSON.stringify(item)).not.toMatch(/secret|seedance/)
    // The owner's id is in no field. It is in the signed file's own address (`{owner}/{file}`), as
    // with every signed Studio file; hiding that needs a copy or a proxy (open question, ENG-2465).
    const { fileUrl, ...fields } = item!
    expect(JSON.stringify(fields)).not.toContain(ALICE)
    expect(new URL(fileUrl).pathname).toBe(`/sign/ai_videos/${ALICE}/${VIDEO_A}.mp4`)
    for (const { columns } of svc.selects) expect(columns).not.toMatch(/prompt|model|options|email/)
  })

  it('a file missing from storage opens nothing; storage being down is an error', async () => {
    const missing = world()
    missing.missing.add(`${ALICE}/${VIDEO_A}.mp4`)
    expect(await resolveShareLink(missing.client, CODE_A)).toBeNull()

    const down = world()
    down.failSigning = true
    await expect(resolveShareLink(down.client, CODE_A)).rejects.toBeInstanceOf(ShareLinkLookupError)
  })

  it('a database error is an error, not "unavailable"', async () => {
    const svc = world()
    svc.failTable = 'share_links'
    await expect(resolveShareLink(svc.client, CODE_A)).rejects.toBeInstanceOf(ShareLinkLookupError)
  })
})

describe('newShareCode', () => {
  it('is 22 base64url characters and different every time', () => {
    const codes = new Set(Array.from({ length: 200 }, () => newShareCode()))
    expect(codes.size).toBe(200)
    for (const code of codes) expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/)
  })
})
