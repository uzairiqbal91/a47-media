import { describe, expect, it, vi } from 'vitest'

const { createServiceClient } = vi.hoisted(() => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/supabase/server', () => ({ createServiceClient }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

import { extractGenerationReferences } from '../showcase-manual-promote'

function queueClient(generation: Record<string, unknown>) {
  const inserted: Record<string, unknown>[] = []
  const client = {
    from(table: string) {
      return {
        select() { return this },
        eq() { return this },
        maybeSingle: async () => ({ data: table === 'ai_video_generations' ? generation : null, error: null }),
        insert: async (row: Record<string, unknown>) => { inserted.push(row); return { error: null } },
      }
    },
  }
  return { client, inserted }
}

const SEEDANCE_PREVIEW = {
  id: 'gen-1',
  publisher_id: 'staff-1',
  model: 'seedance-2-5',
  prompt: 'A concert at violet twilight',
  status: 'completed',
  video_url: 'https://cdn.example/preview.mp4',
  duration_sec: 30,
  options: { resolution: '480p', ratio: '16:9' },
  external_task_id: 'draft-task-9',
  seedance_draft_role: 'preview',
  account_index: 1,
}

describe('showcase manual promote', () => {
  it('extracts reference image urls across various generation options formats', () => {
    const optsWithReferences = {
      references: [
        { url: 'https://example.com/face.jpg', role: 'reference_image', type: 'image' },
        { url: 'https://example.com/sound.mp3', role: 'reference_audio', type: 'audio' },
        { url: 'https://example.com/style.png', role: 'first_frame', type: 'image' },
      ],
    }

    const res1 = extractGenerationReferences(optsWithReferences)
    expect(res1.referenceImageUrl).toBe('https://example.com/face.jpg')
    expect(res1.referenceImageUrls).toEqual([
      'https://example.com/face.jpg',
      'https://example.com/style.png',
    ])

    const optsWithImageUrls = {
      imageUrls: ['https://example.com/img1.png', 'https://example.com/img2.png'],
    }
    const res2 = extractGenerationReferences(optsWithImageUrls)
    expect(res2.referenceImageUrl).toBe('https://example.com/img1.png')
    expect(res2.referenceImageUrls).toEqual([
      'https://example.com/img1.png',
      'https://example.com/img2.png',
    ])

    const optsWithSingleString = {
      referenceImageUrl: 'https://example.com/single.jpg',
    }
    const res3 = extractGenerationReferences(optsWithSingleString)
    expect(res3.referenceImageUrl).toBe('https://example.com/single.jpg')
    expect(res3.referenceImageUrls).toEqual(['https://example.com/single.jpg'])
  })

  it('rejects unauthorized users trying to promote showcase items', async () => {
    const { promoteToPublishedShowcase } = await import('../showcase-manual-promote')
    await expect(
      promoteToPublishedShowcase({
        actorId: 'bad-user',
        actorEmail: 'outsider@gmail.com',
        modelKey: 'seedance-2-5',
        prompt: 'test prompt',
      }),
    ).rejects.toThrow('Showcase reviewer authorization required')
  })

  it('rejects unauthorized users trying to queue showcase review', async () => {
    const { queueGenerationForShowcaseReview } = await import('../showcase-manual-promote')
    await expect(
      queueGenerationForShowcaseReview({
        actorId: 'bad-user',
        actorEmail: 'outsider@gmail.com',
        generationId: 'gen-1',
      }),
    ).rejects.toThrow('Showcase reviewer authorization required')
  })

  it('keeps the Seedance draft, its BytePlus account and 480p when a library video goes to review', async () => {
    const { client, inserted } = queueClient(SEEDANCE_PREVIEW)
    createServiceClient.mockResolvedValue(client)
    const { queueGenerationForShowcaseReview } = await import('../showcase-manual-promote')
    const res = await queueGenerationForShowcaseReview({
      actorId: 'staff-1',
      actorEmail: 'ken@a47.ae',
      generationId: 'gen-1',
      title: 'Kpop world tour',
    })
    expect(res.status).toBe('preview')
    expect(inserted[0]).toMatchObject({
      draft_task_id: 'draft-task-9',
      settings: expect.objectContaining({
        resolution: '480p',
        width: 854,
        height: 480,
        draftAccount: { taskId: 'draft-task-9', index: 1 },
      }),
    })
  })

  it('saves no draft for a video that was not a Seedance 2.5 preview', async () => {
    const { client, inserted } = queueClient({ ...SEEDANCE_PREVIEW, model: 'kling-3-0-motion', seedance_draft_role: null, options: { resolution: '720p' } })
    createServiceClient.mockResolvedValue(client)
    const { queueGenerationForShowcaseReview } = await import('../showcase-manual-promote')
    await queueGenerationForShowcaseReview({ actorId: 'staff-1', actorEmail: 'ken@a47.ae', generationId: 'gen-1', title: 'Motion Guy' })
    expect(inserted[0].draft_task_id).toBeNull()
    expect(inserted[0].settings).not.toHaveProperty('draftAccount')
    expect((inserted[0].settings as { resolution: string }).resolution).toBe('720p')
  })
})
