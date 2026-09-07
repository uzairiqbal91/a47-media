/**
 * ENG-566 — the video bucket is deliberately NOT own-reference storage.
 *
 * The separation is the whole safety property: `reference_images`, the brand-kit promote route and
 * the image re-host all trust `resolveWorkspaceReference`, and all three assume raster bytes. If a
 * 200 MB MP4 could pass that guard, each of them would be wrong at once and silently. These tests
 * pin the boundary in both directions — a video is refused where images are expected, an image is
 * refused where a video is expected — and the workspace prefix still decides tenancy in both.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  TRANSIENT_ATTACHMENT_BUCKET,
  TRANSIENT_VIDEO_BUCKET,
  isVideoAttachmentPath,
  resolveChatAttachmentReference,
  resolveWorkspaceReference,
  resolveWorkspaceVideoReference,
} from '../workspace-references'
import { bucketOfReference } from '../storage-buckets'
import { BRAND_KIT_BUCKET } from '@/lib/ingest/mirror-images'

const SUPABASE = 'https://projectref.supabase.co'
const WS = '11111111-1111-1111-1111-111111111111'
const SIBLING = '22222222-2222-2222-2222-222222222222'
const uuid = '9f3b2c1d-0000-4000-8000-abcdefabcdef'

const videoPath = `${TRANSIENT_VIDEO_BUCKET}/${WS}/${uuid}.mp4`
const imagePath = `${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/${uuid}.png`
const siblingVideo = `${TRANSIENT_VIDEO_BUCKET}/${SIBLING}/${uuid}.mp4`

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
})
afterEach(() => {
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
})

describe('the reference-image guard still admits only images', () => {
  it('REFUSES a video path — this is what keeps an MP4 out of reference_images', () => {
    expect(resolveWorkspaceReference(videoPath, WS)).toEqual({ ok: false, reason: 'not_own_storage' })
  })

  it('still admits the image buckets exactly as before', () => {
    expect(resolveWorkspaceReference(imagePath, WS)).toMatchObject({ ok: true })
    expect(resolveWorkspaceReference(`${BRAND_KIT_BUCKET}/${WS}/kit-9/abc.jpg`, WS)).toMatchObject({ ok: true })
  })
})

describe('resolveWorkspaceVideoReference — video only, and only this workspace', () => {
  it('admits a video in this workspace, normalized', () => {
    const r = resolveWorkspaceVideoReference(videoPath, WS)
    expect(r).toMatchObject({ ok: true, ref: { bucket: TRANSIENT_VIDEO_BUCKET, path: `${WS}/${uuid}.mp4` } })
  })

  it('refuses an IMAGE path, so watch_video can name read_attachment instead of failing vaguely', () => {
    expect(resolveWorkspaceVideoReference(imagePath, WS)).toEqual({ ok: false, reason: 'not_own_storage' })
    expect(resolveWorkspaceVideoReference(`${BRAND_KIT_BUCKET}/${WS}/kit-9/abc.jpg`, WS)).toEqual({
      ok: false,
      reason: 'not_own_storage',
    })
  })

  it('refuses a SIBLING workspace prefix — the tenant boundary is unchanged', () => {
    expect(resolveWorkspaceVideoReference(siblingVideo, WS)).toEqual({ ok: false, reason: 'wrong_workspace' })
  })

  it('refuses traversal and junk', () => {
    expect(resolveWorkspaceVideoReference(`${TRANSIENT_VIDEO_BUCKET}/${WS}/../${SIBLING}/x.mp4`, WS).ok).toBe(false)
    expect(resolveWorkspaceVideoReference('', WS)).toEqual({ ok: false, reason: 'malformed' })
    expect(resolveWorkspaceVideoReference('https://evil.example/x.mp4', WS).ok).toBe(false)
  })

  it('accepts a signed storage URL for the video bucket, dropping its token', () => {
    const signed = `${SUPABASE}/storage/v1/object/sign/${TRANSIENT_VIDEO_BUCKET}/${WS}/${uuid}.mp4?token=abc.def`
    const r = resolveWorkspaceVideoReference(signed, WS)
    expect(r).toMatchObject({ ok: true, ref: { bucket: TRANSIENT_VIDEO_BUCKET, path: `${WS}/${uuid}.mp4` } })
    if (r.ok) expect(JSON.stringify(r.ref)).not.toContain('token')
  })
})

describe('resolveChatAttachmentReference — what may ride into a turn', () => {
  it('admits both kinds, still workspace-scoped', () => {
    expect(resolveChatAttachmentReference(videoPath, WS)).toMatchObject({ ok: true })
    expect(resolveChatAttachmentReference(imagePath, WS)).toMatchObject({ ok: true })
    expect(resolveChatAttachmentReference(siblingVideo, WS)).toEqual({ ok: false, reason: 'wrong_workspace' })
  })

  it('admits nothing outside our buckets', () => {
    expect(resolveChatAttachmentReference(`some-other-bucket/${WS}/x.mp4`, WS).ok).toBe(false)
  })
})

describe('isVideoAttachmentPath — the question the client composer and the manifest ask', () => {
  it('is true only for the video bucket', () => {
    expect(isVideoAttachmentPath(videoPath)).toBe(true)
    expect(isVideoAttachmentPath(imagePath)).toBe(false)
    expect(isVideoAttachmentPath(`${BRAND_KIT_BUCKET}/${WS}/a.png`)).toBe(false)
  })

  it('works on a storage URL as well as the normalized pair, and never throws', () => {
    expect(isVideoAttachmentPath(`${SUPABASE}/storage/v1/object/sign/${TRANSIENT_VIDEO_BUCKET}/${WS}/${uuid}.mp4?token=x`)).toBe(true)
    expect(isVideoAttachmentPath(`${SUPABASE}/storage/v1/object/public/${TRANSIENT_ATTACHMENT_BUCKET}/${WS}/a.png`)).toBe(false)
    expect(isVideoAttachmentPath('')).toBe(false)
    expect(isVideoAttachmentPath('not a path')).toBe(false)
    expect(isVideoAttachmentPath('http://[bad')).toBe(false)
  })

  it('answers WITHOUT the env set — the composer runs in a browser with no Supabase host to check', () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    expect(isVideoAttachmentPath(videoPath)).toBe(true)
    expect(bucketOfReference(imagePath)).toBe(TRANSIENT_ATTACHMENT_BUCKET)
  })
})
