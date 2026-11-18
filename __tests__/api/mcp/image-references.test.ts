/**
 * @vitest-environment node
 */
import { NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runPublisherImagePost } from '@/app/api/v1/ai-images/route'
import { deterministicAutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
import { maxReferenceImagesFor } from '@/lib/ai/ai-image-models'
import { isOwnStudioImageReferenceUrl } from '@/lib/ai/upload-url-guard'
import { saveChatPhotoFromHost } from '@/lib/mcp/chat-photo'
import { IMAGE_REFERENCE_NOT_IN_LIBRARY, imageReferenceCapMessage } from '@/lib/mcp/image-references'
import { startImage } from '@/lib/mcp/start-media'
import { createServiceClient } from '@/lib/supabase/server'
import { PUBLISHER_ID, makeChain } from '../v1/test-helpers'

vi.mock('@/app/api/v1/ai-images/route', () => ({
  runPublisherImagePost: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: vi.fn(),
}))
vi.mock('@/lib/mcp/chat-photo', async () => {
  const actual = await vi.importActual<typeof import('@/lib/mcp/chat-photo')>('@/lib/mcp/chat-photo')
  return { ...actual, saveChatPhotoFromHost: vi.fn() }
})
vi.mock('@/lib/ai/ai-image-auto-plan', () => ({
  deterministicAutoImagePlan: vi.fn(() => ({
    model: 'gpt-image-2.5-sunburst',
    aspectRatio: '16:9',
    quality: 'medium',
  })),
}))

const IMAGE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FOREIGN_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const SUPABASE = 'https://proj.supabase.co'
const PROMPT = 'a red paper boat'

function referenceIds(count: number): { id: string }[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `aaaaaaaa-aaaa-4aaa-8aaa-${index.toString(16).padStart(12, '0')}`,
  }))
}

async function postedBody(call = 0): Promise<Record<string, unknown>> {
  const request = vi.mocked(runPublisherImagePost).mock.calls[call]?.[0]
  return request.json()
}

function libraryClient(rows: Record<string, unknown>[]) {
  const download = vi.fn(async () => ({ data: new Blob(['png']), error: null }))
  const upload = vi.fn(async () => ({ error: null }))
  const exists = vi.fn(async () => ({ data: false, error: null }))
  const copy = vi.fn(async (): Promise<{ data: unknown; error: unknown }> => ({ data: { path: '' }, error: null }))
  // ENG-2124: the copy fallback reads the stored size before it downloads.
  const info = vi.fn(async () => ({ data: { size: 1024 }, error: null }))
  const chain = makeChain({ data: rows, error: null })
  const from = vi.fn((table: string) => {
    if (table !== 'ai_image_generations') throw new Error(`unexpected table ${table}`)
    return chain
  })
  vi.mocked(createServiceClient).mockResolvedValue({
    from,
    storage: { from: () => ({ download, upload, exists, copy, info }) },
  } as never)
  return { download, upload, copy, from, chain }
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE
  vi.mocked(deterministicAutoImagePlan).mockImplementation(() => ({
    model: 'gpt-image-2.5-sunburst',
    aspectRatio: '16:9',
    quality: 'medium',
  }))
  vi.mocked(runPublisherImagePost).mockResolvedValue(NextResponse.json({
    images: [{ id: IMAGE_ID, status: 'processing' }],
  }))
})

describe('start_image references', () => {
  it('keeps omitted and empty references on today\'s request body', async () => {
    await startImage(PUBLISHER_ID, PROMPT)
    await startImage(PUBLISHER_ID, { prompt: PROMPT, references: [] })

    const omitted = await postedBody(0)
    const empty = await postedBody(1)
    const today = {
      prompt: PROMPT,
      model: 'gpt-image-2.5-flare',
      count: 1,
      gpt_size: '16:9',
      quality: 'medium',
    }
    expect(omitted).toEqual(today)
    expect(empty).toEqual(today)
    expect(omitted).not.toHaveProperty('reference_image_urls')
    expect(empty).not.toHaveProperty('reference_image_urls')
    expect(deterministicAutoImagePlan).toHaveBeenCalledTimes(2)
    for (const call of vi.mocked(deterministicAutoImagePlan).mock.calls) {
      expect(call[0]).toEqual({ prompt: PROMPT, referenceImages: [], imageCount: 1 })
    }
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('copies an owned completed image into reference_image_urls', async () => {
    const { download, copy, from, chain } = libraryClient([{
      id: IMAGE_ID,
      status: 'completed',
      storage_path: `${PUBLISHER_ID}/shot.png`,
      deleted_at: null,
    }])

    const result = await startImage(PUBLISHER_ID, {
      prompt: PROMPT,
      references: [{ id: IMAGE_ID }],
    })

    const url = `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/mcp-img-${IMAGE_ID}.png`
    expect(result.error).toBeUndefined()
    expect(isOwnStudioImageReferenceUrl(url, PUBLISHER_ID)).toBe(true)
    await expect(postedBody()).resolves.toEqual({
      prompt: PROMPT,
      model: 'gpt-image-2.5-flare',
      count: 1,
      gpt_size: '16:9',
      quality: 'medium',
      reference_image_urls: [url],
    })
    expect(runPublisherImagePost).toHaveBeenCalledWith(expect.anything(), PUBLISHER_ID)
    expect(from).toHaveBeenCalledWith('ai_image_generations')
    expect(chain.eq).toHaveBeenCalledWith('publisher_id', PUBLISHER_ID)
    expect(copy).toHaveBeenCalledWith(
      `${PUBLISHER_ID}/shot.png`,
      `${PUBLISHER_ID}/uploads/mcp-img-${IMAGE_ID}.png`,
      { destinationBucket: 'ai_videos' },
    )
    expect(download).not.toHaveBeenCalled()
    expect(vi.mocked(deterministicAutoImagePlan).mock.calls[0]?.[0].referenceImages).toEqual([])
  })

  it('rejects a foreign id before the image route', async () => {
    const { upload } = libraryClient([])
    const result = await startImage(PUBLISHER_ID, {
      prompt: PROMPT,
      model: 'gpt-image-2.5-flare',
      shape: '1:1',
      quality: 'low',
      references: [{ id: FOREIGN_ID }],
    })
    expect(result).toEqual({ text: IMAGE_REFERENCE_NOT_IN_LIBRARY, error: true })
    expect(result.text).toBe('That file is not in this library.')
    expect(upload).not.toHaveBeenCalled()
    expect(runPublisherImagePost).not.toHaveBeenCalled()
  })

  it('rejects over maxReferenceImagesFor before any library lookup', async () => {
    const flareCap = maxReferenceImagesFor('gpt-image-2.5-flare')
    const result = await startImage(PUBLISHER_ID, {
      prompt: PROMPT,
      model: 'gpt-image-2.5-flare',
      shape: '1:1',
      quality: 'low',
      references: referenceIds(flareCap + 1),
    })
    expect(result).toEqual({
      text: imageReferenceCapMessage('gpt-image-2.5-flare'),
      error: true,
    })
    expect(result.text).toBe('GPT Image 2.5 Flare allows 10 reference images.')
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runPublisherImagePost).not.toHaveBeenCalled()
    expect(deterministicAutoImagePlan).not.toHaveBeenCalled()
  })

  it('resolves Auto before the cap and does not look up an over-cap list', async () => {
    const result = await startImage(PUBLISHER_ID, {
      prompt: PROMPT,
      references: referenceIds(11),
    })
    expect(result).toEqual({
      text: 'GPT Image 2.5 Flare allows 10 reference images.',
      error: true,
    })
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runPublisherImagePost).not.toHaveBeenCalled()
    const calls = vi.mocked(deterministicAutoImagePlan).mock.calls
    expect(calls[0]?.[0].referenceImages).toEqual([])
    expect(calls[1]?.[0].referenceImages).toHaveLength(11)
    expect(calls[1]?.[0].referenceImages.every((url) =>
      url.startsWith(`${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/mcp-img-plan-`)
      && url.endsWith('.png'),
    )).toBe(true)
  })

  it('replaces Auto placeholders with the copied library urls', async () => {
    vi.mocked(deterministicAutoImagePlan).mockImplementation((inputs) => (
      inputs.referenceImages.length > 10
        ? { model: 'nano-banana-pro', aspectRatio: '1:1', quality: 'high' }
        : { model: 'gpt-image-2.5-sunburst', aspectRatio: '16:9', quality: 'medium' }
    ))
    const references = referenceIds(11)
    libraryClient(references.map((reference) => ({
      id: reference.id,
      status: 'completed',
      storage_path: `${PUBLISHER_ID}/${reference.id}.jpg`,
      deleted_at: null,
    })))

    await startImage(PUBLISHER_ID, { prompt: PROMPT, references })

    const urls = references.map((reference) =>
      `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/mcp-img-${reference.id}.jpg`,
    )
    expect(urls.every((url) => isOwnStudioImageReferenceUrl(url, PUBLISHER_ID))).toBe(true)
    const body = await postedBody()
    expect(body).toEqual({
      prompt: PROMPT,
      model: 'nano-banana-pro',
      count: 1,
      gpt_size: '1:1',
      reference_image_urls: urls,
    })
    expect(JSON.stringify(body)).not.toContain('mcp-img-plan-')
  })

  it('does not start from a row that is not a completed owned image', async () => {
    const cases = [
      {
        row: { id: IMAGE_ID, status: 'processing', storage_path: `${PUBLISHER_ID}/shot.png`, deleted_at: null },
        text: 'That file is not ready to use as a reference.',
      },
      {
        row: { id: IMAGE_ID, status: 'completed', storage_path: `${PUBLISHER_ID}/shot.png`, deleted_at: '2026-01-01T00:00:00Z' },
        text: 'That file is not in this library.',
      },
      {
        row: { id: IMAGE_ID, status: 'completed', storage_path: `${PUBLISHER_ID}/../other/shot.png`, deleted_at: null },
        text: 'That file is not ready to use as a reference.',
      },
    ]
    for (const item of cases) {
      vi.mocked(runPublisherImagePost).mockClear()
      const { upload } = libraryClient([item.row])
      const result = await startImage(PUBLISHER_ID, {
        prompt: PROMPT,
        model: 'gpt-image-2.5-flare',
        shape: '1:1',
        quality: 'low',
        references: [{ id: IMAGE_ID }],
      })
      expect(result).toEqual({ text: item.text, error: true })
      expect(upload).not.toHaveBeenCalled()
      expect(runPublisherImagePost).not.toHaveBeenCalled()
    }
  })

  it('does not start when the library copy fails', async () => {
    const { upload, copy } = libraryClient([{
      id: IMAGE_ID,
      status: 'completed',
      storage_path: `${PUBLISHER_ID}/shot.png`,
      deleted_at: null,
    }])
    copy.mockResolvedValue({ data: null, error: { message: 'copy failed' } })
    upload.mockResolvedValue({ error: { message: 'upload failed' } })
    const result = await startImage(PUBLISHER_ID, {
      prompt: PROMPT,
      model: 'gpt-image-2.5-flare',
      shape: '1:1',
      quality: 'low',
      references: [{ id: IMAGE_ID }],
    })
    expect(result).toEqual({ text: 'That file could not be used as a reference.', error: true })
    expect(runPublisherImagePost).not.toHaveBeenCalled()
  })

  it('rejects a url field before the image route', async () => {
    const result = await startImage(PUBLISHER_ID, {
      prompt: PROMPT,
      references: [{ id: IMAGE_ID, url: 'https://evil.example/a.png' }] as { id: string }[],
    })
    expect(result).toEqual({ text: 'A reference is a library id.', error: true })
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(runPublisherImagePost).not.toHaveBeenCalled()
  })

  it('saves a ChatGPT photo and uses it as a reference', async () => {
    libraryClient([{
      id: IMAGE_ID,
      status: 'completed',
      storage_path: `${PUBLISHER_ID}/chat-photos/${IMAGE_ID}.png`,
      deleted_at: null,
    }])
    vi.mocked(saveChatPhotoFromHost).mockResolvedValue({ ok: true, id: IMAGE_ID })
    const photo = {
      download_url: 'https://files.example/photo.png',
      file_id: 'file_photo_1',
      mime_type: 'image/png',
      file_name: 'photo.png',
    }
    const result = await startImage(PUBLISHER_ID, { prompt: PROMPT, photo })
    expect(result.error).toBeUndefined()
    expect(saveChatPhotoFromHost).toHaveBeenCalledWith(PUBLISHER_ID, photo)
    const body = await postedBody()
    expect(body.reference_image_urls).toEqual([
      `${SUPABASE}/storage/v1/object/public/ai_videos/${PUBLISHER_ID}/uploads/mcp-img-${IMAGE_ID}.png`,
    ])
  })

  it('does not start an image when the attached photo is refused', async () => {
    vi.mocked(saveChatPhotoFromHost).mockResolvedValue({ ok: false, message: 'Use a JPEG, PNG, or WebP.' })
    const result = await startImage(PUBLISHER_ID, {
      prompt: PROMPT,
      photo: {
        download_url: 'https://files.example/notes.txt',
        file_id: 'file_notes',
        mime_type: 'text/plain',
        file_name: 'notes.txt',
      },
    })
    expect(result).toEqual({ text: 'Use a JPEG, PNG, or WebP.', error: true })
    expect(runPublisherImagePost).not.toHaveBeenCalled()
  })
})
