import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isOwnSupabaseUpload, ownAiImageStoragePath } from '@/lib/ai/upload-url-guard'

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
