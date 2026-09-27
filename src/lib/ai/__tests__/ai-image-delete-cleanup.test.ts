import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  deletedAiImageReferencePointers,
  referencePointsAtDeletedAiImage,
  resolveOwnAiImageDeletePath,
  scrubReferenceImageUrlColumn,
} from '@/lib/ai/ai-image-delete-cleanup'

const SUPA = 'https://proj.supabase.co'
const ME = 'user-123'
const PATH = `${ME}/generated/source.webp`
const PUBLIC = `${SUPA}/storage/v1/object/public/ai-generated-images/${PATH}`

describe('ai-image-delete-cleanup', () => {
  const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
  beforeAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = SUPA })
  afterAll(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = previous })

  it('prefers owned storage_path over image_url', () => {
    expect(resolveOwnAiImageDeletePath({
      userId: ME,
      storagePath: PATH,
      imageUrl: `${SUPA}/storage/v1/object/public/ai-generated-images/${ME}/other.webp`,
    })).toBe(PATH)
  })

  it('falls back to ownAiImageStoragePath when storage_path missing', () => {
    expect(resolveOwnAiImageDeletePath({
      userId: ME,
      storagePath: null,
      imageUrl: PUBLIC,
    })).toBe(PATH)
  })

  it('rejects cross-user storage_path', () => {
    expect(resolveOwnAiImageDeletePath({
      userId: ME,
      storagePath: 'other-user/generated/x.webp',
      imageUrl: null,
    })).toBeNull()
  })

  it('scrubs matching public URL from JSON reference_image_url', () => {
    const other = `${SUPA}/storage/v1/object/public/ai-generated-images/${ME}/keep.webp`
    const deletedPointers = deletedAiImageReferencePointers({
      userId: ME,
      storagePath: PATH,
      imageUrl: PUBLIC,
    })
    expect(scrubReferenceImageUrlColumn(JSON.stringify([PUBLIC, other]), {
      userId: ME,
      deletedPath: PATH,
      deletedPointers,
    })).toBe(JSON.stringify([other]))
  })

  it('nulls the column when the only reference was the deleted object', () => {
    const deletedPointers = deletedAiImageReferencePointers({
      userId: ME,
      storagePath: PATH,
      imageUrl: PUBLIC,
    })
    expect(scrubReferenceImageUrlColumn(JSON.stringify([PUBLIC]), {
      userId: ME,
      deletedPath: PATH,
      deletedPointers,
    })).toBeNull()
  })

  it('matches signed URLs that resolve to the deleted path', () => {
    const signed = `${SUPA}/storage/v1/object/sign/ai-generated-images/${PATH}?token=abc`
    expect(referencePointsAtDeletedAiImage(signed, {
      userId: ME,
      deletedPath: PATH,
      deletedPointers: new Set([PUBLIC]),
    })).toBe(true)
  })
})
