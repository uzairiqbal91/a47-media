import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildStoryPrompt,
  executeStoryAutomation,
  STORY_NO_BRAND_PHOTOS_MESSAGE,
  STORY_NO_INSTRUCTION_MESSAGE,
} from '@/lib/automation/run-story'

const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'
const OWNER = '11111111-1111-4111-8111-111111111111'
const PUBLISHER = '33333333-3333-4333-8333-333333333333'
const CLAIMED = '2026-11-26T12:00:00.000Z'
const GEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const PHOTO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function client() {
  const updates: unknown[] = []
  const inserts: unknown[] = []
  return {
    updates,
    inserts,
    value: {
      from: (table: string) => ({
        update: (payload: unknown) => {
          updates.push({ table, payload })
          return { eq: async () => ({ error: null }) }
        },
        insert: async (payload: unknown) => {
          inserts.push({ table, payload })
          return { error: null }
        },
      }),
    } as never,
  }
}

const baseFields = {
  template: null,
  style: null,
  durationSec: 15,
  confirmedRunCents: 450,
  instruction: 'Reed and Mara explore magical places',
}

beforeEach(() => vi.clearAllMocks())

describe('executeStoryAutomation', () => {
  it('refuses with no instruction and does not start a video', async () => {
    const startVideo = vi.fn()
    const db = client()
    const result = await executeStoryAutomation(db.value, {
      automationId: AUTO,
      ownerUserId: OWNER,
      workspaceId: WS,
      name: 'Tiny Crew',
      publisherId: PUBLISHER,
      claimedAt: CLAIMED,
      fields: { ...baseFields, instruction: '' },
    }, { startVideo })
    expect(result).toMatchObject({ ok: false, message: STORY_NO_INSTRUCTION_MESSAGE })
    expect(startVideo).not.toHaveBeenCalled()
  })

  it('refuses when the brand has no usable photos', async () => {
    const startVideo = vi.fn()
    const db = client()
    const result = await executeStoryAutomation(db.value, {
      automationId: AUTO,
      ownerUserId: OWNER,
      workspaceId: WS,
      name: 'Tiny Crew',
      publisherId: PUBLISHER,
      claimedAt: CLAIMED,
      fields: baseFields,
    }, {
      startVideo,
      chooseBrand: async () => ({ ok: true, workspaceId: WS, name: 'Wick & Key' }),
      countActive: async () => 0,
      listPhotos: async () => ({
        note: '',
        brandPhotos: [],
        brandPhotoCount: 0,
        fromWebsiteOrSocial: 0,
        chosenStyleSet: null,
        styleSets: [],
      }),
    })
    expect(result).toMatchObject({ ok: false, message: STORY_NO_BRAND_PHOTOS_MESSAGE })
    expect(startVideo).not.toHaveBeenCalled()
  })

  it('starts Seedance with brand photo references, no product URL, and variety context', async () => {
    const startVideo = vi.fn(async () => ({
      text: 'ok',
      item: { id: GEN, type: 'video' as const, status: 'processing' as const, title: 'story' },
    }))
    const saveImage = vi.fn(async () => ({ ok: true as const, id: PHOTO }))
    const file = vi.fn(async () => undefined)
    const db = client()

    const result = await executeStoryAutomation(db.value, {
      automationId: AUTO,
      ownerUserId: OWNER,
      workspaceId: WS,
      name: 'Tiny Crew',
      publisherId: PUBLISHER,
      claimedAt: CLAIMED,
      fields: baseFields,
    }, {
      startVideo,
      chooseBrand: async () => ({ ok: true, workspaceId: WS, name: 'Wick & Key' }),
      countActive: async () => 0,
      listPhotos: async () => ({
        note: '',
        brandPhotos: [
          { assetId: 'photo-1', title: 'Reed', previewUrl: 'https://cdn.example/reed.png', usable: true },
          { assetId: 'photo-2', title: 'Mara', previewUrl: 'https://cdn.example/mara.png', usable: true },
        ],
        brandPhotoCount: 2,
        fromWebsiteOrSocial: 0,
        chosenStyleSet: null,
        styleSets: [],
      }),
      saveImage,
      loadConcepts: async () => [{ kind: 'hook', text: 'Old episode about a candle' }],
      readInstruction: async () => ({
        ok: true,
        brief: {
          person: 'Reed and Mara',
          setting: 'a desk world',
          shots: ['Open on Reed', 'Mara finds a map', 'They run'],
        },
      }),
      file,
    })

    expect(result).toEqual({ ok: true, generationId: GEN })
    expect(saveImage).toHaveBeenCalled()
    expect(startVideo).toHaveBeenCalledTimes(1)
    expect(startVideo.mock.calls[0]).toBeDefined()
    const startArg = (startVideo.mock.calls[0] as unknown as [string, Record<string, unknown>])[1]
    expect(startArg.model).toBe('seedance-2-5')
    expect(startArg.ratio).toBe('9:16')
    expect(startArg.confirmedUsageCents).toBe(450)
    expect(startArg.references).toEqual([
      { id: PHOTO, role: 'reference_image' },
      { id: PHOTO, role: 'reference_image' },
    ])
    expect(String(startArg.prompt)).toContain('Reed and Mara')
    expect(String(startArg.prompt)).toContain('Old episode about a candle')
    expect(String(startArg.prompt).toLowerCase()).not.toContain('product packaging')
    expect(startArg).not.toHaveProperty('productUrl')
    expect(file).toHaveBeenCalledWith(db.value, expect.objectContaining({ generationId: GEN, workspaceId: WS }))
  })

  it('builds a character-driven prompt without product-ad language', () => {
    const prompt = buildStoryPrompt({
      instruction: 'Tiny Crew World adventures',
      brandName: 'Wick & Key',
      person: 'Reed and Mara',
      setting: 'a candle shop desk',
      shots: ['Reed opens a letter', 'Mara gasps', 'They hug'],
      avoid: ['prices', 'faces of real people'],
    })
    expect(prompt.toLowerCase()).not.toContain('buy now')
    expect(prompt).toContain('Reed and Mara')
    expect(prompt).toContain('Reed opens a letter')
    expect(prompt).toContain('Never show or say')
  })
})
