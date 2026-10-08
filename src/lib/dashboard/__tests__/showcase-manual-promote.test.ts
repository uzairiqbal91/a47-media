import { describe, expect, it, vi } from 'vitest'
import { extractGenerationReferences } from '../showcase-manual-promote'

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
})
