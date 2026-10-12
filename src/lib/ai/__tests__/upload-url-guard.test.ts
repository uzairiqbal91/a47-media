import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  isOwnAiImageReferenceUrl,
  isOwnStudioImageReferenceUrl,
  isOwnSupabaseUpload,
  ownAiImageStoragePath,
  ownAiVideoStoragePath,
} from '@/lib/ai/upload-url-guard'

/**
 * isOwnSupabaseUpload is a security boundary: it decides whether a user-supplied URL handed to
 * a Gemini video generation is the caller's OWN Supabase upload, before we server-side fetch it.
 * A bypass = cross-user file access / SSRF. These tests pin the stated threat model — cross-user
 * paths, literal AND percent-encoded traversal, foreign origins, userinfo, and non-https are all
 * rejected, and only the exact `{userId}/uploads/` prefix on the pinned origin passes.
 */
describe('isOwnSupabaseUpload', () => {
  const SUPA = 'https://proj.supabase.co'
  const ME = 'user-123'
  const base = `${SUPA}/storage/v1/object/public/ai_videos`
  const prevEnv = process.env.NEXT_PUBLIC_SUPABASE_URL

  beforeAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = SUPA })
  afterAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = prevEnv })

  it('accepts the caller’s own upload path', () => {
    expect(isOwnSupabaseUpload(`${base}/${ME}/uploads/clip.mp4`, ME)).toBe(true)
    expect(isOwnSupabaseUpload(
      `${SUPA}/storage/v1/object/sign/ai_videos/${ME}/uploads/clip.mp4?token=secret`,
      ME,
    )).toBe(true)
  })

  it('returns the decoded exact path without query strings', () => {
    expect(ownAiVideoStoragePath(`${base}/${ME}/uploads/photo%20one.png?download=1#preview`, ME))
      .toBe(`${ME}/uploads/photo one.png`)
  })

  it.each([
    `${base}/${ME}/uploads/`,
    `${base}/${ME}/uploads/folder/`,
    `${base}/${ME}-other/uploads/clip.mp4`,
    `${base}/${ME}/uploads/%252e%252e/clip.mp4`,
    `${base}/${ME}/uploads/%255cclip.mp4`,
    `${base}/${ME}/uploads/%00clip.mp4`,
    `${base}/${ME}/uploads/clip%3ffake.mp4`,
    `${base}/${ME}/uploads/clip%23fake.mp4`,
    `${base}/${ME}/uploads/./clip.mp4`,
    `${base}/victim/../${ME}/uploads/clip.mp4`,
    `${base}/${ME}/uploads/%ZZ.mp4`,
    `https://proj.supabase.co.evil.test/storage/v1/object/public/ai_videos/${ME}/uploads/clip.mp4`,
  ])('rejects ambiguous or non-object path %s in both guards', url => {
    expect(ownAiVideoStoragePath(url, ME)).toBeNull()
    expect(isOwnSupabaseUpload(url, ME)).toBe(false)
  })

  it.each(['', '../victim', 'user/123', 'user\\123'])('rejects invalid owner %s', owner => {
    expect(ownAiVideoStoragePath(`${base}/${owner}/uploads/clip.mp4`, owner)).toBeNull()
  })

  it('rejects another user’s upload path (cross-user access)', () => {
    expect(isOwnSupabaseUpload(`${base}/victim-999/uploads/clip.mp4`, ME)).toBe(false)
  })

  it('rejects percent-encoded traversal that fetch() would normalize into another path', () => {
    expect(isOwnSupabaseUpload(`${base}/${ME}/uploads/%2e%2e/%2e%2e/victim-999/uploads/x.mp4`, ME)).toBe(false)
  })

  it('rejects literal ../ traversal escaping the caller’s prefix', () => {
    // URL parsing normalizes the dot-segments to victim's path, which fails the prefix check.
    expect(isOwnSupabaseUpload(`${base}/${ME}/uploads/../../victim-999/uploads/x.mp4`, ME)).toBe(false)
  })

  it('rejects a foreign origin even with a correct-looking path', () => {
    expect(isOwnSupabaseUpload(`https://evil.example.com/storage/v1/object/public/ai_videos/${ME}/uploads/x.mp4`, ME)).toBe(false)
  })

  it('rejects embedded userinfo (credential-in-URL origin spoof)', () => {
    expect(isOwnSupabaseUpload(`https://${ME}:pw@proj.supabase.co/storage/v1/object/public/ai_videos/${ME}/uploads/x.mp4`, ME)).toBe(false)
  })

  it('rejects non-https schemes', () => {
    expect(isOwnSupabaseUpload(`http://proj.supabase.co/storage/v1/object/public/ai_videos/${ME}/uploads/x.mp4`, ME)).toBe(false)
  })

  it('rejects a path outside the uploads/ folder (e.g. another bucket path)', () => {
    expect(isOwnSupabaseUpload(`${base}/${ME}/outputs/x.mp4`, ME)).toBe(false)
  })

  it('rejects a double-slash path segment (defense in depth)', () => {
    expect(isOwnSupabaseUpload(`${base}/${ME}/uploads//x.mp4`, ME)).toBe(false)
  })

  it('rejects a non-URL string', () => {
    expect(isOwnSupabaseUpload('not a url', ME)).toBe(false)
    expect(isOwnSupabaseUpload('', ME)).toBe(false)
  })

  it('rejects everything when NEXT_PUBLIC_SUPABASE_URL is unset', () => {
    const saved = process.env.NEXT_PUBLIC_SUPABASE_URL
    delete process.env.NEXT_PUBLIC_SUPABASE_URL
    try {
      expect(isOwnSupabaseUpload(`${base}/${ME}/uploads/clip.mp4`, ME)).toBe(false)
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = saved
    }
  })
})

describe('ownAiImageStoragePath', () => {
  const SUPA = 'https://proj.supabase.co'
  const ME = 'user-123'
  const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  beforeAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = SUPA })
  afterAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl })

  it('returns the storage path for the caller’s persisted AI image', () => {
    expect(ownAiImageStoragePath(
      `${SUPA}/storage/v1/object/public/ai-generated-images/${ME}/generated/image.webp`,
      ME,
    )).toBe(`${ME}/generated/image.webp`)
    expect(ownAiImageStoragePath(
      `${SUPA}/storage/v1/object/sign/ai-generated-images/${ME}/generated/image.webp?token=secret`,
      ME,
    )).toBe(`${ME}/generated/image.webp`)
  })

  it('rejects cross-user and traversal paths', () => {
    expect(ownAiImageStoragePath(
      `${SUPA}/storage/v1/object/public/ai-generated-images/victim/generated/image.webp`,
      ME,
    )).toBeNull()
    expect(ownAiImageStoragePath(
      `${SUPA}/storage/v1/object/public/ai-generated-images/${ME}/generated/%2e%2e/%2e%2e/victim/image.webp`,
      ME,
    )).toBeNull()
  })
})

describe('isOwnAiImageReferenceUrl', () => {
  const SUPA = 'https://proj.supabase.co'
  const ME = 'user-123'
  const publicBase = `${SUPA}/storage/v1/object/public/ai-generated-images`
  const signedBase = `${SUPA}/storage/v1/object/sign/ai-generated-images`
  const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  beforeAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = SUPA })
  afterAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl })

  it('accepts public and signed image URLs owned by the caller', () => {
    expect(isOwnAiImageReferenceUrl(`${publicBase}/${ME}/references/photo%20one.png`, ME)).toBe(true)
    expect(isOwnAiImageReferenceUrl(`${signedBase}/${ME}/generated/photo.webp?token=secret`, ME)).toBe(true)
  })

  it.each([
    [`${publicBase}/victim-999/generated/photo.webp`, 'another user'],
    [`${SUPA}/storage/v1/object/public/other-images/${ME}/photo.webp`, 'another bucket'],
    [`https://proj.supabase.co.evil.example/storage/v1/object/public/ai-generated-images/${ME}/photo.webp`, 'a lookalike host'],
    [`${publicBase}/${ME}/%2e%2e/victim-999/photo.webp`, 'encoded traversal'],
    [`${publicBase}/victim-999/%2e%2e/${ME}/photo.webp`, 'encoded traversal that normalizes back into the caller path'],
    [`${publicBase}/${ME}/%252e%252e/victim-999/photo.webp`, 'double-encoded traversal'],
    [`${publicBase}/${ME}/%252525252e%252525252e/victim-999/photo.webp`, 'five-times encoded traversal'],
    [`${publicBase}/${ME}-other/photo.webp`, 'a path whose prefix only resembles the user id'],
  ])('rejects %s (%s)', (url) => {
    expect(isOwnAiImageReferenceUrl(url, ME)).toBe(false)
  })
})

describe('isOwnStudioImageReferenceUrl', () => {
  const SUPA = 'https://proj.supabase.co'
  const ME = 'user-123'
  const videos = `${SUPA}/storage/v1/object/public/ai_videos`
  const images = `${SUPA}/storage/v1/object/public/ai-generated-images`
  const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL

  beforeAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = SUPA })
  afterAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl })

  it('accepts the caller’s image-bucket file and a JPEG, PNG or WebP in their video uploads', () => {
    expect(isOwnStudioImageReferenceUrl(`${images}/${ME}/ref.png`, ME)).toBe(true)
    expect(isOwnStudioImageReferenceUrl(`${videos}/${ME}/uploads/product-1.jpg`, ME)).toBe(true)
    expect(isOwnStudioImageReferenceUrl(
      `${SUPA}/storage/v1/object/sign/ai_videos/${ME}/uploads/product-1.webp?token=secret`,
      ME,
    )).toBe(true)
  })

  it('rejects a clip in the same folder, and another person’s product photo', () => {
    expect(isOwnStudioImageReferenceUrl(`${videos}/${ME}/uploads/clip.mp4`, ME)).toBe(false)
    expect(isOwnStudioImageReferenceUrl(`${videos}/victim-999/uploads/product-1.jpg`, ME)).toBe(false)
  })
})
